//! Entropy for the web build. nsh compiles wasm32 with
//! `getrandom_backend="custom"`, so getrandom exports this symbol and expects
//! the host to fill the buffer. nsh's web host provides `__nsh_random_fill`
//! (Web Crypto); the runtime crate does not link its own definition into app
//! crates, so the app supplies the export.

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn __nsh_random_fill(ptr: *mut u8, len: usize) -> i32;
}

/// getrandom 0.3 and 0.4 both look up this name. Their `Error` is the same
/// single-field type, so one export serves either version.
#[unsafe(no_mangle)]
unsafe extern "Rust" fn __getrandom_v03_custom(
    ptr: *mut u8,
    len: usize,
) -> Result<(), getrandom::Error> {
    if unsafe { __nsh_random_fill(ptr, len) } == 0 {
        Ok(())
    } else {
        Err(getrandom::Error::UNSUPPORTED)
    }
}
