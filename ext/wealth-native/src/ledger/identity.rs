//! Who writes on this device: the recovery phrase, the root key and the device keys.

use super::*;

/// A freshly created local identity: the user root (encoded by the recovery
/// phrase) and one device key that signs this install's commands.
pub(super) struct LocalIdentity {
    pub(super) user_id: String,
    pub(super) root_secret: String,
    pub(super) device_id: String,
    pub(super) device_name: String,
    pub(super) public_key: String,
    pub(super) secret_key: String,
}

impl LocalIdentity {
    pub(super) fn generate(device_id: &str, device_name: &str) -> Result<Self, String> {
        let mut entropy = [0u8; 32];
        getrandom::fill(&mut entropy).map_err(|error| format!("no secure randomness: {error}"))?;
        Self::from_root(&entropy, device_id, device_name)
    }

    /// Rebuilds the user root from an existing recovery phrase and gives this
    /// install a fresh device key. The old device is retired separately.
    fn from_root(entropy: &[u8], device_id: &str, device_name: &str) -> Result<Self, String> {
        let root = root_signing_key(entropy)?;
        let (device_key, public_key) = generate_device_key()?;
        Ok(Self {
            user_id: user_id_for(root.verifying_key()),
            root_secret: base64_encode(entropy),
            device_id: device_id.to_string(),
            device_name: device_name.to_string(),
            public_key,
            secret_key: base64_encode(&device_key.to_bytes()),
        })
    }
}

/// Writes the identity fields and its device. The caller commits the Profile.
pub(super) fn write_identity(
    profile: &LoroMap,
    identity: &LocalIdentity,
    recovery_confirmed: bool,
) -> Result<(), String> {
    profile
        .insert("user_id", identity.user_id.as_str())
        .map_err(|error| error.to_string())?;
    profile
        .insert("root_secret", identity.root_secret.as_str())
        .map_err(|error| error.to_string())?;
    profile
        .insert("recovery_confirmed", json!(recovery_confirmed))
        .map_err(|error| error.to_string())?;
    profile
        .insert("active_device_id", identity.device_id.as_str())
        .map_err(|error| error.to_string())?;
    // Kept in step with `active_device_id` for older snapshots.
    profile
        .insert("device_id", identity.device_id.as_str())
        .map_err(|error| error.to_string())?;
    let devices = profile
        .ensure_mergeable_map("devices")
        .map_err(|error| error.to_string())?;
    let device = devices
        .ensure_mergeable_map(&identity.device_id)
        .map_err(|error| error.to_string())?;
    device
        .insert("user_id", identity.user_id.as_str())
        .map_err(|error| error.to_string())?;
    device
        .insert("name", identity.device_name.as_str())
        .map_err(|error| error.to_string())?;
    device
        .insert("public_key", identity.public_key.as_str())
        .map_err(|error| error.to_string())?;
    device
        .insert("secret_key", identity.secret_key.as_str())
        .map_err(|error| error.to_string())?;
    device
        .insert("status", DEVICE_ACTIVE)
        .map_err(|error| error.to_string())?;
    device
        .insert("created_at", CREATED_AT)
        .map_err(|error| error.to_string())?;
    device
        .insert("last_command_at", "")
        .map_err(|error| error.to_string())?;
    device
        .insert("replaced_at", "")
        .map_err(|error| error.to_string())?;
    Ok(())
}

fn root_signing_key(entropy: &[u8]) -> Result<SigningKey, String> {
    for counter in 0u32..32 {
        let mut hasher = Sha256::new();
        hasher.update(b"wealth-user-root-v1");
        hasher.update(entropy);
        hasher.update(counter.to_be_bytes());
        if let Ok(key) = SigningKey::from_slice(&hasher.finalize()) {
            return Ok(key);
        }
    }
    Err("the recovery code could not produce a key".into())
}

pub(super) fn generate_device_key() -> Result<(SigningKey, String), String> {
    for _ in 0..32 {
        let mut bytes = [0u8; 32];
        getrandom::fill(&mut bytes).map_err(|error| format!("no secure randomness: {error}"))?;
        if let Ok(key) = SigningKey::from_slice(&bytes) {
            let public = base64_encode(key.verifying_key().to_sec1_bytes().as_ref());
            return Ok((key, public));
        }
    }
    Err("a device key could not be generated".into())
}

pub(crate) fn user_id_for(root: &VerifyingKey) -> String {
    let digest = Sha256::digest(root.to_sec1_bytes());
    format!("user-{}", hex(&digest[..12]))
}

pub(super) fn new_device_id() -> Result<String, String> {
    let mut bytes = [0u8; 8];
    getrandom::fill(&mut bytes).map_err(|error| format!("no secure randomness: {error}"))?;
    Ok(format!("device-{}", hex(&bytes)))
}

pub(super) fn new_user_id() -> Result<String, String> {
    let mut bytes = [0u8; 12];
    getrandom::fill(&mut bytes).map_err(|error| format!("no secure randomness: {error}"))?;
    Ok(format!("user-{}", hex(&bytes)))
}

impl Store {
    /// Gives an old book a local identity, or repairs a Profile whose active
    /// device has no secret key on this install. Idempotent.
    pub(super) fn ensure_identity(&mut self) -> Result<(), String> {
        let value = self.profile.get_deep_value();
        let profile = value
            .as_map()
            .and_then(|root| root.get(PROFILE_ROOT))
            .and_then(LoroValue::as_map);
        let user_id = profile.and_then(|map| string_of(Some(map), "user_id"));
        let root_secret = profile
            .and_then(|map| string_of(Some(map), "root_secret"))
            .and_then(|text| base64_decode(&text))
            .filter(|bytes| bytes.len() == 32);
        let active_device = profile.and_then(|map| {
            string_of(Some(map), "active_device_id").or_else(|| string_of(Some(map), "device_id"))
        });
        let devices = profile
            .and_then(|map| map.get("devices"))
            .and_then(LoroValue::as_map);
        let active_ready = active_device
            .as_deref()
            .and_then(|id| {
                devices
                    .and_then(|map| map.get(id))
                    .and_then(LoroValue::as_map)
            })
            .map(|device| {
                string_of(Some(device), "status").as_deref() == Some(DEVICE_ACTIVE)
                    && string_of(Some(device), "public_key").is_some()
                    && string_of(Some(device), "secret_key").is_some()
            })
            .unwrap_or(false);
        if user_id.is_some() && root_secret.is_some() && active_ready {
            // Profiles made before ACL roles existed have no `user_id` on
            // their devices. Every known device belonged to the local user.
            let missing_user = devices
                .map(|map| {
                    map.iter().any(|(_, value)| {
                        value
                            .as_map()
                            .map(|device| string_of(Some(device), "user_id").is_none())
                            .unwrap_or(false)
                    })
                })
                .unwrap_or(false);
            if !missing_user {
                return Ok(());
            }
            commit_message(&self.profile, "Add device owners");
            {
                let profile = self.profile.get_map(PROFILE_ROOT);
                let devices = profile
                    .ensure_mergeable_map("devices")
                    .map_err(|error| error.to_string())?;
                let ids: Vec<String> = devices.keys().map(|id| id.to_string()).collect();
                for id in ids {
                    if let Some(device) = devices.get(&id).and_then(ValueExt::map) {
                        device
                            .insert("user_id", user_id.as_deref().unwrap_or_default())
                            .map_err(|error| error.to_string())?;
                    }
                }
            }
            self.profile.commit();
            return Ok(());
        }

        commit_message(&self.profile, "Ensure local identity");
        let profile = self.profile.get_map(PROFILE_ROOT);
        if let (Some(entropy), Some(_)) = (root_secret, user_id) {
            // Keep the user root, but give this install a device key it can
            // sign with. A device without a secret came from another install.
            let device_id = new_device_id()?;
            if let Some(old_device) = active_device.as_deref() {
                replace_device(&profile, old_device)?;
            }
            let identity = LocalIdentity::from_root(&entropy, &device_id, "本机")?;
            write_identity(
                &profile,
                &identity,
                map_bool(&profile, "recovery_confirmed"),
            )?;
        } else {
            let device_id = new_device_id()?;
            let identity = LocalIdentity::generate(&device_id, "本机")?;
            write_identity(&profile, &identity, false)?;
        }
        self.profile.commit();
        Ok(())
    }

    pub(super) fn active_device(&self) -> Result<DeviceSecret, String> {
        let profile = self.profile.get_deep_value();
        let root = profile
            .as_map()
            .and_then(|map| map.get(PROFILE_ROOT))
            .and_then(LoroValue::as_map)
            .ok_or("the profile has no identity")?;
        let active = string_of(Some(root), "active_device_id")
            .or_else(|| string_of(Some(root), "device_id"))
            .ok_or("the profile has no active device")?;
        let devices = root
            .get("devices")
            .and_then(LoroValue::as_map)
            .ok_or("the profile has no devices")?;
        let device = devices
            .get(&active)
            .and_then(LoroValue::as_map)
            .ok_or("the active device is not registered")?;
        Ok(DeviceSecret {
            id: active,
            secret_key: string_of(Some(device), "secret_key"),
        })
    }

    /// Returns a registered device by id, including retired ones so callers can
    /// explain why their signature is no longer accepted.
    pub(super) fn device(&self, id: &str) -> Option<Device> {
        let profile = self.profile.get_deep_value();
        let devices = profile
            .as_map()
            .and_then(|map| map.get(PROFILE_ROOT))
            .and_then(LoroValue::as_map)
            .and_then(|root| root.get("devices"))
            .and_then(LoroValue::as_map)?;
        let map = devices.get(id).and_then(LoroValue::as_map)?;
        Some(read_device(id, map))
    }

    /// Marks the recovery phrase as seen by the user. The phrase itself stays
    /// in the local Profile but is no longer included in snapshots.
    pub(super) fn confirm_recovery(&mut self) -> Result<Snapshot, String> {
        self.ensure_identity()?;
        let profile = self.profile.get_map(PROFILE_ROOT);
        commit_message(&self.profile, "Confirm recovery code");
        profile
            .insert("recovery_confirmed", json!(true))
            .map_err(|error| error.to_string())?;
        self.profile.commit();
        self.snapshot()
    }

    /// Rebuilds the user root from a 24-word phrase, retires every device this
    /// Profile knows, and registers this install as a new active device.
    pub(super) fn recover_identity(&mut self, phrase: &str) -> Result<Snapshot, String> {
        let normalized = phrase
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .to_lowercase();
        let mnemonic = Mnemonic::parse_normalized(&normalized)
            .map_err(|_| "恢复码无效，请检查 24 个单词".to_string())?;
        let entropy = mnemonic.to_entropy();
        if entropy.len() != 32 {
            return Err("恢复码必须是 24 个单词".into());
        }
        self.ensure_identity()?;
        self.ensure_acl()?;
        let device_id = new_device_id()?;
        let identity = LocalIdentity::from_root(&entropy, &device_id, "本机（恢复）")?;
        let user_id = identity.user_id.clone();
        if self.verify_acl()?.owner_user_id != user_id && self.book_has_data() {
            return Err("这个恢复码属于另一个用户，当前账本仍属于原所有者".into());
        }

        let profile = self.profile.get_map(PROFILE_ROOT);
        commit_message(&self.profile, "Recover identity");
        let old_devices: Vec<String> = profile
            .get("devices")
            .and_then(ValueExt::map)
            .map(|devices| devices.keys().map(|key| key.to_string()).collect())
            .unwrap_or_default();
        for old_device in old_devices {
            replace_device(&profile, &old_device)?;
        }
        write_identity(&profile, &identity, true)?;
        self.profile.commit();

        self.adopt_owner(&user_id)?;
        self.sign_rest()?;
        self.snapshot()
    }

    /// Makes the recovered user the owner of the local Book and ACL. On a new
    /// device this is a fresh book; on the same device it keeps the old data.
    fn adopt_owner(&mut self, user_id: &str) -> Result<(), String> {
        let book = self.book.get_map(BOOK_ROOT);
        self.prepare_write()?;
        commit_message(&self.book, "Adopt recovered identity");
        if let Some(meta) = book.get("meta").and_then(ValueExt::map) {
            meta.insert("owner_user_id", user_id)
                .map_err(|error| error.to_string())?;
        }
        self.book.commit();

        let active = self.active_device()?;
        let device = self
            .device(&active.id)
            .ok_or("the active device is not registered")?;
        let secret = active
            .secret_key
            .ok_or("the active device has no secret key")?;
        let root_secret =
            profile_root_secret(&self.profile).ok_or("the profile has no recovery root")?;
        let value = self.acl.get_deep_value();
        let previous_owner = value
            .as_map()
            .and_then(|map| map.get(ACL_ROOT))
            .and_then(LoroValue::as_map)
            .and_then(|root| string_of(Some(root), "owner_user_id"));
        if previous_owner.as_deref() != Some(user_id) {
            // A different recovery phrase on a non-empty book would orphan the
            // old owner's data. Only a fresh install may adopt a new identity.
            if self.book_has_data() {
                return Err("这个恢复码属于另一个用户，当前账本仍属于原所有者".into());
            }
            // The old owner's ACL chain cannot authorize the new owner, so
            // start a fresh owner-only ACL and epoch for the recovered
            // identity. The fresh book has no ciphertext under the old key.
            return self.write_owner_acl(
                user_id,
                &device.id,
                &device.public_key,
                &secret,
                &root_secret,
            );
        }

        let next_rev = int_of(
            value
                .as_map()
                .and_then(|map| map.get(ACL_ROOT))
                .and_then(LoroValue::as_map),
            "rev",
        ) + 1;
        commit_message(&self.acl, "Adopt recovered identity");
        {
            let acl = self.acl.get_map(ACL_ROOT);
            let members = acl
                .ensure_mergeable_map("members")
                .map_err(|error| error.to_string())?;
            let owner = members
                .ensure_mergeable_map(user_id)
                .map_err(|error| error.to_string())?;
            let has_name = owner
                .get("name")
                .and_then(ValueExt::value)
                .and_then(|value| value.as_string().map(|name| !name.is_empty()))
                .unwrap_or(false);
            if !has_name {
                owner
                    .insert("name", "我")
                    .map_err(|error| error.to_string())?;
            }
            owner
                .insert("role", ROLE_OWNER)
                .map_err(|error| error.to_string())?;
            owner
                .insert("status", MEMBER_ACTIVE)
                .map_err(|error| error.to_string())?;
            let devices = owner
                .ensure_mergeable_map("devices")
                .map_err(|error| error.to_string())?;
            let certificate = devices
                .ensure_mergeable_map(&device.id)
                .map_err(|error| error.to_string())?;
            certificate
                .insert("public_key", device.public_key.as_str())
                .map_err(|error| error.to_string())?;
            certificate
                .insert("status", DEVICE_ACTIVE)
                .map_err(|error| error.to_string())?;
            certificate
                .insert("added_at_rev", json!(next_rev))
                .map_err(|error| error.to_string())?;
        }
        self.acl.commit();
        self.advance_acl(&device.id, &secret, CREATED_AT)?;
        Ok(())
    }

    /// Replaces the ACL with a fresh owner-only document and initial epoch.
    /// Used only when a different recovery identity adopts the local book.
    pub(super) fn write_owner_acl(
        &mut self,
        owner_user_id: &str,
        device_id: &str,
        public_key: &str,
        device_secret: &str,
        root_secret: &[u8],
    ) -> Result<(), String> {
        self.acl = LoroDoc::new();
        // The new ACL admits none of the devices that signed until now.
        self.signatures = Signatures::default();
        commit_message(&self.acl, "Create ACL");
        {
            let acl = self.acl.get_map(ACL_ROOT);
            acl.insert("schema_version", json!(2))
                .map_err(|error| error.to_string())?;
            acl.insert("book_id", self.book_id.as_str())
                .map_err(|error| error.to_string())?;
            acl.insert("rev", json!(0))
                .map_err(|error| error.to_string())?;
            acl.insert("prev_rev", json!(0))
                .map_err(|error| error.to_string())?;
            acl.insert("prev_hash", "")
                .map_err(|error| error.to_string())?;
            acl.insert("state_hash", "")
                .map_err(|error| error.to_string())?;
            acl.insert("signature", "")
                .map_err(|error| error.to_string())?;
            acl.insert("signer_device_id", "")
                .map_err(|error| error.to_string())?;
            acl.insert("owner_user_id", owner_user_id)
                .map_err(|error| error.to_string())?;
            acl.insert("updated_at", CREATED_AT)
                .map_err(|error| error.to_string())?;
            let members = acl
                .ensure_mergeable_map("members")
                .map_err(|error| error.to_string())?;
            let owner = members
                .ensure_mergeable_map(owner_user_id)
                .map_err(|error| error.to_string())?;
            owner
                .insert("name", "我")
                .map_err(|error| error.to_string())?;
            owner
                .insert("role", ROLE_OWNER)
                .map_err(|error| error.to_string())?;
            owner
                .insert("status", MEMBER_ACTIVE)
                .map_err(|error| error.to_string())?;
            owner
                .insert("added_at_rev", json!(1))
                .map_err(|error| error.to_string())?;
            let devices = owner
                .ensure_mergeable_map("devices")
                .map_err(|error| error.to_string())?;
            let certificate = devices
                .ensure_mergeable_map(device_id)
                .map_err(|error| error.to_string())?;
            certificate
                .insert("public_key", public_key)
                .map_err(|error| error.to_string())?;
            certificate
                .insert("status", DEVICE_ACTIVE)
                .map_err(|error| error.to_string())?;
            certificate
                .insert("added_at_rev", json!(1))
                .map_err(|error| error.to_string())?;
            let epochs = acl
                .ensure_mergeable_map("epochs")
                .map_err(|error| error.to_string())?;
            let (key, key_id) = crypto::new_epoch_key()?;
            let wrapped = crypto::wrap_epoch_key(&key, root_secret, &self.book_id, 1, &key_id)?;
            let epoch = epochs
                .ensure_mergeable_map("1")
                .map_err(|error| error.to_string())?;
            epoch
                .insert("key_id", key_id.as_str())
                .map_err(|error| error.to_string())?;
            epoch
                .insert("key_commitment", crypto::key_commitment(&key))
                .map_err(|error| error.to_string())?;
            epoch
                .insert("wrapped_key", wrapped.as_str())
                .map_err(|error| error.to_string())?;
            epoch
                .insert("created_at_rev", json!(1))
                .map_err(|error| error.to_string())?;
            epoch
                .insert("retired_at_rev", json!(0))
                .map_err(|error| error.to_string())?;
            for container in ["invites", "revisions"] {
                acl.ensure_mergeable_map(container)
                    .map_err(|error| error.to_string())?;
            }
        }
        self.advance_acl(device_id, device_secret, CREATED_AT)?;
        Ok(())
    }
}

pub(super) fn read_identity(profile: &LoroDoc) -> Identity {
    let value = profile.get_deep_value();
    let root = value
        .as_map()
        .and_then(|map| map.get(PROFILE_ROOT))
        .and_then(LoroValue::as_map);
    let user_id = string_of(root, "user_id").unwrap_or_else(|| OWNER_ID.into());
    let device_id = string_of(root, "active_device_id")
        .or_else(|| string_of(root, "device_id"))
        .unwrap_or_else(|| DEVICE_ID.into());
    let recovery_confirmed = bool_of(root, "recovery_confirmed");
    let recovery_phrase = if recovery_confirmed {
        String::new()
    } else {
        string_of(root, "root_secret")
            .and_then(|text| base64_decode(&text))
            .and_then(|entropy| Mnemonic::from_entropy(&entropy).ok())
            .map(|mnemonic| mnemonic.to_string())
            .unwrap_or_default()
    };
    let mut devices: Vec<Device> = root
        .and_then(|map| map.get("devices"))
        .and_then(LoroValue::as_map)
        .map(|map| {
            map.iter()
                .filter_map(|(id, value)| value.as_map().map(|device| read_device(id, device)))
                .collect()
        })
        .unwrap_or_default();
    devices.sort_by(|left, right| {
        (left.status != DEVICE_ACTIVE)
            .cmp(&(right.status != DEVICE_ACTIVE))
            .then_with(|| left.created_at.cmp(&right.created_at))
            .then_with(|| left.id.cmp(&right.id))
    });
    let device_name = devices
        .iter()
        .find(|device| device.id == device_id)
        .map(|device| device.name.clone())
        .unwrap_or_default();
    Identity {
        user_id,
        device_id,
        device_name,
        recovery_phrase,
        recovery_confirmed,
        devices,
    }
}

fn read_device(id: &str, map: &LoroMapValue) -> Device {
    Device {
        id: id.to_string(),
        user_id: string_of(Some(map), "user_id").unwrap_or_default(),
        name: string_of(Some(map), "name").unwrap_or_default(),
        status: string_of(Some(map), "status").unwrap_or_else(|| DEVICE_REPLACED.into()),
        public_key: string_of(Some(map), "public_key").unwrap_or_default(),
        local: string_of(Some(map), "secret_key").is_some(),
        created_at: string_of(Some(map), "created_at").unwrap_or_default(),
        last_command_at: string_of(Some(map), "last_command_at").unwrap_or_default(),
        replaced_at: string_of(Some(map), "replaced_at").unwrap_or_default(),
    }
}
