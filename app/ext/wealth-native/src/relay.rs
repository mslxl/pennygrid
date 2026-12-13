//! The client side of the optional relay. One exchange uploads this device's
//! latest ciphertext package and downloads what the server queued for the
//! other devices. Content is sealed with the book epoch key before it leaves
//! the process; a shared book also presents an Owner-signed capability and a
//! per-request device proof, while a personal book only uses its opaque
//! mailbox and anonymous token.

use std::io::{BufRead, BufReader, ErrorKind, Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::time::Duration;

use crate::ledger::{self, InstanceKey, RelayMaterial};
use crate::relay_proto::{RELAY_PROTOCOL, RelayHello, RelayReply, RelaySyncRequest};
use crate::{RelayStatus, Snapshot};

const CONNECT_TIMEOUT: Duration = Duration::from_secs(6);
const IO_TIMEOUT: Duration = Duration::from_secs(20);
const MAX_REPLY_BYTES: u64 = 64 * 1024 * 1024;

pub(crate) fn configure(provider: &str, url: &str, enabled: bool) -> Result<Snapshot, String> {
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
        transport: "TCP relay".into(),
    })
}

pub(crate) fn sync_now() -> Result<Snapshot, String> {
    let instance = ledger::instance_key();
    let material = match ledger::relay_material_for(instance) {
        Ok(material) => material,
        Err(error) => {
            ledger::relay_fail_for(instance, &error);
            return Err(error);
        }
    };
    match exchange(instance, &material) {
        Ok(reply) => ledger::relay_apply_reply_for(
            instance,
            &reply.packages,
            &reply.key_packages,
            reply.cursor,
            reply.usage_bytes,
            reply.devices,
            reply.quota_bytes,
            reply.retention_days,
            reply.max_devices,
        )
        .map_err(|error| {
            ledger::relay_fail_for(instance, &format!("relay 补课失败: {error}"));
            format!("relay 补课失败: {error}")
        }),
        Err(error) => {
            ledger::relay_fail_for(instance, &error);
            Err(error)
        }
    }
}

fn exchange(instance: InstanceKey, material: &RelayMaterial) -> Result<RelayReply, String> {
    let mut stream = connect(&material.url)?;
    stream
        .set_read_timeout(Some(IO_TIMEOUT))
        .map_err(|error| error.to_string())?;
    stream
        .set_write_timeout(Some(IO_TIMEOUT))
        .map_err(|error| error.to_string())?;
    write_json(
        &mut stream,
        &RelayHello {
            v: 1,
            op: "hello".into(),
            token: material.token.clone(),
            invite: String::new(),
        },
    )?;
    let hello: RelayReply = read_json(&mut stream)?;
    if !hello.ok {
        return Err(server_error(&hello));
    }
    let challenge = hello.challenge;
    if challenge.is_empty() {
        return Err("relay 没有返回 challenge".into());
    }
    let proofs = ledger::relay_proofs_for(instance, &challenge, material)?;
    let request = RelaySyncRequest {
        v: 1,
        op: "sync".into(),
        token: material.token.clone(),
        challenge,
        book_id: material.container_id.clone(),
        mode: material.mode.clone(),
        after: material.after,
        owner_public_key: proofs.owner_public_key,
        owner_proof: proofs.owner_proof,
        capability: material.capability.clone(),
        proof: proofs.proof,
        package: material.package.clone(),
        key_packages: material.key_packages.clone(),
    };
    write_json(&mut stream, &request)?;
    let reply: RelayReply = read_json(&mut stream)?;
    if !reply.ok {
        return Err(server_error(&reply));
    }
    Ok(reply)
}

fn connect(url: &str) -> Result<TcpStream, String> {
    let address = url.trim();
    if address.is_empty() {
        return Err("relay 地址为空".into());
    }
    let mut last = String::new();
    if let Ok(mut addresses) = address.to_socket_addrs() {
        for socket in addresses.by_ref() {
            match TcpStream::connect_timeout(&socket, CONNECT_TIMEOUT) {
                Ok(stream) => {
                    stream
                        .set_nodelay(true)
                        .map_err(|error| error.to_string())?;
                    return Ok(stream);
                }
                Err(error) => last = error.to_string(),
            }
        }
    }
    Err(format!("无法连接 relay {address}: {last}"))
}

fn write_json(stream: &mut TcpStream, value: &impl serde::Serialize) -> Result<(), String> {
    let text = serde_json::to_string(value).map_err(|error| error.to_string())?;
    stream
        .write_all(text.as_bytes())
        .and_then(|_| stream.write_all(b"\n"))
        .and_then(|_| stream.flush())
        .map_err(|error| format!("relay 发送失败: {error}"))
}

fn read_json<T: serde::de::DeserializeOwned>(stream: &mut TcpStream) -> Result<T, String> {
    let mut reader = BufReader::new(stream.try_clone().map_err(|error| error.to_string())?);
    let mut line = String::new();
    let mut limited = reader.by_ref().take(MAX_REPLY_BYTES);
    match limited.read_line(&mut line) {
        Ok(0) => return Err("relay 关闭了连接".into()),
        Ok(_) => {}
        Err(error)
            if error.kind() == ErrorKind::WouldBlock || error.kind() == ErrorKind::TimedOut =>
        {
            return Err("等待 relay 回复超时".into());
        }
        Err(error) => return Err(format!("relay 读取失败: {error}")),
    }
    serde_json::from_str(&line).map_err(|error| format!("relay 回复不是有效的 JSON: {error}"))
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
