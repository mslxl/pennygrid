//! Reading Loro maps and values, and the encodings of bytes.

use super::*;

pub(crate) fn hex(bytes: &[u8]) -> String {
    const DIGITS: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        out.push(DIGITS[(byte >> 4) as usize] as char);
        out.push(DIGITS[(byte & 0x0f) as usize] as char);
    }
    out
}

/// The user a new transaction belongs to. Old books without an identity keep
/// the legacy owner id until they adopt one.
pub(super) fn book_user_id(book: &LoroMap) -> String {
    book.get("meta")
        .and_then(ValueExt::map)
        .and_then(|meta| map_string(&meta, "owner_user_id"))
        .unwrap_or_else(|| OWNER_ID.into())
}

pub(super) fn map_string(map: &LoroMap, key: &str) -> Option<String> {
    map.get(key)
        .and_then(ValueExt::value)
        .and_then(|value| value.as_string().map(|text| text.to_string()))
}

pub(super) fn map_bool(map: &LoroMap, key: &str) -> bool {
    map.get(key)
        .and_then(ValueExt::value)
        .and_then(|value| value.as_bool().copied())
        .unwrap_or(false)
}

pub(super) fn map_int(map: &LoroMap, key: &str) -> i64 {
    map.get(key)
        .and_then(ValueExt::value)
        .and_then(|value| match value {
            LoroValue::I64(number) => Some(number),
            LoroValue::Double(number) => Some(number as i64),
            _ => None,
        })
        .unwrap_or(0)
}

pub(super) fn currency_scale(currencies: Option<&LoroMapValue>, code: &str) -> Option<i64> {
    currencies
        .and_then(|map| map.get(code))
        .and_then(LoroValue::as_map)
        .map(|map| int_of(Some(map), "scale"))
        .filter(|scale| *scale >= 0)
}

pub(super) fn string_of(map: Option<&LoroMapValue>, key: &str) -> Option<String> {
    map.and_then(|map| map.get(key))
        .and_then(LoroValue::as_string)
        .map(|value| value.to_string())
}

pub(super) fn string_of_value(value: &Value, key: &str) -> String {
    value
        .get(key)
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string()
}

pub(super) fn int_of(map: Option<&LoroMapValue>, key: &str) -> i64 {
    map.and_then(|map| map.get(key))
        .and_then(|value| match value {
            LoroValue::I64(number) => Some(*number),
            LoroValue::Double(number) => Some(*number as i64),
            _ => None,
        })
        .unwrap_or(0)
}

pub(super) fn bool_of(map: Option<&LoroMapValue>, key: &str) -> bool {
    map.and_then(|map| map.get(key))
        .and_then(LoroValue::as_bool)
        .copied()
        .unwrap_or(false)
}

pub(crate) fn base64_encode(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b = [
            chunk[0],
            *chunk.get(1).unwrap_or(&0),
            *chunk.get(2).unwrap_or(&0),
        ];
        out.push(TABLE[(b[0] >> 2) as usize] as char);
        out.push(TABLE[(((b[0] & 0b11) << 4) | (b[1] >> 4)) as usize] as char);
        out.push(if chunk.len() > 1 {
            TABLE[(((b[1] & 0b1111) << 2) | (b[2] >> 6)) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[(b[2] & 0b111111) as usize] as char
        } else {
            '='
        });
    }
    out
}

pub(crate) fn base64_decode(text: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(text.len() / 4 * 3);
    let mut buffer = 0u32;
    let mut bits = 0;
    for byte in text.bytes() {
        let value = match byte {
            b'A'..=b'Z' => byte - b'A',
            b'a'..=b'z' => byte - b'a' + 26,
            b'0'..=b'9' => byte - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            b'=' => break,
            b'\n' | b'\r' | b' ' => continue,
            _ => return None,
        };
        buffer = (buffer << 6) | value as u32;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buffer >> bits) as u8);
        }
    }
    Some(out)
}

pub(super) trait ValueExt {
    fn map(self) -> Option<LoroMap>;
    fn value(self) -> Option<LoroValue>;
}

impl ValueExt for loro::ValueOrContainer {
    fn map(self) -> Option<LoroMap> {
        match self {
            loro::ValueOrContainer::Container(loro::Container::Map(map)) => Some(map),
            _ => None,
        }
    }

    fn value(self) -> Option<LoroValue> {
        match self {
            loro::ValueOrContainer::Value(value) => Some(value),
            _ => None,
        }
    }
}

/// The name of something the user made, such as an event or a portfolio.
pub(super) fn checked_name(name: &str) -> Result<&str, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("a name is needed".into());
    }
    if name.chars().count() > 40 {
        return Err("the name is too long".into());
    }
    Ok(name)
}
