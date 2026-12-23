//! The client side of the optional relay. One exchange uploads what is new
//! since this device's last package, as ciphertext, and downloads what the
//! server queued from the other devices. Attachments follow in the background,
//! one request each. Content is sealed with the book epoch key before it leaves
//! the process; a shared book also presents an Owner-signed capability and a
//! per-request device proof, while a personal book only uses its opaque
//! mailbox and anonymous token.

use std::collections::{HashMap, HashSet};
use std::net::IpAddr;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use ureq::http::Response;
use ureq::{Agent, Body};

use crate::ledger::{self, InstanceKey, RelayMaterial, RelayProgress};
use crate::relay_proto::{
    self, RELAY_PROTOCOL, RelayFileRequest, RelayHello, RelayReply, RelaySyncRequest,
};
use crate::{RelayStatus, Snapshot, files};

const CONNECT_TIMEOUT: Duration = Duration::from_secs(6);
const IO_TIMEOUT: Duration = Duration::from_secs(20);
const MAX_REPLY_BYTES: u64 = 64 * 1024 * 1024;

pub(crate) fn configure(provider: &str, url: &str, enabled: bool) -> Result<Snapshot, String> {
    if !url.trim().is_empty() {
        parse_address(url)?;
    }
    ledger::relay_configure_for(ledger::instance_key(), provider, url, enabled)
}

pub(crate) fn status_now() -> RelayStatus {
    ledger::relay_status_for(ledger::instance_key()).unwrap_or_else(|message| RelayStatus {
        enabled: false,
        provider: "official".into(),
        url: String::new(),
        token_masked: String::new(),
        book_mode: "personal".into(),
        mailbox: String::new(),
        quota_bytes: 0,
        retention_days: 0,
        max_devices: 0,
        usage_bytes: 0,
        devices: 0,
        connected: false,
        message,
        last_sync: String::new(),
        transport: "HTTPS relay".into(),
    })
}

/// The relay no longer has the package this device's next one builds on.
const BASE_MISSING: &str = "base_missing";

/// Another mailbox answered than the one the last exchange was with.
const MAILBOX_CHANGED: &str = "mailbox_changed";

/// One exchange at a time for an app instance: two would each upload what the
/// other just did.
fn turn(instance: InstanceKey) -> Arc<Mutex<()>> {
    static TURNS: OnceLock<Mutex<HashMap<InstanceKey, Arc<Mutex<()>>>>> = OnceLock::new();
    TURNS
        .get_or_init(Mutex::default)
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .entry(instance)
        .or_default()
        .clone()
}

pub(crate) fn sync_now() -> Result<Snapshot, String> {
    let instance = ledger::instance_key();
    let done = {
        let turn = turn(instance);
        let _turn = turn.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        sync_book(instance, &ledger::active_book_for(instance)?)
    };
    start_files(instance);
    done?;
    ledger::snapshot_for(instance)
}

/// Exchanges every book that has other devices, attachments too. Run in the
/// background; blocks while the network does.
pub(crate) fn sync_all(instance: InstanceKey) -> Result<(), String> {
    let turn = turn(instance);
    let _turn = turn.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let mut result = Ok(());
    for book in ledger::sync_books_for(instance)? {
        if book.devices.is_empty() {
            continue;
        }
        let packages = sync_book(instance, &book.book_id);
        let done = packages.and(sync_files(instance, &book.book_id).map(drop));
        if done.is_err() {
            result = done;
        }
    }
    result
}

fn sync_book(instance: InstanceKey, book_id: &str) -> Result<(), String> {
    let run = |whole: bool| -> Result<RelayProgress, (String, String)> {
        let local = |error: String| (String::new(), error);
        let material = ledger::relay_material_for(instance, book_id, whole).map_err(local)?;
        let reply = exchange(instance, &material)?;
        if !material.mailbox.is_empty() && material.mailbox != reply.mailbox {
            return Err((MAILBOX_CHANGED.into(), "relay 的数据已重置".into()));
        }
        ledger::relay_apply_reply_for(instance, &material, &reply)
            .map_err(|error| local(format!("relay 补课失败: {error}")))
    };
    let turn = || match run(false) {
        Err((code, _)) if code == BASE_MISSING || code == MAILBOX_CHANGED => run(true),
        done => done,
    };
    loop {
        let progress = turn().map_err(|(_, error)| {
            ledger::relay_fail_for(instance, &error);
            error
        })?;
        if let Some(error) = progress.failed {
            // What else came did apply; the screens show it.
            crate::sync::arrived(instance);
            return Err(error);
        }
        if !progress.more {
            return Ok(());
        }
    }
}

/// A larger attachment does not fit a relay request once sealed.
const MAX_FILE_BYTES: usize = 20 * 1024 * 1024;

fn start_files(instance: InstanceKey) {
    static RUNNING: Mutex<Vec<InstanceKey>> = Mutex::new(Vec::new());
    let running = || RUNNING.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if running().contains(&instance) {
        return;
    }
    running().push(instance);
    std::thread::spawn(move || {
        let synced = ledger::active_book_for(instance).and_then(|book| sync_files(instance, &book));
        let note = match synced {
            Ok(0) => None,
            Ok(count) => Some(format!("relay 附件已同步 {count} 个")),
            Err(error) => Some(format!("relay 附件没有同步完: {error}")),
        };
        running().retain(|other| *other != instance);
        if let Some(note) = note {
            let _ = ledger::relay_note_for(instance, &note);
            crate::sync::arrived(instance);
        }
    });
}

/// Uploads the attachments the relay lacks and downloads those this device
/// lacks. Returns how many moved.
pub(crate) fn sync_files(instance: InstanceKey, book_id: &str) -> Result<usize, String> {
    let Some(dir) = files::dir_of(instance) else {
        return Ok(0);
    };
    let mut plan = ledger::relay_files_for(instance, book_id)?;
    if plan.files.is_empty() {
        return Ok(0);
    }
    let container = plan.material.container_id.clone();
    let viewer = plan.material.role == relay_proto::ROLE_VIEWER;
    let mut request = |files: RelayFileRequest| -> Result<RelayReply, String> {
        plan.material.files = files;
        // The relay limits requests per minute; many attachments take longer.
        for _ in 0..30 {
            match exchange(instance, &plan.material) {
                Err((code, _)) if code == "rate_limited" => {
                    std::thread::sleep(Duration::from_secs(5));
                }
                done => return done.map_err(|(_, error)| error),
            }
        }
        Err("relay 限流".into())
    };
    let mut there = HashSet::new();
    for files in plan.files.chunks(500) {
        let ask = files.iter().map(|file| relay_proto::file_id(&plan.key, file)).collect();
        there.extend(request(RelayFileRequest { ask, ..Default::default() })?.file_ids);
    }
    let mut moved = 0;
    let mut too_large = 0;
    for file in &plan.files {
        let id = relay_proto::file_id(&plan.key, file);
        match (files::read(&dir, file)?, there.contains(&id)) {
            (Some(bytes), false) if !viewer => {
                if bytes.len() > MAX_FILE_BYTES {
                    too_large += 1;
                    continue;
                }
                let put = Some(relay_proto::seal_file(&plan.key, &container, file, &bytes)?);
                request(RelayFileRequest { put, ..Default::default() })?;
                moved += 1;
            }
            (None, true) => {
                let reply = request(RelayFileRequest { get: id.clone(), ..Default::default() })?;
                if let Some(sealed) = reply.file.filter(|sealed| sealed.id == id) {
                    let bytes = relay_proto::open_file(&plan.key, &container, &sealed)?;
                    files::receive(&dir, file, &bytes)?;
                    moved += 1;
                }
            }
            _ => {}
        }
    }
    if too_large > 0 {
        return Err(format!("{too_large} 个附件超过 20 MB"));
    }
    Ok(moved)
}

/// The base URL and the invite code of an address. `https://` may be left out,
/// and `code@` before the host names the code of a relay that asks for one.
/// Without TLS the token would be there for the whole way to read, so that is
/// only for a relay on this machine or a private network.
pub(crate) fn parse_address(address: &str) -> Result<(String, String), String> {
    let address = address.trim().trim_end_matches('/');
    if address.is_empty() {
        return Err("relay 地址为空".into());
    }
    let (scheme, rest) = match address.split_once("://") {
        Some((scheme, rest)) => (Some(scheme.to_ascii_lowercase()), rest),
        None => (None, address),
    };
    let (invite, rest) = rest.rsplit_once('@').unwrap_or(("", rest));
    let authority = rest.split('/').next().unwrap_or_default();
    let (host, port) = match authority.strip_prefix('[').and_then(|v6| v6.split_once(']')) {
        Some((host, port)) => (host, port.strip_prefix(':')),
        None => match authority.split_once(':') {
            Some((host, port)) => (host, Some(port)),
            None => (authority, None),
        },
    };
    let port_holds = port.is_none_or(|port| port.parse::<u16>().is_ok_and(|port| port > 0));
    if host.is_empty()
        || !port_holds
        || rest.contains(char::is_whitespace)
        || rest.contains(['?', '#'])
    {
        return Err("relay 地址无效".into());
    }
    let ip = host.parse::<IpAddr>().ok();
    let here = host == "localhost" || ip.is_some_and(|ip| ip.is_loopback());
    let near = here || host.ends_with(".local") || ip.is_some_and(crate::relay_http::private);
    let scheme = scheme.unwrap_or_else(|| if here { "http" } else { "https" }.into());
    match scheme.as_str() {
        "https" => {}
        "http" if near => {}
        "http" => return Err("公网 relay 必须使用 https://".into()),
        _ => return Err("relay 地址无效".into()),
    }
    Ok((format!("{scheme}://{rest}"), invite.into()))
}

fn agent() -> Agent {
    Agent::config_builder()
        .http_status_as_error(false)
        // A redirect could lead away from TLS.
        .max_redirects(0)
        .timeout_connect(Some(CONNECT_TIMEOUT))
        .timeout_per_read(Some(IO_TIMEOUT))
        .timeout_per_write(Some(IO_TIMEOUT))
        .user_agent("wealth")
        .build()
        .new_agent()
}

/// One exchange; an error is the relay's code, if it gave one, and a message.
pub(crate) fn exchange(
    instance: InstanceKey,
    material: &RelayMaterial,
) -> Result<RelayReply, (String, String)> {
    let local = |error: String| (String::new(), error);
    let (base, invite) = parse_address(&material.url).map_err(local)?;
    let agent = agent();
    let hello = RelayHello { token: material.token.clone(), invite };
    let hello = serde_json::to_vec(&hello).map_err(|error| local(error.to_string()))?;
    let request = agent.post(format!("{base}{}", relay_proto::CHALLENGE_PATH));
    let challenge = answer(&base, request.send(&hello[..]))?.challenge;
    if challenge.is_empty() {
        return Err(local("relay 没有返回 challenge".into()));
    }
    let proofs = ledger::relay_proofs_for(instance, &challenge, material).map_err(local)?;
    let request = RelaySyncRequest {
        book_id: material.container_id.clone(),
        mode: material.mode.clone(),
        after: material.after,
        owner_public_key: proofs.owner_public_key,
        owner_proof: proofs.owner_proof,
        capability: material.capability.clone(),
        proof: proofs.proof,
        package: material.package.clone(),
        key_packages: material.key_packages.clone(),
        files: material.files.clone(),
    };
    let body = serde_json::to_vec(&request).map_err(|error| local(error.to_string()))?;
    let request = agent
        .post(format!("{base}{}", relay_proto::SYNC_PATH))
        .header(relay_proto::TOKEN_HEADER, &material.token)
        .header(relay_proto::CHALLENGE_HEADER, &challenge);
    answer(&base, request.send(&body[..]))
}

fn answer(
    base: &str,
    sent: Result<Response<Body>, ureq::Error>,
) -> Result<RelayReply, (String, String)> {
    let local = |error: String| (String::new(), error);
    let mut response = sent.map_err(|error| local(format!("无法连接 relay {base}: {error}")))?;
    let status = response.status();
    let body = response
        .body_mut()
        .with_config()
        .limit(MAX_REPLY_BYTES)
        .read_to_vec()
        .map_err(|error| local(format!("relay 读取失败: {error}")))?;
    if !status.is_success() {
        // The proxy, or something that is no relay at all.
        return Err(local(format!("relay 返回 HTTP {}", status.as_u16())));
    }
    let reply: RelayReply = serde_json::from_slice(&body)
        .map_err(|error| local(format!("relay 回复不是有效的 JSON: {error}")))?;
    if reply.ok { Ok(reply) } else { Err((reply.code.clone(), server_error(&reply))) }
}

fn server_error(reply: &RelayReply) -> String {
    let detail = if reply.error.is_empty() {
        RELAY_PROTOCOL
    } else {
        reply.error.as_str()
    };
    match reply.code.as_str() {
        "token_invalid" => format!("relay 令牌错误：{detail}"),
        "rate_limited" => format!("relay 限流：{detail}"),
        "quota_exceeded" => format!("relay 免费额度已满：{detail}"),
        "capability_invalid" => format!("relay capability 被拒绝：{detail}"),
        "forbidden" => format!("relay 拒绝写入：{detail}"),
        "book_conflict" => format!("relay 账本冲突：{detail}"),
        _ => format!("relay 错误：{detail}"),
    }
}

#[cfg(test)]
mod tests {
    use super::parse_address;

    #[test]
    fn addresses_need_tls_unless_the_relay_is_near() {
        for (address, base, invite) in [
            ("relay.example.com", "https://relay.example.com", ""),
            ("https://code@relay.example.com/sync/", "https://relay.example.com/sync", "code"),
            ("127.0.0.1:8787", "http://127.0.0.1:8787", ""),
            ("http://192.168.1.5:8787", "http://192.168.1.5:8787", ""),
            ("http://[fd00::1]:8787", "http://[fd00::1]:8787", ""),
        ] {
            assert_eq!(parse_address(address).unwrap(), (base.into(), invite.into()));
        }
        for address in ["", "http://relay.example.com", "http://1.1.1.1", "ftp://a", "a b", "https://a.comhttp://b.com", "a:0"] {
            assert!(parse_address(address).is_err(), "{address}");
        }
    }
}
