//! The local API: an HTTP server on this machine's loopback address through
//! which agents and scripts keep the ledger, as an MCP server at `/mcp` and as
//! plain JSON under `/v1`. Both only name a tool and its arguments. The app's
//! TSX runs it, so the lock, the review and the ledger's rules are in one
//! place and nothing here can reach a document.
//!
//! Every request needs the token from the app's settings. A browser names the
//! page that asks (`Origin`) and the address it asked for (`Host`); requests
//! from other pages and for other names are refused, so that a web page cannot
//! reach the server even if it learned the token.

use std::collections::{BTreeMap, HashMap, VecDeque};
use std::net::{Ipv4Addr, TcpListener};
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread::JoinHandle;
use std::time::Duration;

use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::sync::{Notify, oneshot};
use tokio::time::timeout;

use crate::ledger::{InstanceKey, instance_key};
use crate::{AgentCall, AgentServer};

const MAX_HEAD: usize = 16 * 1024;
const MAX_BODY: usize = 1024 * 1024;
const MAX_CONNECTIONS: usize = 32;
const READ_TIME: Duration = Duration::from_secs(10);
/// Longer than the app ever needs, shorter than clients wait for a tool.
const ANSWER_TIME: Duration = Duration::from_secs(30);

/// The revision without a handshake: each request says its own version.
const MODERN: &str = "2026-07-28";
/// Revisions that begin with `initialize`, newest first.
const LEGACY: [&str; 4] = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const META_VERSION: &str = "io.modelcontextprotocol/protocolVersion";
const META_CLIENT: &str = "io.modelcontextprotocol/clientInfo";
const META_SERVER: &str = "io.modelcontextprotocol/serverInfo";

struct Waiting {
    id: i64,
    tool: String,
    arguments: String,
    client: String,
}

struct Answer {
    status: u16,
    body: String,
}

struct Shared {
    port: u16,
    token: [u8; 32],
    tools: Value,
    instructions: String,
    /// Calls the app has not taken yet.
    calls: Mutex<VecDeque<Waiting>>,
    /// Where the answers of the calls under way go.
    answers: Mutex<HashMap<i64, oneshot::Sender<Answer>>>,
    called: Notify,
    stop: Notify,
    stopped: AtomicBool,
    connections: AtomicUsize,
}

struct Server {
    owner: InstanceKey,
    shared: Arc<Shared>,
    thread: JoinHandle<()>,
}

static SERVERS: Mutex<BTreeMap<i64, Server>> = Mutex::new(BTreeMap::new());
static NEXT: AtomicI64 = AtomicI64::new(1);

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn shared_of(server: i64) -> Option<Arc<Shared>> {
    lock(&SERVERS).get(&server).map(|server| server.shared.clone())
}

/// Listens on `port` (any free one for 0) in place of this app instance's
/// earlier server.
pub(crate) fn start(
    port: u16,
    token: &str,
    tools_json: &str,
    instructions: String,
) -> Result<AgentServer, String> {
    if token.len() < 32 {
        return Err("the access token is too short".into());
    }
    let tools: Value = serde_json::from_str(tools_json).map_err(|error| error.to_string())?;
    stop();
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, port)).map_err(|error| match error.kind() {
        std::io::ErrorKind::AddrInUse => format!("端口 {port} 已被其他程序占用"),
        _ => format!("无法监听本机端口 {port}: {error}"),
    })?;
    listener.set_nonblocking(true).map_err(|error| error.to_string())?;
    let port = listener.local_addr().map_err(|error| error.to_string())?.port();
    let shared = Arc::new(Shared {
        port,
        token: Sha256::digest(token).into(),
        tools,
        instructions,
        calls: Mutex::default(),
        answers: Mutex::default(),
        called: Notify::new(),
        stop: Notify::new(),
        stopped: AtomicBool::new(false),
        connections: AtomicUsize::new(0),
    });
    let serving = shared.clone();
    let thread = std::thread::Builder::new()
        .name("agent-api".into())
        .spawn(move || serve(listener, &serving))
        .map_err(|error| error.to_string())?;
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    lock(&SERVERS).insert(id, Server { owner: instance_key(), shared, thread });
    Ok(AgentServer { id, port: i64::from(port) })
}

/// Ends this app instance's server and what it has open.
pub(crate) fn stop() {
    let owner = instance_key();
    let ended: Vec<Server> = {
        let mut servers = lock(&SERVERS);
        let ids: Vec<i64> =
            servers.iter().filter(|(_, server)| server.owner == owner).map(|(id, _)| *id).collect();
        ids.iter().filter_map(|id| servers.remove(id)).collect()
    };
    for server in ended {
        server.shared.stopped.store(true, Ordering::Release);
        server.shared.stop.notify_one();
        server.shared.called.notify_one();
        // The port is free again once the thread is done.
        let _ = server.thread.join();
    }
}

/// The next call for the app to run; `None` once the server is stopped.
pub(crate) async fn next(server: i64) -> Option<AgentCall> {
    let shared = shared_of(server)?;
    loop {
        if shared.stopped.load(Ordering::Acquire) {
            return None;
        }
        if let Some(call) = lock(&shared.calls).pop_front() {
            return Some(AgentCall {
                id: call.id,
                tool: call.tool,
                arguments: call.arguments,
                client: call.client,
            });
        }
        shared.called.notified().await;
    }
}

/// Answers a call `next` gave. False when nobody waits for it any more.
pub(crate) fn answer(server: i64, call: i64, status: i64, body: String) -> bool {
    let Some(shared) = shared_of(server) else { return false };
    let Some(waits) = lock(&shared.answers).remove(&call) else { return false };
    waits.send(Answer { status: u16::try_from(status).unwrap_or(500), body }).is_ok()
}

/// A call under way. Dropped (the client left, the time is up), the app does
/// not get to see it any more unless it already took it.
struct Pending<'shared> {
    id: i64,
    shared: &'shared Shared,
}

impl Pending<'_> {
    /// True when the app had not taken the call, so it never runs.
    fn withdraw(&self) -> bool {
        let mut calls = lock(&self.shared.calls);
        let before = calls.len();
        calls.retain(|call| call.id != self.id);
        calls.len() < before
    }
}

impl Drop for Pending<'_> {
    fn drop(&mut self) {
        self.withdraw();
        lock(&self.shared.answers).remove(&self.id);
    }
}

fn failure(status: u16, code: &str, message: &str) -> Answer {
    Answer { status, body: json!({ "error": { "code": code, "message": message } }).to_string() }
}

async fn call(shared: &Shared, tool: &str, arguments: &Value, client: &str) -> Answer {
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    let (waits, answered) = oneshot::channel();
    lock(&shared.answers).insert(id, waits);
    let pending = Pending { id, shared };
    lock(&shared.calls).push_back(Waiting {
        id,
        tool: tool.into(),
        arguments: arguments.to_string(),
        client: client.into(),
    });
    shared.called.notify_one();
    match timeout(ANSWER_TIME, answered).await {
        Ok(Ok(answer)) => answer,
        _ if pending.withdraw() => {
            failure(503, "app_busy", "Pennygrid did not respond. The call was dropped and nothing was changed.")
        }
        _ => failure(
            504,
            "no_answer",
            "Pennygrid took the call but did not answer in time. Check list_requests before trying again.",
        ),
    }
}

fn serve(listener: TcpListener, shared: &Arc<Shared>) {
    let Ok(runtime) = tokio::runtime::Builder::new_current_thread().enable_all().build() else {
        return;
    };
    runtime.block_on(async {
        let Ok(listener) = tokio::net::TcpListener::from_std(listener) else { return };
        loop {
            tokio::select! {
                () = shared.stop.notified() => return,
                accepted = listener.accept() => match accepted {
                    Ok((stream, _)) => { tokio::spawn(connection(shared.clone(), stream)); }
                    // Out of file descriptors, or the client is gone.
                    Err(_) => tokio::time::sleep(Duration::from_millis(50)).await,
                },
            }
        }
    });
}

struct Head {
    method: String,
    path: String,
    query: String,
    headers: Vec<(String, String)>,
}

impl Head {
    fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(key, _)| key == name).map(|(_, value)| value.as_str())
    }
}

#[derive(Debug, PartialEq)]
struct Reply {
    status: u16,
    header: Option<(&'static str, &'static str)>,
    body: String,
}

impl From<Answer> for Reply {
    fn from(answer: Answer) -> Self {
        Self { status: answer.status, header: None, body: answer.body }
    }
}

fn reason(status: u16) -> &'static str {
    match status {
        200 => "OK",
        202 => "Accepted",
        400 => "Bad Request",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Not Found",
        405 => "Method Not Allowed",
        409 => "Conflict",
        411 => "Length Required",
        413 => "Content Too Large",
        423 => "Locked",
        431 => "Request Header Fields Too Large",
        503 => "Service Unavailable",
        504 => "Gateway Timeout",
        _ => "Internal Server Error",
    }
}

/// One request per connection: its close is how a client gives up on a call.
async fn connection(shared: Arc<Shared>, mut stream: TcpStream) {
    struct Open<'shared>(&'shared AtomicUsize);
    impl Drop for Open<'_> {
        fn drop(&mut self) {
            self.0.fetch_sub(1, Ordering::Relaxed);
        }
    }
    let _ = stream.set_nodelay(true);
    let open = shared.connections.fetch_add(1, Ordering::Relaxed);
    let _open = Open(&shared.connections);
    let reply = if open >= MAX_CONNECTIONS {
        failure(503, "too_many_connections", "Too many requests at once.").into()
    } else {
        match timeout(READ_TIME, read_request(&shared, &mut stream)).await {
            Ok(Ok((head, body))) => {
                let mut rest = [0; 512];
                tokio::select! {
                    reply = respond(&shared, &head, &body) => reply,
                    () = async { while matches!(stream.read(&mut rest).await, Ok(length) if length > 0) {} } => return,
                }
            }
            Ok(Err(Some(reply))) => reply,
            Ok(Err(None)) | Err(_) => return,
        }
    };
    let mut head = format!(
        "HTTP/1.1 {} {}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n",
        reply.status,
        reason(reply.status),
        reply.body.len(),
    );
    if !reply.body.is_empty() {
        head.push_str("Content-Type: application/json\r\nX-Content-Type-Options: nosniff\r\n");
    }
    if let Some((name, value)) = reply.header {
        head.push_str(&format!("{name}: {value}\r\n"));
    }
    head.push_str("\r\n");
    head.push_str(&reply.body);
    let _ = timeout(READ_TIME, async {
        stream.write_all(head.as_bytes()).await?;
        stream.shutdown().await?;
        // Closing with a refused body unread would reset the connection
        // before the client reads why.
        let mut rest = [0; 4096];
        while stream.read(&mut rest).await? > 0 {}
        Ok::<_, std::io::Error>(())
    })
    .await;
}

/// Reads the head, checks who asks, and only then reads the body. `Err(None)`:
/// the client is gone.
async fn read_request(shared: &Shared, stream: &mut TcpStream) -> Result<(Head, Vec<u8>), Option<Reply>> {
    let refuse = |status, code: &str, message: &str| Some(Reply::from(failure(status, code, message)));
    let mut bytes = Vec::new();
    let mut part = [0; 4096];
    let end = loop {
        if let Some(end) = bytes.windows(4).position(|window| window == b"\r\n\r\n") {
            break end;
        }
        if bytes.len() > MAX_HEAD {
            return Err(refuse(431, "head_too_large", "The request's headers are too large."));
        }
        match stream.read(&mut part).await {
            Ok(length) if length > 0 => bytes.extend_from_slice(&part[..length]),
            _ => return Err(None),
        }
    };
    let mut body = bytes.split_off(end + 4);
    let head = parse_head(&bytes[..end])
        .ok_or_else(|| refuse(400, "bad_request", "This is not an HTTP/1.1 request."))?;
    if let Some(refused) = refusal(shared, &head) {
        return Err(Some(refused));
    }
    if head.header("transfer-encoding").is_some() {
        return Err(refuse(411, "length_required", "Send the body with a Content-Length."));
    }
    let length = match head.header("content-length") {
        None => 0,
        Some(text) => text
            .parse::<usize>()
            .map_err(|_| refuse(400, "bad_request", "The Content-Length is not a number."))?,
    };
    if length > MAX_BODY {
        return Err(refuse(413, "body_too_large", "The request's body is over 1 MiB."));
    }
    if head.header("expect").is_some() && body.len() < length {
        stream.write_all(b"HTTP/1.1 100 Continue\r\n\r\n").await.map_err(|_| None)?;
    }
    while body.len() < length {
        match stream.read(&mut part).await {
            Ok(read) if read > 0 => body.extend_from_slice(&part[..read]),
            _ => return Err(None),
        }
    }
    body.truncate(length);
    Ok((head, body))
}

fn parse_head(bytes: &[u8]) -> Option<Head> {
    let text = std::str::from_utf8(bytes).ok()?;
    let mut lines = text.split("\r\n");
    let mut words = lines.next()?.split(' ');
    let method = words.next()?.to_string();
    let target = words.next()?;
    if !words.next()?.starts_with("HTTP/1.") || !target.starts_with('/') {
        return None;
    }
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    let headers = lines
        .map(|line| {
            let (name, value) = line.split_once(':')?;
            Some((name.to_ascii_lowercase(), value.trim().to_string()))
        })
        .collect::<Option<Vec<_>>>()?;
    Some(Head { method, path: path.into(), query: query.into(), headers })
}

/// Why this request is not answered, whatever it asks.
fn refusal(shared: &Shared, head: &Head) -> Option<Reply> {
    let own = ["127.0.0.1", "localhost"].map(|host| format!("{host}:{}", shared.port));
    let host = head.header("host").unwrap_or_default().to_ascii_lowercase();
    if !own.contains(&host) {
        return Some(failure(403, "forbidden_host", "Ask for this server by 127.0.0.1 and its port.").into());
    }
    if let Some(origin) = head.header("origin") {
        let origin = origin.to_ascii_lowercase();
        if !own.iter().any(|host| origin == format!("http://{host}")) {
            return Some(failure(403, "forbidden_origin", "Web pages cannot use this server.").into());
        }
    }
    let token = head
        .header("authorization")
        .and_then(|value| value.split_once(' '))
        .filter(|(scheme, _)| scheme.eq_ignore_ascii_case("bearer"))
        .map_or("", |(_, token)| token.trim());
    let given: [u8; 32] = Sha256::digest(token).into();
    let differs = given.iter().zip(shared.token).fold(0, |all, (one, other)| all | (one ^ other));
    (differs != 0).then(|| Reply {
        header: Some(("WWW-Authenticate", "Bearer")),
        ..failure(401, "unauthorized", "Send the access token from Pennygrid's settings as a Bearer token.").into()
    })
}

async fn respond(shared: &Shared, head: &Head, body: &[u8]) -> Reply {
    if head.path == "/mcp" {
        return mcp(shared, head, body).await;
    }
    match route(head, body) {
        Ok((tool, arguments)) => call(shared, tool, &arguments, &agent_name(head)).await.into(),
        Err(reply) => reply,
    }
}

/// The client as it names itself, for the user to read; nothing trusts it.
fn agent_name(head: &Head) -> String {
    let agent = head.header("user-agent").unwrap_or_default();
    short_name(agent.split(['/', ' ']).next().unwrap_or_default())
}

fn short_name(name: &str) -> String {
    name.chars().filter(|letter| !letter.is_control()).take(40).collect::<String>().trim().to_string()
}

// ---------- the JSON API ----------

/// The tool a path under `/v1` stands for, and its arguments: those in the
/// query and the body, and the id in the path.
fn route(head: &Head, body: &[u8]) -> Result<(&'static str, Value), Reply> {
    let missing = || Reply::from(failure(404, "not_found", "There is nothing at this address."));
    let path = head.path.strip_prefix("/v1/").ok_or_else(missing)?;
    let parts: Vec<&str> = path.split('/').collect();
    let method = head.method.as_str();
    let (tool, id) = match (method, parts.as_slice()) {
        ("GET", ["book"]) => ("get_book", None),
        ("GET", ["accounts"]) => ("list_accounts", None),
        ("GET", ["categories"]) => ("list_categories", None),
        ("POST", ["categories"]) => ("create_category", None),
        ("GET", ["transactions"]) => ("list_transactions", None),
        ("POST", ["transactions"]) => ("record_transactions", None),
        ("PATCH", ["transactions", id]) => ("update_transaction", Some(("transaction_id", *id))),
        ("POST", ["transactions", id, "reverse"]) => ("reverse_transaction", Some(("transaction_id", *id))),
        ("GET", ["summary"]) => ("get_summary", None),
        ("GET", ["budgets"]) => ("list_budgets", None),
        ("GET", ["requests"]) => ("list_requests", None),
        ("GET", ["requests", id]) => ("list_requests", Some(("request_id", *id))),
        (
            _,
            ["book" | "accounts" | "categories" | "transactions" | "summary" | "budgets" | "requests"]
            | ["transactions" | "requests", _]
            | ["transactions", _, "reverse"],
        ) => return Err(failure(405, "method_not_allowed", "This address does not take that method.").into()),
        _ => return Err(missing()),
    };
    let mut arguments = Map::new();
    for pair in head.query.split('&').filter(|pair| !pair.is_empty()) {
        let (name, value) = pair.split_once('=').unwrap_or((pair, ""));
        arguments.insert(decode_query(name), Value::String(decode_query(value)));
    }
    if method != "GET" && !body.is_empty() {
        match serde_json::from_slice(body) {
            Ok(Value::Object(fields)) => arguments.extend(fields),
            _ => return Err(failure(400, "invalid_json", "The body is not a JSON object.").into()),
        }
    }
    if let Some((name, value)) = id {
        arguments.insert(name.into(), Value::String(decode_query(value)));
    }
    if let Some(key) = head.header("idempotency-key").filter(|_| method != "GET") {
        arguments.insert("idempotency_key".into(), Value::String(key.into()));
    }
    Ok((tool, Value::Object(arguments)))
}

fn decode_query(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        let escaped = (bytes[index] == b'%')
            .then(|| bytes.get(index + 1..index + 3))
            .flatten()
            .and_then(|digits| std::str::from_utf8(digits).ok())
            .and_then(|digits| u8::from_str_radix(digits, 16).ok());
        match escaped {
            Some(byte) => {
                decoded.push(byte);
                index += 3;
            }
            None => {
                decoded.push(if bytes[index] == b'+' { b' ' } else { bytes[index] });
                index += 1;
            }
        }
    }
    String::from_utf8_lossy(&decoded).into_owned()
}

// ---------- MCP ----------

fn rpc_error(status: u16, id: &Value, code: i64, message: &str, data: Option<Value>) -> Reply {
    let mut error = json!({ "code": code, "message": message });
    if let Some(data) = data {
        error["data"] = data;
    }
    Reply {
        status,
        header: None,
        body: json!({ "jsonrpc": "2.0", "id": id, "error": error }).to_string(),
    }
}

/// A header's value, which MCP clients encode when it is not plain ASCII.
fn header_text(head: &Head, name: &str) -> Option<String> {
    let value = head.header(name)?;
    match value.strip_prefix("=?base64?").and_then(|value| value.strip_suffix("?=")) {
        Some(encoded) => String::from_utf8(crate::ledger::base64_decode(encoded)?).ok(),
        None => Some(value.to_string()),
    }
}

fn server_info() -> Value {
    json!({ "name": "pennygrid", "title": "Pennygrid", "version": env!("CARGO_PKG_VERSION") })
}

/// MCP over Streamable HTTP, without sessions: every POST is answered with
/// one JSON body.
async fn mcp(shared: &Shared, head: &Head, body: &[u8]) -> Reply {
    if head.method != "POST" {
        return Reply {
            header: Some(("Allow", "POST")),
            ..failure(405, "method_not_allowed", "Send MCP messages with POST.").into()
        };
    }
    let Ok(message) = serde_json::from_slice::<Value>(body) else {
        return rpc_error(400, &Value::Null, -32700, "Parse error", None);
    };
    let id = match message.get("id") {
        _ if !message.is_object() => {
            return rpc_error(400, &Value::Null, -32600, "Send one JSON-RPC message per request", None);
        }
        // Notifications ask for nothing, and this server asks nothing that a
        // response could be for.
        None => return Reply { status: 202, header: None, body: String::new() },
        Some(id @ (Value::String(_) | Value::Number(_))) => id,
        Some(_) => return rpc_error(400, &Value::Null, -32600, "The request id is not valid", None),
    };
    let Some(method) = message["method"].as_str() else {
        return if message.get("result").is_some() || message.get("error").is_some() {
            Reply { status: 202, header: None, body: String::new() }
        } else {
            rpc_error(400, id, -32600, "The request has no method", None)
        };
    };
    let params = &message["params"];
    let stated = header_text(head, "mcp-protocol-version");
    let version = params["_meta"][META_VERSION].as_str();
    let modern = version.is_some()
        || method == "server/discover"
        || stated.as_deref().is_some_and(|stated| !LEGACY.contains(&stated));
    if modern {
        let name = params["name"].as_str();
        if version.is_none()
            || stated.as_deref() != version
            || header_text(head, "mcp-method").as_deref() != Some(method)
            || (method == "tools/call" && header_text(head, "mcp-name").as_deref() != name)
        {
            return rpc_error(
                400,
                id,
                -32020,
                "The MCP-Protocol-Version, Mcp-Method and Mcp-Name headers must match the request",
                None,
            );
        }
        if version != Some(MODERN) {
            let supported: Vec<&str> = std::iter::once(MODERN).chain(LEGACY).collect();
            let data = json!({ "supported": supported, "requested": version });
            return rpc_error(400, id, -32022, "Unsupported protocol version", Some(data));
        }
    }
    let mut result = match method {
        "server/discover" => json!({
            "supportedVersions": std::iter::once(MODERN).chain(LEGACY).collect::<Vec<_>>(),
            "capabilities": { "tools": {} },
            "instructions": shared.instructions,
            "ttlMs": 300_000,
            "cacheScope": "private",
        }),
        "initialize" if !modern => {
            let asked = params["protocolVersion"].as_str().unwrap_or_default();
            json!({
                "protocolVersion": if LEGACY.contains(&asked) { asked } else { LEGACY[0] },
                "capabilities": { "tools": {} },
                "serverInfo": server_info(),
                "instructions": shared.instructions,
            })
        }
        "ping" if !modern => json!({}),
        "tools/list" if modern => json!({ "tools": shared.tools, "ttlMs": 300_000, "cacheScope": "private" }),
        "tools/list" => json!({ "tools": shared.tools }),
        "tools/call" => {
            let name = params["name"].as_str().unwrap_or_default();
            let known = shared.tools.as_array().is_some_and(|tools| tools.iter().any(|tool| tool["name"] == name));
            if !known {
                let status = if modern { 400 } else { 200 };
                return rpc_error(status, id, -32602, &format!("Unknown tool: {name}"), None);
            }
            let arguments = match &params["arguments"] {
                Value::Null => json!({}),
                given => given.clone(),
            };
            let client = params["_meta"][META_CLIENT]["name"]
                .as_str()
                .map_or_else(|| agent_name(head), short_name);
            let answer = call(shared, name, &arguments, &client).await;
            let failed = answer.status >= 400;
            let mut result = json!({
                "content": [{ "type": "text", "text": answer.body }],
                "isError": failed,
            });
            if !failed {
                result["structuredContent"] = serde_json::from_str(&answer.body).unwrap_or_default();
            }
            result
        }
        _ => {
            let status = if modern { 404 } else { 200 };
            return rpc_error(status, id, -32601, "Method not found", None);
        }
    };
    if modern {
        result["resultType"] = json!("complete");
        result["_meta"] = json!({ META_SERVER: server_info() });
    }
    Reply {
        status: 200,
        header: None,
        body: json!({ "jsonrpc": "2.0", "id": id, "result": result }).to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};

    const TOKEN: &str = "0123456789abcdef0123456789abcdef";

    fn send(port: i64, request: &str, headers: &str, body: &str) -> (u16, Value) {
        let mut stream = std::net::TcpStream::connect(("127.0.0.1", u16::try_from(port).unwrap())).unwrap();
        let length = body.len();
        write!(stream, "{request} HTTP/1.1\r\n{headers}Content-Length: {length}\r\n\r\n{body}").unwrap();
        let mut reply = String::new();
        stream.read_to_string(&mut reply).unwrap();
        let (head, body) = reply.split_once("\r\n\r\n").unwrap();
        let status = head.split(' ').nth(1).unwrap().parse().unwrap();
        (status, serde_json::from_str(body).unwrap_or_default())
    }

    #[test]
    fn only_the_token_holder_on_this_machine_reaches_the_tools() {
        let tools = json!([{ "name": "list_accounts", "inputSchema": { "type": "object" } }]);
        let server = start(0, TOKEN, &tools.to_string(), "Keep books.".into()).unwrap();
        let (id, port) = (server.id, server.port);
        let app = std::thread::spawn(move || {
            let runtime = tokio::runtime::Builder::new_current_thread().build().unwrap();
            let mut seen = Vec::new();
            while let Some(call) = runtime.block_on(next(id)) {
                assert!(answer(id, call.id, 200, json!({ "ok": true }).to_string()));
                seen.push((call.tool, call.arguments, call.client));
            }
            seen
        });
        let host = format!("Host: 127.0.0.1:{port}\r\n");
        let own = format!("{host}Authorization: Bearer {TOKEN}\r\nUser-Agent: tester/1.0\r\n");

        assert_eq!(send(port, "GET /v1/accounts", &host, "").0, 401);
        assert_eq!(send(port, "GET /v1/accounts", &format!("{host}Authorization: Bearer no\r\n"), "").0, 401);
        let elsewhere = own.replace("127.0.0.1", "evil.example");
        assert_eq!(send(port, "GET /v1/accounts", &elsewhere, "").0, 403);
        assert_eq!(send(port, "GET /v1/accounts", &format!("{own}Origin: https://evil.example\r\n"), "").0, 403);
        assert_eq!(send(port, "GET /v1/nothing", &own, "").0, 404);
        assert_eq!(send(port, "DELETE /v1/accounts", &own, "").0, 405);
        assert_eq!(send(port, "GET /mcp", &own, "").0, 405);
        assert_eq!(send(port, "GET /v1/accounts?query=%E9%A5%AD+a", &own, ""), (200, json!({ "ok": true })));

        // A client of an earlier revision shakes hands first.
        let rpc = |method: &str, params: Value| {
            json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": params }).to_string()
        };
        let hello = send(port, "POST /mcp", &own, &rpc("initialize", json!({ "protocolVersion": "2025-06-18" })));
        assert_eq!(hello.1["result"]["protocolVersion"], "2025-06-18");
        let ready = json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }).to_string();
        assert_eq!(send(port, "POST /mcp", &own, &ready).0, 202);
        let called = send(port, "POST /mcp", &own, &rpc("tools/call", json!({ "name": "list_accounts" })));
        assert_eq!(called.1["result"]["structuredContent"], json!({ "ok": true }));

        // The current one says its version in each request and its headers.
        let meta = json!({ META_VERSION: MODERN, META_CLIENT: { "name": "robot", "version": "1" } });
        let headers = |method: &str| format!("{own}MCP-Protocol-Version: {MODERN}\r\nMcp-Method: {method}\r\n");
        let discover = rpc("server/discover", json!({ "_meta": meta }));
        let found = send(port, "POST /mcp", &headers("server/discover"), &discover);
        assert_eq!(found.1["result"]["resultType"], "complete");
        assert_eq!(found.1["result"]["supportedVersions"][0], MODERN);
        let wrong = send(port, "POST /mcp", &headers("tools/list"), &discover);
        assert_eq!((wrong.0, wrong.1["error"]["code"].as_i64()), (400, Some(-32020)));
        let later = discover.replace(MODERN, "2030-01-01");
        let refused = send(port, "POST /mcp", &headers("server/discover").replace(MODERN, "2030-01-01"), &later);
        assert_eq!((refused.0, refused.1["error"]["code"].as_i64()), (400, Some(-32022)));
        let use_tool = rpc("tools/call", json!({ "name": "list_accounts", "arguments": {}, "_meta": meta }));
        let named = format!("{}Mcp-Name: list_accounts\r\n", headers("tools/call"));
        assert_eq!(send(port, "POST /mcp", &named, &use_tool).1["result"]["isError"], false);

        stop();
        let seen = app.join().unwrap();
        assert_eq!(seen[0], ("list_accounts".into(), json!({ "query": "饭 a" }).to_string(), "tester".into()));
        assert_eq!(seen.last().unwrap().2, "robot");
        assert_eq!(seen.len(), 3);
        assert!(std::net::TcpStream::connect(("127.0.0.1", u16::try_from(port).unwrap())).is_err());
    }

    #[test]
    fn a_call_the_client_gave_up_on_never_runs() {
        let server = start(0, TOKEN, "[]", String::new()).unwrap();
        let shared = shared_of(server.id).unwrap();
        let mut stream = std::net::TcpStream::connect(("127.0.0.1", shared.port)).unwrap();
        write!(
            stream,
            "GET /v1/book HTTP/1.1\r\nHost: localhost:{}\r\nAuthorization: Bearer {TOKEN}\r\n\r\n",
            shared.port
        )
        .unwrap();
        let until = |empty: bool| {
            for _ in 0..500 {
                if lock(&shared.calls).is_empty() == empty {
                    return;
                }
                std::thread::sleep(Duration::from_millis(10));
            }
            panic!("the queue did not change");
        };
        until(false);
        drop(stream);
        until(true);
        assert!(lock(&shared.answers).is_empty());
        stop();
    }
}
