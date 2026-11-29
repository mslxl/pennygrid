# The `nsh` CLI from the official release, with the runtimes the project
# targets installed. Every runtime other than this machine's own is a
# component of the release (`nsh component add …`), and a Nix store cannot
# take one at run time; carrying them here keeps `nsh run` and
# `nsh package` working offline for desktop, web, iOS and Android.
{
  lib,
  stdenv,
  fetchurl,
  autoPatchelfHook,
  gtk4,
  webkitgtk_6_0,
  glib,
  libGL,
  libxkbcommon,
  wayland,
  # The runtimes to include: `web`, `android`, `ios`, `tui`, `gpui`.
  # `ios` is only published for Apple silicon Macs.
  components ? [
    "web"
    "android"
  ],
  ...
}:
let
  version = "0.7.2";

  # Release archives carry no version in their names, so the checksums are the
  # pin. `nsh update` would replace the binary behind Nix's back; upgrade by
  # bumping `version` and these hashes instead.
  coreArchives = {
    aarch64-darwin = {
      name = "nsh-macos-arm64";
      hash = "sha256-ysQ0dnsTfwupjkv2Cbz/o9qqh/hYwANiNaS+SjaYakI=";
    };
    x86_64-darwin = {
      name = "nsh-macos-x86_64";
      hash = "sha256-uQwNYOKM9IV2sL058Cc3VSiKs7MN3nNzv6NzJHU0eWs=";
    };
    aarch64-linux = {
      name = "nsh-linux-arm64";
      hash = "sha256-isc8EvsJNnB+siFvZrY8KzWby51LVTwsyhPmrdWvhLA=";
    };
    x86_64-linux = {
      name = "nsh-linux-x86_64";
      hash = "sha256-ywh+Hmr+tM5MLnDY+APM/+N2sKc9SGBeSS7FD7vUW+w=";
    };
  };

  # The archives are named nsh-<os>-<arch>.tar.gz; Nix says <arch>-<os>.
  archiveKey = stdenv.hostPlatform.system;
  core = coreArchives.${archiveKey};

  componentArchives = {
    web = {
      archive = "nsh-web";
      hash = "sha256-1bTeQyv/qWG9Xfjto4U7eRtMnweZPCKmoCaiBqpFXV0=";
    };
    android = {
      archive = "nsh-android";
      hash = "sha256-1CuoAFD9DRebq578DXtjdBEAOngbopY0/5XaTdLFy4k=";
    };
    ios = {
      archive = "nsh-ios-macos-arm64";
      hash = "sha256-lX9BELOel+7kx+EnA434EUWCQjhbrQdPjp2TAcj3BXc=";
      systems = [ "aarch64-darwin" ];
    };
  };

  selected = map (
    name:
    let
      component = componentArchives.${name} or (throw "nsh: unknown component `${name}`");
    in
    if (component.systems or null) != null && !(lib.elem archiveKey component.systems) then
      throw "nsh: component `${name}` is not published for ${archiveKey}"
    else
      component
  ) components;
in
stdenv.mkDerivation {
  pname = "nsh";
  inherit version;

  src = fetchurl {
    url = "https://github.com/longbridge/nsh/releases/download/v${version}/${core.name}.tar.gz";
    inherit (core) hash;
  };

  # The archives hold `nsh/` at their root.
  sourceRoot = "nsh";

  nativeBuildInputs = lib.optionals stdenv.hostPlatform.isLinux [ autoPatchelfHook ];

  buildInputs = lib.optionals stdenv.hostPlatform.isLinux [
    gtk4
    webkitgtk_6_0
    glib
    libGL
    libxkbcommon
    wayland
  ];

  dontConfigure = true;
  dontBuild = true;
  dontFixup = stdenv.hostPlatform.isDarwin;

  installPhase = ''
    runHook preInstall

    mkdir -p $out/bin $out/runtime $out/components
    cp -R bin/. $out/bin/
    cp -R runtime/. $out/runtime/

    ${lib.concatMapStringsSep "\n" (component: ''
      tar -xzf ${
        fetchurl {
          url = "https://github.com/longbridge/nsh/releases/download/v${version}/${component.archive}.tar.gz";
          inherit (component) hash;
        }
      } -C $out --strip-components=1
    '') selected}

    # The CLI finds its runtimes next to itself (bin/../runtime).
    chmod +x $out/bin/nsh

    runHook postInstall
  '';

  meta = {
    description = "Native Shell: a Rust-first native UI framework for TSX and Rust apps";
    homepage = "https://nsh.dev";
    license = lib.licenses.asl20;
    platforms = [
      "aarch64-darwin"
      "x86_64-darwin"
      "aarch64-linux"
      "x86_64-linux"
    ];
    mainProgram = "nsh";
  };
}
