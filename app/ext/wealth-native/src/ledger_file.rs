//! The ledger as this device keeps it: a folder of binary files, each holding
//! Loro snapshots or updates as they are, history included.
//!
//! A save adds one small file with what is new; from time to time one file with
//! everything replaces the others. Loro applies updates in any order and any
//! number of times, so the files need no order, no lock between windows, and a
//! crash between writing the one and deleting the others loses nothing.
//!
//! `WEALTHL1`, then parts of a little-endian `u32` length and that many bytes:
//! the Profile, and for each book its envelope (JSON),
//! its ciphertext, its ACL and the signatures of its history. The Profile holds
//! the keys the ACLs and books are opened with, so what one save changes is
//! always in one file.

use crate::crypto::EncryptedBook;

const MAGIC: &[u8; 8] = b"WEALTHL1";

/// Documents of an install, whole or only what is new in them, as they leave or
/// enter the open ledger.
pub(crate) struct SavedLedger {
    pub profile: Vec<u8>,
    pub books: Vec<SavedBook>,
}

/// One book: its envelope without the ciphertext, the ciphertext, the ACL and
/// the encoded `history::Signatures`.
pub(crate) struct SavedBook {
    pub envelope: EncryptedBook,
    pub ciphertext: Vec<u8>,
    pub acl: Vec<u8>,
    pub signatures: Vec<u8>,
}

const CUT_SHORT: &str = "the ledger file is cut short";

pub(crate) fn push(out: &mut Vec<u8>, part: &[u8]) -> Result<(), String> {
    let len = u32::try_from(part.len()).map_err(|_| "the ledger is too large to store")?;
    out.extend_from_slice(&len.to_le_bytes());
    out.extend_from_slice(part);
    Ok(())
}

pub(crate) fn take_array<const N: usize>(rest: &mut &[u8]) -> Result<[u8; N], String> {
    let (part, after) = rest.split_first_chunk::<N>().ok_or(CUT_SHORT)?;
    *rest = after;
    Ok(*part)
}

pub(crate) fn take<'a>(rest: &mut &'a [u8]) -> Result<&'a [u8], String> {
    let len = u32::from_le_bytes(take_array(rest)?) as usize;
    if rest.len() < len {
        return Err(CUT_SHORT.into());
    }
    let (part, after) = rest.split_at(len);
    *rest = after;
    Ok(part)
}

pub(crate) fn encode(saved: &SavedLedger) -> Result<Vec<u8>, String> {
    let mut out = MAGIC.to_vec();
    push(&mut out, &saved.profile)?;
    for book in &saved.books {
        let envelope = serde_json::to_vec(&book.envelope).map_err(|error| error.to_string())?;
        push(&mut out, &envelope)?;
        push(&mut out, &book.ciphertext)?;
        push(&mut out, &book.acl)?;
        push(&mut out, &book.signatures)?;
    }
    Ok(out)
}

pub(crate) fn decode(bytes: &[u8]) -> Result<SavedLedger, String> {
    let mut rest = bytes.strip_prefix(MAGIC).ok_or("not a ledger file")?;
    let profile = take(&mut rest)?.to_vec();
    let mut books = Vec::new();
    while !rest.is_empty() {
        books.push(SavedBook {
            envelope: serde_json::from_slice(take(&mut rest)?)
                .map_err(|error| format!("a book is not an encrypted envelope: {error}"))?,
            ciphertext: take(&mut rest)?.to_vec(),
            acl: take(&mut rest)?.to_vec(),
            signatures: take(&mut rest)?.to_vec(),
        });
    }
    Ok(SavedLedger { profile, books })
}
