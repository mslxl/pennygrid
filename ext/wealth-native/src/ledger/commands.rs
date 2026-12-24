//! Signed commands: their payloads, checks and dispatch.

use super::*;

impl Store {
    /// Signs an unsigned command envelope with the active device key. The UI
    /// calls this before `dispatch`; the signature covers every envelope field
    /// except the signature itself.
    pub(super) fn sign(&self, raw: &str) -> Result<String, String> {
        let command: CommandEnvelope =
            serde_json::from_str(raw).map_err(|error| format!("invalid command: {error}"))?;
        if command.command_id.trim().is_empty() {
            return Err("the command has no id".into());
        }
        if command.device_id.trim().is_empty() {
            return Err("the command has no device".into());
        }
        if command.issued_at.trim().is_empty() {
            return Err("the command has no time".into());
        }
        let active_device = self.active_device()?;
        if command.device_id != active_device.id {
            return Err("only the active device can sign".into());
        }
        let secret = active_device
            .secret_key
            .ok_or("the active device has no secret key")?;
        let key =
            SigningKey::from_slice(&base64_decode(&secret).ok_or("the device key is corrupt")?)
                .map_err(|_| "the device key is corrupt")?;
        let canonical = canonical_command(&command)?;
        let signature: Signature = key.sign(canonical.as_bytes());
        let signed = json!({
            "command_id": command.command_id,
            "book_id": command.book_id,
            "device_id": command.device_id,
            "issued_at": command.issued_at,
            "acl_rev": command.acl_rev,
            "payload": command.payload,
            "signature": base64_encode(&signature.to_bytes()),
        });
        Ok(signed.to_string())
    }

    /// Applies one locally signed command after checking its book, replay
    /// state, device signature and current ACL revision.
    #[cfg(test)]
    pub(super) fn execute_signed(&mut self, raw: &str) -> Result<Snapshot, String> {
        self.execute_signed_inner(raw)?;
        self.snapshot()
    }

    /// Applies one command without rebuilding the UI snapshot, or leaves the
    /// Book as it was: a command can be refused after it wrote some of its
    /// rows, and Loro has no rollback.
    pub(super) fn execute_signed_inner(&mut self, raw: &str) -> Result<(), String> {
        self.prepare_write()?;
        self.book.commit();
        let before = self.book.state_frontiers();
        let applied = self.apply_signed(raw);
        if applied.is_err() {
            self.book.commit();
            if self.book.state_frontiers() != before {
                commit_message(&self.book, "Undo a rejected command");
                self.book
                    .revert_to(&before)
                    .map_err(|error| error.to_string())?;
                self.sign_rest()?;
            }
        }
        applied
    }

    fn apply_signed(&mut self, raw: &str) -> Result<(), String> {
        let command: CommandEnvelope =
            serde_json::from_str(raw).map_err(|error| format!("invalid command: {error}"))?;
        if command.command_id.trim().is_empty() {
            return Err("the command has no id".into());
        }
        if command.device_id.trim().is_empty() {
            return Err("the command has no device".into());
        }
        if command.issued_at.trim().is_empty() {
            return Err("the command has no time".into());
        }
        if command.book_id != self.book_id {
            return Err("the command is for another book".into());
        }

        let book = self.book.get_map(BOOK_ROOT);
        let commands = book
            .ensure_mergeable_map("commands")
            .map_err(|error| error.to_string())?;
        if commands.get(&command.command_id).is_some() {
            return Err("the command was already applied".into());
        }
        self.verify_signature(&command)?;
        let acl = self.verify_acl()?;
        if command.acl_rev != acl.rev {
            return Err("the command was signed for another ACL revision".into());
        }
        let signer = self
            .device(&command.device_id)
            .ok_or("the signing device is not registered")?;
        let role = acl
            .role_for_device_at(&signer.user_id, &command.device_id, command.acl_rev)
            .ok_or("the signing device has no active role")?;
        if role == ROLE_VIEWER {
            return Err("a viewer cannot write".into());
        }
        let payload: CommandPayload = serde_json::from_value(command.payload.clone())
            .map_err(|error| format!("invalid command payload: {error}"))?;

        payload.check_account_currencies(&book)?;
        commit_message(&self.book, &format!("Apply {}", payload.kind()));
        payload.apply(&book, &command)?;

        commands
            .insert(
                &command.command_id,
                json!({
                    "type": payload.kind(),
                    "book_id": command.book_id.as_str(),
                    "device_id": command.device_id.as_str(),
                    "acl_rev": command.acl_rev,
                    "issued_at": command.issued_at.as_str(),
                    // Kept with the record so another device can apply the
                    // same signed command instead of trusting derived state.
                    "payload": command.payload,
                    "signature": command.signature.as_str(),
                }),
            )
            .map_err(|error| error.to_string())?;
        self.note_device_command(&command.device_id, &command.issued_at)?;
        self.sign_history(command.acl_rev)
    }

    /// Records that a device signed an accepted command. This is the audit
    /// trail's "last seen" field, separate from the command log in the Book.
    pub(super) fn note_device_command(&mut self, device_id: &str, issued_at: &str) -> Result<(), String> {
        let profile = self.profile.get_map(PROFILE_ROOT);
        let devices = profile
            .ensure_mergeable_map("devices")
            .map_err(|error| error.to_string())?;
        let device = devices
            .get(device_id)
            .and_then(ValueExt::map)
            .ok_or("the signing device is not registered")?;
        commit_message(&self.profile, "Record device command");
        device
            .insert("last_command_at", issued_at.trim())
            .map_err(|error| error.to_string())?;
        self.profile.commit();
        Ok(())
    }

    /// Verifies that the envelope was signed by an active registered device.
    fn verify_signature(&self, command: &CommandEnvelope) -> Result<(), String> {
        if command.signature.trim().is_empty() {
            return Err("the command is not signed".into());
        }
        let device = self
            .device(&command.device_id)
            .ok_or("the signing device is not registered")?;
        if device.status != DEVICE_ACTIVE {
            return Err("the signing device was replaced".into());
        }
        self.verify_command(command)
    }

    /// Verifies that a registered device, active or not, signed the envelope.
    pub(super) fn verify_command(&self, command: &CommandEnvelope) -> Result<(), String> {
        let device = self
            .device(&command.device_id)
            .ok_or("the signing device is not registered")?;
        let public = base64_decode(&device.public_key).ok_or("the device key is corrupt")?;
        let verifying_key =
            VerifyingKey::from_sec1_bytes(&public).map_err(|_| "the device key is corrupt")?;
        let signature =
            base64_decode(&command.signature).ok_or("the command signature is not base64")?;
        let signature =
            Signature::from_slice(&signature).map_err(|_| "the command signature is malformed")?;
        let canonical = canonical_command(command)?;
        verifying_key
            .verify(canonical.as_bytes(), &signature)
            .map_err(|_| "the command signature is invalid".into())
    }

    /// Behavior tests write unsigned envelopes and let this helper sign them,
    /// so they exercise the same dispatch path as the UI. Security tests call
    /// `execute_signed` directly with forged or replayed envelopes.
    /// Like `dispatch`, but without deriving a snapshot after every command.
    /// For the demo data and the 1000-operation convergence test.
    pub(super) fn dispatch_quiet(&mut self, raw: &str) -> Result<(), String> {
        let mut value: Value =
            serde_json::from_str(raw).map_err(|error| format!("invalid command: {error}"))?;
        let active = self.active_device()?.id;
        let rev = self.verify_acl()?.rev;
        value["device_id"] = json!(active);
        value["acl_rev"] = json!(rev);
        let signed = self.sign(&value.to_string())?;
        self.execute_signed_inner(&signed)
    }

    #[cfg(test)]
    pub(super) fn command_count(&self) -> usize {
        let commands = self.book.get_map(BOOK_ROOT).get("commands").and_then(ValueExt::map);
        commands.map_or(0, |commands| commands.len())
    }

    #[cfg(test)]
    pub(super) fn dispatch(&mut self, raw: &str) -> Result<Snapshot, String> {
        let mut value: Value =
            serde_json::from_str(raw).map_err(|error| format!("invalid command: {error}"))?;
        let active = self.active_device()?.id;
        let rev = self.verify_acl()?.rev;
        value["device_id"] = json!(active);
        value["acl_rev"] = json!(rev);
        let signed = self.sign(&value.to_string())?;
        self.execute_signed(&signed)
    }
}

/// A command envelope. `payload` stays a JSON value until the signature over
/// the canonical envelope has been checked.
#[derive(Debug, Deserialize)]
pub(super) struct CommandEnvelope {
    #[serde(default)]
    pub(super) command_id: String,
    #[serde(default)]
    pub(super) book_id: String,
    #[serde(default)]
    pub(super) device_id: String,
    #[serde(default)]
    pub(super) issued_at: String,
    /// The ACL revision this command was signed against.
    #[serde(default)]
    pub(super) acl_rev: i64,
    pub(super) payload: Value,
    #[serde(default)]
    pub(super) signature: String,
}

/// The fields a device signs. `serde_json` stores object keys in sorted order,
/// so the payload's canonical form does not depend on property order.
#[derive(Serialize)]
struct CanonicalCommand<'a> {
    command_id: &'a str,
    book_id: &'a str,
    device_id: &'a str,
    issued_at: &'a str,
    acl_rev: i64,
    payload: Value,
}

fn canonical_command(command: &CommandEnvelope) -> Result<String, String> {
    serde_json::to_string(&CanonicalCommand {
        command_id: &command.command_id,
        book_id: &command.book_id,
        device_id: &command.device_id,
        issued_at: &command.issued_at,
        acl_rev: command.acl_rev,
        payload: canonical_value(&command.payload),
    })
    .map_err(|error| format!("the command could not be canonicalized: {error}"))
}

/// Sorts every object key, so the signed bytes do not depend on the JSON
/// serializer's feature flags or on the sender's property order.
pub(super) fn canonical_value(value: &Value) -> Value {
    match value {
        Value::Object(map) => {
            let sorted: BTreeMap<&str, Value> = map
                .iter()
                .map(|(key, value)| (key.as_str(), canonical_value(value)))
                .collect();
            Value::Object(
                sorted
                    .into_iter()
                    .map(|(key, value)| (key.to_string(), value))
                    .collect(),
            )
        }
        Value::Array(items) => Value::Array(items.iter().map(canonical_value).collect()),
        other => other.clone(),
    }
}

pub(super) struct DeviceSecret {
    pub(super) id: String,
    pub(super) secret_key: Option<String>,
}

pub(super) fn replace_device(profile: &LoroMap, device_id: &str) -> Result<(), String> {
    let devices = profile
        .ensure_mergeable_map("devices")
        .map_err(|error| error.to_string())?;
    if let Some(device) = devices.get(device_id).and_then(ValueExt::map) {
        device
            .insert("status", DEVICE_REPLACED)
            .map_err(|error| error.to_string())?;
        device
            .insert("replaced_at", CREATED_AT)
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

pub(super) fn commit_message(doc: &LoroDoc, message: &str) {
    let seconds = (nsh_core::time::unix_ms() / 1000.0) as i64;
    doc.set_next_commit_options(CommitOptions::new().commit_msg(message).timestamp(seconds));
}

pub(super) fn read_history(doc: &LoroDoc) -> Vec<Version> {
    let head = doc.oplog_frontiers().iter().next().map(|id| id.to_string());
    let empty = loro::VersionVector::default();
    let Ok(schema) = doc.export_json_updates_without_peer_compression(&empty, &doc.oplog_vv())
    else {
        return Vec::new();
    };
    let mut versions: Vec<Version> = schema
        .changes
        .iter()
        .map(|change| {
            let id = change.id.to_string();
            Version {
                id: id.clone(),
                message: change.msg.clone().unwrap_or_else(|| "Edit".to_owned()),
                timestamp: change.timestamp as f64 * 1000.0,
                current: head.as_deref() == Some(id.as_str()),
            }
        })
        .collect();
    versions.reverse();
    versions
}

pub(super) fn read_commands(book: &LoroMapValue) -> Vec<CommandRecord> {
    let mut records: Vec<CommandRecord> = book
        .get("commands")
        .and_then(LoroValue::as_map)
        .map(|map| {
            map.iter()
                .map(|(id, value)| {
                    let map = value.as_map();
                    CommandRecord {
                        id: id.to_string(),
                        kind: string_of(map, "type").unwrap_or_default(),
                        device_id: string_of(map, "device_id").unwrap_or_default(),
                        acl_rev: int_of(map, "acl_rev"),
                        issued_at: string_of(map, "issued_at").unwrap_or_default(),
                    }
                })
                .collect()
        })
        .unwrap_or_default();
    records.sort_by(|left, right| {
        right
            .issued_at
            .cmp(&left.issued_at)
            .then_with(|| right.id.cmp(&left.id))
    });
    records
}
