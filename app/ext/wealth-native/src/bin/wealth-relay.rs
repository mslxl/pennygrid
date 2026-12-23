//! A self-hostable relay binary. It stores only ciphertext and token hashes;
//! point it at a data volume and put a TLS reverse proxy in front; the app
//! refuses plain HTTP to a relay on the internet.

use std::path::PathBuf;

use wealth_native::relay_server::{RelayConfig, RelayServer};

fn main() {
    let mut config = RelayConfig::default();
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--listen" => {
                if let Some(value) = args.next() {
                    config.listen = value;
                }
            }
            "--data" => {
                if let Some(value) = args.next() {
                    config.data_dir = Some(PathBuf::from(value));
                }
            }
            "--official" => config.official = true,
            "--max-bytes" => {
                if let Some(value) = args.next().and_then(|value| value.parse().ok()) {
                    config.max_bytes = value;
                }
            }
            "--max-total-bytes" => {
                if let Some(value) = args.next().and_then(|value| value.parse().ok()) {
                    config.max_total_bytes = value;
                }
            }
            "--client-ip-header" => {
                if let Some(value) = args.next() {
                    config.client_ip_header = value;
                }
            }
            "--retention-days" => {
                if let Some(value) = args.next().and_then(|value| value.parse().ok()) {
                    config.retention_days = value;
                }
            }
            "--max-devices" => {
                if let Some(value) = args.next().and_then(|value| value.parse().ok()) {
                    config.max_devices = value;
                }
            }
            "--rate-limit" => {
                if let Some(value) = args.next().and_then(|value| value.parse().ok()) {
                    config.rate_limit_per_min = value;
                }
            }
            "--invite-code" => {
                if let Some(value) = args.next() {
                    config.invite_code = value;
                }
            }
            "--help" | "-h" => {
                println!(
                    "wealth-relay {}\n\n\
                     --listen HOST:PORT     bind address (default 127.0.0.1:8787)\n\
                     --data DIR             persist ciphertext and token hashes\n\
                     --official             label this instance as the official relay\n\
                     --max-bytes N          free ciphertext quota (default 1 GiB)\n\
                     --max-total-bytes N    disk for all quotas together (default 20 GiB)\n\
                     --retention-days N     offline queue lifetime (default 30)\n\
                     --max-devices N        devices per book (default 10)\n\
                     --rate-limit N         requests per minute per token (default 120)\n\
                     --invite-code CODE     serve only apps whose address is https://CODE@HOST\n\
                     --client-ip-header H   header the proxy names the client in\n\
                                            (default: last X-Forwarded-For entry)\n",
                    env!("CARGO_PKG_VERSION")
                );
                return;
            }
            other => {
                eprintln!("unknown argument: {other}");
                std::process::exit(2);
            }
        }
    }
    let server = match RelayServer::bind(config) {
        Ok(server) => server,
        Err(error) => {
            eprintln!("{error}");
            std::process::exit(1);
        }
    };
    println!("wealth-relay listening on {}", server.address());
    server.serve();
}
