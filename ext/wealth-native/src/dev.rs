//! Development mode. A development build (`nsh run`, `nsh dev`, `nsh test`)
//! syncs only with other development builds. A host `nsh run` or `nsh dev`
//! launched on this machine also keeps the app's data in the app's own
//! `.dev-data/` folder instead of the system's directory for apps' data.

use std::path::PathBuf;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

static DEVELOPMENT: AtomicBool = AtomicBool::new(false);
/// The data profile this run started with (`empty`, `demo`); "" for the kept data.
static PROFILE: Mutex<String> = Mutex::new(String::new());

/// Marks this run as a development build (`appInfo().development`).
pub(crate) fn set(development: bool) {
    DEVELOPMENT.store(development, Ordering::Relaxed);
}

/// Whether this run is a development build.
pub(crate) fn on() -> bool {
    DEVELOPMENT.load(Ordering::Relaxed)
}

/// Keeps this run's data apart, in `.dev-data/<name>/`. The first call of a
/// process empties that folder and returns true; a hot reload runs the app's
/// code again and keeps what was entered since the launch.
pub(crate) fn start_profile(name: &str) -> Result<bool, String> {
    if name.is_empty() || !name.bytes().all(|byte| byte.is_ascii_lowercase()) {
        return Err(format!("{name} is not a development data profile"));
    }
    let mut profile = PROFILE.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if *profile == name {
        return Ok(false);
    }
    *profile = name.to_string();
    drop(profile);
    if let Some(dir) = data_dir() {
        match std::fs::remove_dir_all(&dir) {
            Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
                return Err(error.to_string());
            }
            _ => {}
        }
    }
    Ok(true)
}

/// `.dev-data/` next to the app's `nsh.json`, for a host `nsh run` or
/// `nsh dev` launched (they name the app's folder in `NSH_DEV_APP_DIR`);
/// `None` otherwise. A host given its own `--data-dir` keeps to it: `nsh test
/// --target` gives each test a fresh one, with the storage the test asks for.
pub(crate) fn data_dir() -> Option<PathBuf> {
    let app = std::env::var_os("NSH_DEV_APP_DIR").filter(|dir| !dir.is_empty())?;
    if std::env::args().any(|arg| arg == "--data-dir") {
        return None;
    }
    let profile = PROFILE.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    // An empty profile joins to the folder itself.
    Some(PathBuf::from(app).join(".dev-data").join(profile.as_str()))
}
