//! Signs a message with an Ethereum key as wallets do (EIP-191), for venues
//! that know their users by one. It signs text only, never a transaction.

use k256::ecdsa::SigningKey;
use sha3::{Digest, Keccak256};

/// The signature of `message` as `0x` and 65 bytes in hex.
pub(crate) fn sign_message(private_key: &str, message: &str) -> Result<String, String> {
    let hex = private_key.trim();
    let hex = hex.strip_prefix("0x").unwrap_or(hex);
    if hex.len() != 64 || !hex.is_ascii() {
        return Err("the key is not 32 bytes in hex".into());
    }
    let bytes = (0..32)
        .map(|index| u8::from_str_radix(&hex[index * 2..index * 2 + 2], 16))
        .collect::<Result<Vec<u8>, _>>()
        .map_err(|_| "the key is not 32 bytes in hex")?;
    let key = SigningKey::from_slice(&bytes).map_err(|_| "the key is not valid")?;
    let mut hash = Keccak256::new();
    hash.update(format!("\x19Ethereum Signed Message:\n{}", message.len()));
    hash.update(message);
    let (signature, recovery) = key
        .sign_prehash_recoverable(&hash.finalize())
        .map_err(|_| "signing failed")?;
    let mut out = String::from("0x");
    for byte in signature.to_bytes() {
        out.push_str(&format!("{byte:02x}"));
    }
    out.push_str(&format!("{:02x}", 27 + recovery.to_byte()));
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn signs_a_message_as_web3_does() {
        // The example of web3.js's `eth.accounts.sign`.
        let key = "0x4c0883a69102937d6231471b5dbb6204fe5129617082792ae468d01a3f362318";
        assert_eq!(
            sign_message(key, "Some data").unwrap(),
            "0xb91467e570a6466aa9e9876cbcd013baba02900b8979d43fe208a4a4f339f5fd\
             6007e74cd82e037b800186422fc2da167c747ef045e5d18a5f5d4300f8e1a0291c"
        );
        assert!(sign_message("0x12", "Some data").is_err());
    }
}
