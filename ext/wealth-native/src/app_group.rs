//! The folder the iOS app shares with its App Intents extension. The app says
//! there whether it wants screenshots as pictures, and the extension leaves
//! them there: a link is too short for one. Elsewhere there is no such folder.

use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

/// A file that is there while the AI reads pictures. ios/capture-extension
/// (`SharedPictures`) knows both names.
const WANTED: &str = "capture-pictures";
const PICTURES: &str = "captures";

#[cfg(widgetkit)]
fn folder() -> Option<PathBuf> {
    unsafe extern "C" {
        fn wealth_app_group_folder(buffer: *mut u8, capacity: isize) -> isize;
    }
    let mut buffer = [0u8; 1024];
    // SAFETY: the Swift side writes at most `capacity` bytes and returns how many.
    let count = unsafe { wealth_app_group_folder(buffer.as_mut_ptr(), buffer.len() as isize) };
    let path = std::str::from_utf8(buffer.get(..usize::try_from(count).ok()?)?).ok()?;
    (!path.is_empty()).then(|| PathBuf::from(path))
}

#[cfg(not(widgetkit))]
fn folder() -> Option<PathBuf> {
    None
}

/// Tells the extension whether to leave pictures or to read their text itself.
pub(crate) fn want_pictures(wanted: bool) -> Result<(), String> {
    folder().map_or(Ok(()), |folder| want_in(&folder, wanted))
}

/// The picture the extension left under `name`, which is gone afterwards.
pub(crate) fn take_picture(name: &str) -> Result<Option<Vec<u8>>, String> {
    folder().map_or(Ok(None), |folder| take_from(&folder, name))
}

fn done(result: std::io::Result<()>) -> Result<(), String> {
    match result {
        Err(error) if error.kind() != ErrorKind::NotFound => Err(error.to_string()),
        _ => Ok(()),
    }
}

fn want_in(folder: &Path, wanted: bool) -> Result<(), String> {
    if wanted {
        return done(fs::write(folder.join(WANTED), ""));
    }
    done(fs::remove_file(folder.join(WANTED)))?;
    done(fs::remove_dir_all(folder.join(PICTURES)))
}

fn take_from(folder: &Path, name: &str) -> Result<Option<Vec<u8>>, String> {
    // The name comes from a link anyone can open: a UUID and nothing else.
    if name.len() != 36 || !name.bytes().all(|byte| byte.is_ascii_hexdigit() || byte == b'-') {
        return Ok(None);
    }
    let path = folder.join(PICTURES).join(name);
    let bytes = match fs::read(&path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.to_string()),
    };
    done(fs::remove_file(&path))?;
    Ok(Some(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn takes_a_picture_once_and_only_by_its_name() {
        let folder = std::env::temp_dir().join(format!("pennygrid-app-group-{}", std::process::id()));
        fs::create_dir_all(folder.join(PICTURES)).unwrap();
        want_in(&folder, true).unwrap();
        assert!(folder.join(WANTED).exists());

        let name = "1B4E28BA-2FA1-11D2-883F-0016D3CCA427";
        fs::write(folder.join(PICTURES).join(name), "picture").unwrap();
        assert_eq!(take_from(&folder, "../capture-pictures").unwrap(), None);
        assert_eq!(take_from(&folder, name).unwrap(), Some(b"picture".to_vec()));
        assert_eq!(take_from(&folder, name).unwrap(), None);

        want_in(&folder, false).unwrap();
        want_in(&folder, false).unwrap();
        assert!(!folder.join(WANTED).exists() && !folder.join(PICTURES).exists());
        fs::remove_dir_all(&folder).unwrap();
    }
}
