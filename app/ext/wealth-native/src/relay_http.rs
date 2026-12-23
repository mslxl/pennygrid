//! The little HTTP the relay speaks: one request per connection, behind a
//! reverse proxy that does TLS. Everything has a deadline and a size.

use std::collections::HashMap;
use std::io::{BufReader, ErrorKind, Read, Write};
use std::net::{IpAddr, TcpStream};
use std::time::{Duration, Instant};

const MAX_HEAD_BYTES: usize = 16 * 1024;

/// A socket whose whole use, not each read, ends by `until`: a client that
/// sends one byte at a time cannot hold it.
pub(crate) struct Timed {
    stream: TcpStream,
    pub until: Instant,
}

impl Timed {
    pub(crate) fn new(stream: TcpStream, time: Duration) -> Self {
        let _ = stream.set_nodelay(true);
        Self { stream, until: Instant::now() + time }
    }

    fn left(&self) -> std::io::Result<Option<Duration>> {
        let left = self.until.saturating_duration_since(Instant::now());
        if left.is_zero() { Err(ErrorKind::TimedOut.into()) } else { Ok(Some(left)) }
    }
}

impl Read for Timed {
    fn read(&mut self, buffer: &mut [u8]) -> std::io::Result<usize> {
        self.stream.set_read_timeout(self.left()?)?;
        self.stream.read(buffer)
    }
}

impl Write for Timed {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        self.stream.set_write_timeout(self.left()?)?;
        // Small enough that the deadline is looked at again.
        self.stream.write(&bytes[..bytes.len().min(64 * 1024)])
    }

    fn flush(&mut self) -> std::io::Result<()> {
        self.stream.flush()
    }
}

pub(crate) struct Head {
    pub method: String,
    pub path: String,
    headers: HashMap<String, String>,
}

impl Head {
    pub(crate) fn header(&self, name: &str) -> &str {
        self.headers.get(name).map_or("", String::as_str)
    }
}

fn read_line(reader: &mut BufReader<Timed>, room: &mut usize) -> Option<String> {
    let mut line = Vec::new();
    loop {
        let mut byte = [0];
        reader.read_exact(&mut byte).ok()?;
        *room = room.checked_sub(1)?;
        if byte[0] == b'\n' {
            break;
        }
        line.push(byte[0]);
    }
    if line.last() == Some(&b'\r') {
        line.pop();
    }
    String::from_utf8(line).ok()
}

/// `None` when it is not a request, is too large or takes too long.
pub(crate) fn read_head(reader: &mut BufReader<Timed>) -> Option<Head> {
    let mut room = MAX_HEAD_BYTES;
    let first = read_line(reader, &mut room)?;
    let mut parts = first.split(' ');
    let (method, target, version) = (parts.next()?, parts.next()?, parts.next()?);
    if !version.starts_with("HTTP/1.") {
        return None;
    }
    let mut headers = HashMap::new();
    loop {
        let line = read_line(reader, &mut room)?;
        if line.is_empty() {
            break;
        }
        let (name, value) = line.split_once(':')?;
        // Several of one name are one list.
        headers
            .entry(name.to_ascii_lowercase())
            .and_modify(|all: &mut String| {
                all.push(',');
                all.push_str(value.trim());
            })
            .or_insert_with(|| value.trim().to_string());
    }
    let path = target.split('?').next().unwrap_or_default().to_string();
    Some(Head { method: method.into(), path, headers })
}

/// Reads the body, at most `limit` bytes. `hold` is asked before each part is
/// kept; the error is an HTTP status.
pub(crate) fn read_body(
    reader: &mut BufReader<Timed>,
    head: &Head,
    limit: usize,
    mut hold: impl FnMut(usize) -> bool,
) -> Result<Vec<u8>, u16> {
    if head.header("expect").eq_ignore_ascii_case("100-continue") {
        let _ = reader.get_mut().write_all(b"HTTP/1.1 100 Continue\r\n\r\n");
    }
    let mut body = Vec::new();
    let mut take = |reader: &mut BufReader<Timed>, mut left: usize| -> Result<(), u16> {
        if left > limit - body.len() {
            return Err(413);
        }
        while left > 0 {
            let part = left.min(256 * 1024);
            if !hold(part) {
                return Err(503);
            }
            let start = body.len();
            body.resize(start + part, 0);
            reader.read_exact(&mut body[start..]).map_err(|_| 408u16)?;
            left -= part;
        }
        Ok(())
    };
    if head.header("transfer-encoding").eq_ignore_ascii_case("chunked") {
        loop {
            let line = read_line(reader, &mut 1024).ok_or(400u16)?;
            let size = line.split(';').next().unwrap_or_default().trim();
            let size = usize::from_str_radix(size, 16).map_err(|_| 400u16)?;
            if size == 0 {
                return Ok(body);
            }
            take(reader, size)?;
            read_line(reader, &mut 8).ok_or(400u16)?;
        }
    }
    take(reader, head.header("content-length").parse().map_err(|_| 411u16)?)?;
    Ok(body)
}

pub(crate) fn write_reply(
    stream: &mut Timed,
    status: u16,
    kind: &str,
    body: &[u8],
) -> std::io::Result<()> {
    let reason = if status == 200 { "OK" } else { "Error" };
    let head = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: {kind}\r\nContent-Length: {}\r\n\
         Cache-Control: no-store\r\nConnection: close\r\n\r\n",
        body.len()
    );
    stream.write_all(head.as_bytes())?;
    stream.write_all(body)?;
    stream.flush()
}

/// An address that is not on the internet.
pub(crate) fn private(address: IpAddr) -> bool {
    match address.to_canonical() {
        IpAddr::V4(ip) => {
            let [a, b, ..] = ip.octets();
            // 100.64.0.0/10 is shared by carriers and private networks.
            ip.is_loopback()
                || ip.is_private()
                || ip.is_link_local()
                || a == 100 && (64..128).contains(&b)
        }
        IpAddr::V6(ip) => {
            ip.is_loopback() || ip.is_unique_local() || ip.is_unicast_link_local()
        }
    }
}
