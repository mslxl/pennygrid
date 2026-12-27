//! Seals the keys to other services (the user's own AI, brokers) under a key
//! the system keeps, so that they are never plain text in `Storage`, with or
//! without a PIN: a random key in the Keychain on Apple platforms, a key that
//! never leaves the Keystore on Android. Elsewhere there is no such place, and
//! the app keeps these keys only under local encryption.

#[cfg(target_os = "android")]
use android as system;
#[cfg(target_vendor = "apple")]
use apple as system;

/// Whether this platform keeps such a key.
pub(crate) const AVAILABLE: bool = cfg!(any(target_vendor = "apple", target_os = "android"));

/// Seals `plaintext` as `d1.<base64>`.
pub(crate) async fn seal(plaintext: String) -> Result<String, String> {
    run(move || {
        let sealed = system::seal(plaintext.as_bytes())?;
        Ok(format!("d1.{}", crate::ledger::base64_encode(&sealed)))
    })
    .await
}

/// Opens what `seal` made on this device.
pub(crate) async fn open(sealed: String) -> Result<String, String> {
    run(move || {
        let bytes = sealed
            .strip_prefix("d1.")
            .and_then(crate::ledger::base64_decode)
            .ok_or("the sealed key is malformed")?;
        String::from_utf8(system::open(&bytes)?).map_err(|_| "the sealed key is not UTF-8".into())
    })
    .await
}

/// On a thread of its own: macOS may ask the user before it answers.
#[cfg(any(target_vendor = "apple", target_os = "android"))]
async fn run(
    act: impl FnOnce() -> Result<String, String> + Send + 'static,
) -> Result<String, String> {
    let (sender, receiver) = tokio::sync::oneshot::channel();
    std::thread::spawn(move || sender.send(act()));
    receiver
        .await
        .map_err(|_| "the system's key store failed")?
}

#[cfg(not(any(target_vendor = "apple", target_os = "android")))]
async fn run(act: impl FnOnce() -> Result<String, String>) -> Result<String, String> {
    act()
}

#[cfg(not(any(target_vendor = "apple", target_os = "android")))]
mod system {
    pub(super) fn seal(_: &[u8]) -> Result<Vec<u8>, String> {
        Err("this platform keeps no key for the app".into())
    }

    pub(super) fn open(_: &[u8]) -> Result<Vec<u8>, String> {
        Err("this platform keeps no key for the app".into())
    }
}

#[cfg(target_vendor = "apple")]
mod apple {
    use std::sync::Mutex;

    use security_framework::passwords::{get_generic_password, set_generic_password};

    const SERVICE: &str = "com.mslxl.pennygrid";
    /// `errSecItemNotFound`.
    const NOT_FOUND: i32 = -25300;

    /// The key once read; its lock also keeps two from being made.
    static KEY: Mutex<Option<String>> = Mutex::new(None);

    fn key(create: bool) -> Result<String, String> {
        let mut kept = KEY.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some(key) = &*kept {
            return Ok(key.clone());
        }
        // macOS lets only the program that made an item read it unasked, so
        // development builds have one of their own.
        let account = if crate::dev::on() {
            "device-key-dev"
        } else {
            "device-key"
        };
        let key = match get_generic_password(SERVICE, account) {
            Ok(bytes) => String::from_utf8(bytes).map_err(|_| "the device key is malformed")?,
            Err(error) if create && error.code() == NOT_FOUND => {
                let key = crate::security::new_key()?;
                set_generic_password(SERVICE, account, key.as_bytes())
                    .map_err(|error| format!("Keychain: {error}"))?;
                key
            }
            Err(error) => return Err(format!("Keychain: {error}")),
        };
        Ok(kept.insert(key).clone())
    }

    pub(super) fn seal(plaintext: &[u8]) -> Result<Vec<u8>, String> {
        crate::security::seal_bytes(&key(true)?, plaintext)
    }

    pub(super) fn open(sealed: &[u8]) -> Result<Vec<u8>, String> {
        crate::security::open_bytes(&key(false)?, sealed)
    }
}

/// `android/capture/src/com/mslxl/pennygrid/DeviceKey.java` does the work.
#[cfg(target_os = "android")]
mod android {
    use jni::{
        JNIEnv, JavaVM,
        objects::{JByteArray, JClass, JObject, JValue},
    };

    pub(super) fn seal(plaintext: &[u8]) -> Result<Vec<u8>, String> {
        call("seal", plaintext)
    }

    pub(super) fn open(sealed: &[u8]) -> Result<Vec<u8>, String> {
        call("open", sealed)
    }

    fn call(method: &str, bytes: &[u8]) -> Result<Vec<u8>, String> {
        let context = ndk_context::android_context();
        // SAFETY: nsh sets both before the app's code runs, for the life of
        // the process.
        let (vm, app) = unsafe {
            (
                JavaVM::from_raw(context.vm().cast()).map_err(|error| error.to_string())?,
                JObject::from_raw(context.context().cast()),
            )
        };
        let mut env = vm
            .attach_current_thread()
            .map_err(|error| error.to_string())?;
        invoke(&mut env, &app, method, bytes).map_err(|error| {
            // A pending exception would end the process as the thread detaches.
            let _ = env.exception_describe();
            let _ = env.exception_clear();
            format!("Android Keystore: {error}")
        })
    }

    fn invoke(
        env: &mut JNIEnv<'_>,
        app: &JObject<'_>,
        method: &str,
        bytes: &[u8],
    ) -> jni::errors::Result<Vec<u8>> {
        // A native thread's own class loader does not know the app's classes.
        let loader = env
            .call_method(app, "getClassLoader", "()Ljava/lang/ClassLoader;", &[])?
            .l()?;
        let name = env.new_string("com.mslxl.pennygrid.DeviceKey")?;
        let class: JClass<'_> = env
            .call_method(
                &loader,
                "loadClass",
                "(Ljava/lang/String;)Ljava/lang/Class;",
                &[JValue::Object(&name)],
            )?
            .l()?
            .into();
        let input = env.byte_array_from_slice(bytes)?;
        let output: JByteArray<'_> = env
            .call_static_method(class, method, "([B)[B", &[JValue::Object(&input)])?
            .l()?
            .into();
        env.convert_byte_array(output)
    }
}
