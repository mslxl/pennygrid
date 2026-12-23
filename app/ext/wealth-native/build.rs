//! WidgetKit has no Objective-C or C interface, so on iOS and macOS the crate
//! links a few lines of Swift that hand the widgets their snapshot
//! (app/apple/widgets/Publish.swift).

use std::{env, path::PathBuf, process::Command};

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    let os = env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    let abi = env::var("CARGO_CFG_TARGET_ABI").unwrap_or_default();
    println!("cargo:rustc-check-cfg=cfg(widgetkit)");
    let (sdk, platform, triple) = match (os.as_str(), abi.as_str()) {
        ("ios", "macabi") => return,
        ("ios", "sim") => ("iphonesimulator", "iphonesimulator", "apple-ios15.0-simulator"),
        ("ios", _) => ("iphoneos", "iphoneos", "apple-ios15.0"),
        ("macos", _) => ("macosx", "macosx", "apple-macos11.0"),
        _ => return,
    };
    println!("cargo:rustc-cfg=widgetkit");

    let widgets = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap()).join("../../apple/widgets");
    let sources = ["AppGroup.swift", "Publish.swift"].map(|name| widgets.join(name));
    for source in &sources {
        println!("cargo:rerun-if-changed={}", source.display());
    }
    let arch = match env::var("CARGO_CFG_TARGET_ARCH").as_deref() {
        Ok("aarch64") => "arm64",
        _ => "x86_64",
    };
    let out = PathBuf::from(env::var("OUT_DIR").unwrap());
    let sdk_path = xcrun(sdk, &["--show-sdk-path"]);
    let status = Command::new("/usr/bin/xcrun")
        .env_remove("SDKROOT")
        .args(["--sdk", sdk, "swiftc", "-O", "-parse-as-library", "-emit-library", "-static"])
        .args(["-module-name", "WealthWidgetsPublish", "-sdk", &sdk_path])
        .args(["-target", &format!("{arch}-{triple}")])
        .args(&sources)
        .arg("-o")
        .arg(out.join("libwealth_widgets_publish.a"))
        .status()
        .expect("run swiftc (is Xcode installed?)");
    assert!(status.success(), "swiftc could not build the WidgetKit bridge");

    println!("cargo:rustc-link-search=native={}", out.display());
    println!("cargo:rustc-link-lib=static=wealth_widgets_publish");
    // The archive names the Swift libraries it needs; the linker has to be
    // told where the SDK and the toolchain keep them.
    println!("cargo:rustc-link-search=native={sdk_path}/usr/lib/swift");
    let swiftc = PathBuf::from(xcrun(sdk, &["--find", "swiftc"]));
    if let Some(usr) = swiftc.ancestors().nth(2) {
        println!("cargo:rustc-link-search=native={}", usr.join("lib/swift").join(platform).display());
    }
    println!("cargo:rustc-link-lib=framework=WidgetKit");
}

fn xcrun(sdk: &str, args: &[&str]) -> String {
    let output = Command::new("/usr/bin/xcrun")
        .env_remove("SDKROOT")
        .args(["--sdk", sdk])
        .args(args)
        .output()
        .expect("run xcrun (is Xcode installed?)");
    assert!(output.status.success(), "xcrun found no {sdk} SDK");
    String::from_utf8(output.stdout).expect("an SDK path is UTF-8").trim().to_owned()
}
