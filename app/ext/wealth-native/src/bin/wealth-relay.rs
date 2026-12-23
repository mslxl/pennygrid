//! The standalone relay. See "Running a relay" in app/README.md.

use wealth_native::relay_server::{RelayConfig, RelayServer};

const HELP: &str = "\
--listen HOST:PORT        bind address (default 127.0.0.1:8787)
--max-connections N       connections at once (default 4096)
--max-client-connections N
                          connections at once from one address (default 128)
--invite-code CODE        serve only apps whose address is https://CODE@HOST
--client-ip-header H      header the proxy names the client in
                          (default: last X-Forwarded-For entry)";

fn main() {
    if let Err(error) = run() {
        eprintln!("{error}");
        std::process::exit(2);
    }
}

fn run() -> Result<(), String> {
    let mut config = RelayConfig::default();
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        if arg == "--help" || arg == "-h" {
            println!("wealth-relay {}\n\n{HELP}", env!("CARGO_PKG_VERSION"));
            return Ok(());
        }
        let mut value = || args.next().ok_or(format!("{arg} needs a value"));
        let number = |text: String| text.parse().map_err(|_| format!("not a number: {text}"));
        match arg.as_str() {
            "--listen" => config.listen = value()?,
            "--max-connections" => config.max_connections = number(value()?)?,
            "--max-client-connections" => config.max_client_connections = number(value()?)?,
            "--invite-code" => config.invite_code = value()?,
            "--client-ip-header" => config.client_ip_header = value()?.to_ascii_lowercase(),
            _ => return Err(format!("unknown argument: {arg}")),
        }
    }
    let server = RelayServer::bind(config)?;
    println!("wealth-relay listening on {}", server.address());
    server.serve()
}
