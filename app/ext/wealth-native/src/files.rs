//! Files in the app's data folder, on hosts with a file system of their own.
//! nsh's `fs.writeFile` takes at most 8 MiB and is not atomic; a ledger needs
//! neither limit. The web keeps its files through nsh instead.

use std::collections::HashMap;
use std::io::{ErrorKind, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::{Mutex, MutexGuard, OnceLock};

use sha2::{Digest, Sha256};

use crate::ledger::{InstanceKey, hex};

/// Where each app instance keeps its files, for the sync threads.
fn dirs() -> MutexGuard<'static, HashMap<InstanceKey, String>> {
    static DIRS: OnceLock<Mutex<HashMap<InstanceKey, String>>> = OnceLock::new();
    DIRS.get_or_init(Mutex::default)
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

pub(crate) fn set_dir(instance: InstanceKey, dir: String) {
    dirs().insert(instance, dir);
}

/// The data folder of an app instance, `None` where it has none.
pub(crate) fn dir_of(instance: InstanceKey) -> Option<String> {
    dirs().get(&instance).filter(|dir| !dir.is_empty()).cloned()
}

/// The name an attachment is kept under: its content's hash, so every device
/// can check what it received and two files never share a name.
pub(crate) fn attachment_name(bytes: &[u8], extension: &str) -> String {
    let hash = hex(&Sha256::digest(bytes));
    if extension.is_empty() {
        format!("attachments/{hash}")
    } else {
        format!("attachments/{hash}.{extension}")
    }
}

/// Keeps an attachment another device sent. One named by its hash must match
/// it, and a file that is already here is never replaced.
pub(crate) fn receive(dir: &str, file: &str, bytes: &[u8]) -> Result<(), String> {
    let name = file.strip_prefix("attachments/").unwrap_or(file);
    let (stem, extension) = name.split_once('.').unwrap_or((name, ""));
    let hashed = stem.len() == 64 && stem.bytes().all(|byte| byte.is_ascii_hexdigit());
    if hashed && attachment_name(bytes, extension) != file {
        return Err("附件内容与名称不符".into());
    }
    if exists(dir, file) { Ok(()) } else { write(dir, file, bytes) }
}

pub(crate) fn exists(dir: &str, relative: &str) -> bool {
    path_of(dir, relative).is_ok_and(|path| path.is_file())
}

/// `relative` inside `dir`; no `..`, no absolute path.
fn path_of(dir: &str, relative: &str) -> Result<PathBuf, String> {
    if dir.is_empty() {
        return Err("this host keeps no files".into());
    }
    let relative = Path::new(relative);
    if relative.as_os_str().is_empty()
        || !relative.components().all(|part| matches!(part, Component::Normal(_)))
    {
        return Err(format!("{} is not a path inside the data folder", relative.display()));
    }
    Ok(Path::new(dir).join(relative))
}

/// The bytes of a file, `None` when it does not exist.
pub(crate) fn read(dir: &str, relative: &str) -> Result<Option<Vec<u8>>, String> {
    match std::fs::read(path_of(dir, relative)?) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

/// Replaces a file, creating its folders. The bytes reach the disk in a
/// temporary file first, so a crash leaves the old file or the new one.
pub(crate) fn write(dir: &str, relative: &str, bytes: &[u8]) -> Result<(), String> {
    let path = path_of(dir, relative)?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let temporary = path.with_extension("partial");
    let mut file = std::fs::File::create(&temporary).map_err(|error| error.to_string())?;
    file.write_all(bytes)
        .and_then(|_| file.sync_all())
        .map_err(|error| error.to_string())?;
    drop(file);
    std::fs::rename(&temporary, &path).map_err(|error| error.to_string())
}

/// The names of the files in a folder; none when it does not exist. A file
/// still being written is not one yet.
pub(crate) fn list(dir: &str, relative: &str) -> Result<Vec<String>, String> {
    let entries = match std::fs::read_dir(path_of(dir, relative)?) {
        Ok(entries) => entries,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error.to_string()),
    };
    let mut names = Vec::new();
    for entry in entries {
        let entry = entry.map_err(|error| error.to_string())?;
        if let Ok(name) = entry.file_name().into_string() {
            if entry.path().extension().is_none_or(|extension| extension != "partial") {
                names.push(name);
            }
        }
    }
    Ok(names)
}

/// Deletes a file; one that does not exist is fine.
pub(crate) fn remove(dir: &str, relative: &str) -> Result<(), String> {
    match std::fs::remove_file(path_of(dir, relative)?) {
        Err(error) if error.kind() != ErrorKind::NotFound => Err(error.to_string()),
        _ => Ok(()),
    }
}
