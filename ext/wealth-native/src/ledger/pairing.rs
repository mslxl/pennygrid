//! Taking in other devices and members, and the relay they meet through.

use super::*;

/// One device as another device sees it: its certificate and public key, never
/// its secret.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct PeerDevice {
    pub id: String,
    #[serde(default)]
    pub user_id: String,
    #[serde(default)]
    pub name: String,
    pub public_key: String,
    #[serde(default)]
    pub status: String,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub last_command_at: String,
    #[serde(default)]
    pub replaced_at: String,
}

impl From<Device> for PeerDevice {
    fn from(device: Device) -> Self {
        Self {
            id: device.id,
            user_id: device.user_id,
            name: device.name,
            public_key: device.public_key,
            status: device.status,
            created_at: device.created_at,
            last_command_at: device.last_command_at,
            replaced_at: device.replaced_at,
        }
    }
}

/// The signed ACL and the device certificates needed to verify it. Exchanged
/// whole: the revision chain is small, and a conflict must be visible instead
/// of a silent CRDT merge.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct AclExchange {
    pub rev: i64,
    pub state_hash: String,
    pub snapshot: String,
    pub devices: Vec<PeerDevice>,
    /// Nonzero after the owner signed this book's deletion tombstone.
    #[serde(default)]
    pub deleted_at_rev: i64,
}

/// What a newly paired device needs: the user root (inside the encrypted
/// session), the signed ACL, the Book ciphertext and every public device key.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct Bootstrap {
    #[serde(default)]
    pub root_secret: String,
    pub user_id: String,
    pub recovery_confirmed: bool,
    pub acl: String,
    pub book: crypto::EncryptedBook,
    /// Who wrote the Book's history: `history::Signatures`, base64.
    pub signatures: String,
    pub devices: Vec<PeerDevice>,
    /// The current epoch key, sent inside the encrypted pairing session so a
    /// member (who does not hold the owner root) can open the Book.
    #[serde(default)]
    pub book_key: String,
    /// The joining device's role in the shared book.
    #[serde(default)]
    pub role: String,
    /// The relay the inviting device uses.
    #[serde(default)]
    pub relay_provider: String,
    #[serde(default)]
    pub relay_url: String,
    /// The user's other device has the relay on; so does this one then.
    #[serde(default)]
    pub relay_enabled: bool,
}

impl Store {
    /// Every device certificate this profile knows, without any secret. This
    /// is what a peer needs to verify commands and ACL revisions.
    pub(super) fn peer_devices(&self) -> Vec<PeerDevice> {
        read_identity(&self.profile)
            .devices
            .into_iter()
            .map(PeerDevice::from)
            .collect()
    }

    /// Adds public device certificates a peer sent. A known device keeps its
    /// local secret; a different key for the same id is a conflict.
    pub(super) fn register_public_devices(&mut self, devices: &[PeerDevice]) -> Result<bool, String> {
        let mut missing = Vec::new();
        for device in devices {
            let public =
                base64_decode(&device.public_key).ok_or("a device public key is not base64")?;
            VerifyingKey::from_sec1_bytes(&public)
                .map_err(|_| "a device public key is malformed")?;
            match self.device(&device.id) {
                Some(existing) if existing.public_key != device.public_key => {
                    return Err("two devices use the same id with different keys".into());
                }
                Some(_) => {}
                None => missing.push(device.clone()),
            }
        }
        if missing.is_empty() {
            return Ok(false);
        }
        commit_message(&self.profile, "Register peer devices");
        {
            let profile = self.profile.get_map(PROFILE_ROOT);
            let devices = profile
                .ensure_mergeable_map("devices")
                .map_err(|error| error.to_string())?;
            for device in missing {
                let map = devices
                    .ensure_mergeable_map(&device.id)
                    .map_err(|error| error.to_string())?;
                for (key, value) in [
                    ("user_id", device.user_id.as_str()),
                    ("name", device.name.as_str()),
                    ("public_key", device.public_key.as_str()),
                    (
                        "status",
                        if device.status.is_empty() {
                            DEVICE_ACTIVE
                        } else {
                            device.status.as_str()
                        },
                    ),
                    ("created_at", device.created_at.as_str()),
                    ("last_command_at", device.last_command_at.as_str()),
                    ("replaced_at", device.replaced_at.as_str()),
                ] {
                    map.insert(key, value).map_err(|error| error.to_string())?;
                }
            }
        }
        self.profile.commit();
        Ok(true)
    }

    /// Adds a paired device to the owner's ACL. The device is this install's
    /// new sibling: it receives the user root over the encrypted pairing
    /// session, so it belongs to the owner user, not a new member.
    pub(crate) fn pair_device(&mut self, device: &PeerDevice) -> Result<Snapshot, String> {
        self.ensure_identity()?;
        self.ensure_acl()?;
        let (view, signer, secret) = self.require_owner()?;
        if device.id.trim().is_empty() {
            return Err("a paired device needs an id".into());
        }
        let public =
            base64_decode(&device.public_key).ok_or("the paired device key is not base64")?;
        VerifyingKey::from_sec1_bytes(&public).map_err(|_| "the paired device key is malformed")?;

        let mut peer = device.clone();
        peer.user_id = view.owner_user_id.clone();
        peer.status = DEVICE_ACTIVE.into();
        if peer.name.trim().is_empty() {
            peer.name = "另一台设备".into();
        }
        if peer.created_at.is_empty() {
            peer.created_at = CREATED_AT.into();
        }
        self.register_public_devices(&[peer.clone()])?;

        let already = view
            .members
            .get(&view.owner_user_id)
            .and_then(|owner| owner.devices.get(&peer.id))
            .is_some_and(|certificate| certificate.status == DEVICE_ACTIVE);
        if already {
            return self.snapshot();
        }
        let next_rev = view.rev + 1;
        commit_message(&self.acl, "Pair device");
        {
            let acl = self.acl.get_map(ACL_ROOT);
            let members = acl
                .ensure_mergeable_map("members")
                .map_err(|error| error.to_string())?;
            let owner = members
                .ensure_mergeable_map(&view.owner_user_id)
                .map_err(|error| error.to_string())?;
            let certificates = owner
                .ensure_mergeable_map("devices")
                .map_err(|error| error.to_string())?;
            let certificate = certificates
                .ensure_mergeable_map(&peer.id)
                .map_err(|error| error.to_string())?;
            certificate
                .insert("public_key", peer.public_key.as_str())
                .map_err(|error| error.to_string())?;
            certificate
                .insert("status", DEVICE_ACTIVE)
                .map_err(|error| error.to_string())?;
            certificate
                .insert("added_at_rev", json!(next_rev))
                .map_err(|error| error.to_string())?;
        }
        self.append_audit(next_rev, "device_added", &peer.id, "owner")?;
        self.advance_acl(&signer, &secret, CREATED_AT)?;
        self.snapshot()
    }

    /// Admits a new member user (or a new device of an existing member) with
    /// the role the Owner chose on the invitation.
    pub(crate) fn pair_member(
        &mut self,
        device: &PeerDevice,
        role: &str,
    ) -> Result<Snapshot, String> {
        self.ensure_identity()?;
        self.ensure_acl()?;
        let (view, signer, secret) = self.require_owner()?;
        if role != ROLE_EDITOR && role != ROLE_VIEWER {
            return Err("a member role must be editor or viewer".into());
        }
        if device.user_id.trim().is_empty() {
            return Err("a member device needs a user id".into());
        }
        if device.user_id == view.owner_user_id {
            return Err("the owner joins a book with a device invite".into());
        }
        let public =
            base64_decode(&device.public_key).ok_or("the member device key is not base64")?;
        VerifyingKey::from_sec1_bytes(&public).map_err(|_| "the member device key is malformed")?;
        let mut peer = device.clone();
        peer.status = DEVICE_ACTIVE.into();
        if peer.name.trim().is_empty() {
            peer.name = "成员设备".into();
        }
        if peer.created_at.is_empty() {
            peer.created_at = CREATED_AT.into();
        }
        self.register_public_devices(&[peer.clone()])?;

        let is_new = view.members.get(&peer.user_id).is_none();
        let next_rev = view.rev + 1;
        commit_message(&self.acl, "Add member");
        {
            let acl = self.acl.get_map(ACL_ROOT);
            let members = acl
                .ensure_mergeable_map("members")
                .map_err(|error| error.to_string())?;
            let member = members
                .ensure_mergeable_map(&peer.user_id)
                .map_err(|error| error.to_string())?;
            let is_new = member.get("role").is_none();
            if is_new {
                member
                    .insert("name", peer.name.as_str())
                    .map_err(|error| error.to_string())?;
                member
                    .insert("added_at_rev", json!(next_rev))
                    .map_err(|error| error.to_string())?;
            }
            member
                .insert("role", role)
                .map_err(|error| error.to_string())?;
            member
                .insert("status", MEMBER_ACTIVE)
                .map_err(|error| error.to_string())?;
            let certificates = member
                .ensure_mergeable_map("devices")
                .map_err(|error| error.to_string())?;
            let certificate = certificates
                .ensure_mergeable_map(&peer.id)
                .map_err(|error| error.to_string())?;
            certificate
                .insert("public_key", peer.public_key.as_str())
                .map_err(|error| error.to_string())?;
            certificate
                .insert("status", DEVICE_ACTIVE)
                .map_err(|error| error.to_string())?;
            certificate
                .insert("added_at_rev", json!(next_rev))
                .map_err(|error| error.to_string())?;
        }
        let (action, detail) = if is_new {
            ("member_added", role)
        } else {
            ("member_role_changed", role)
        };
        self.append_audit(next_rev, action, &peer.user_id, detail)?;
        self.advance_acl(&signer, &secret, CREATED_AT)?;
        self.snapshot()
    }

    /// A member's active device adds another device under the same UserID.
    /// The ACL revision is signed by that member, and `verify_acl` only lets
    /// it add devices to the signer's own member entry.
    pub(crate) fn pair_member_device(&mut self, device: &PeerDevice) -> Result<Snapshot, String> {
        self.ensure_identity()?;
        self.ensure_acl()?;
        let identity = read_identity(&self.profile);
        let active = self.active_device()?;
        let secret = active
            .secret_key
            .clone()
            .ok_or("this install has no active device key")?;
        let view = self.verify_acl()?;
        let role = view
            .role_for_device(&identity.user_id, &active.id)
            .ok_or("this device has no active role")?;
        if role == ROLE_OWNER {
            return self.pair_device(device);
        }
        if !self.latest_acl_state_is_defined()? {
            return Err("同步一次账本后才能添加设备".into());
        }
        let public =
            base64_decode(&device.public_key).ok_or("the member device key is not base64")?;
        VerifyingKey::from_sec1_bytes(&public).map_err(|_| "the member device key is malformed")?;
        let mut peer = device.clone();
        peer.user_id = identity.user_id.clone();
        peer.status = DEVICE_ACTIVE.into();
        if peer.name.trim().is_empty() {
            peer.name = "成员设备".into();
        }
        if peer.created_at.is_empty() {
            peer.created_at = CREATED_AT.into();
        }
        self.register_public_devices(&[peer.clone()])?;

        let next_rev = view.rev + 1;
        commit_message(&self.acl, "Add member device");
        {
            let acl = self.acl.get_map(ACL_ROOT);
            let members = acl
                .ensure_mergeable_map("members")
                .map_err(|error| error.to_string())?;
            let member = members
                .ensure_mergeable_map(&identity.user_id)
                .map_err(|error| error.to_string())?;
            let certificates = member
                .ensure_mergeable_map("devices")
                .map_err(|error| error.to_string())?;
            let certificate = certificates
                .ensure_mergeable_map(&peer.id)
                .map_err(|error| error.to_string())?;
            certificate
                .insert("public_key", peer.public_key.as_str())
                .map_err(|error| error.to_string())?;
            certificate
                .insert("status", DEVICE_ACTIVE)
                .map_err(|error| error.to_string())?;
            certificate
                .insert("added_at_rev", json!(next_rev))
                .map_err(|error| error.to_string())?;
        }
        self.append_audit(next_rev, "device_added", &peer.id, role)?;
        self.advance_acl(&active.id, &secret, CREATED_AT)?;
        self.snapshot()
    }

    /// The Book's signed history as the encrypted envelope a joining device
    /// starts from.
    fn encrypted_book(&self) -> Result<crypto::EncryptedBook, String> {
        let (epoch, key_id, key) = self.current_epoch_key()?;
        let book = self.book_update(&VersionVector::new())?.update;
        crypto::encrypt_book(&book, &key, &self.book_id, epoch, &key_id)
    }

    /// Which relay to use, and whether to. It stays in the Profile, which is not
    /// shared.
    fn relay_value(&self) -> Option<Value> {
        serde_json::to_value(self.profile.get_deep_value())
            .ok()?
            .get(PROFILE_ROOT)?
            .get("relay")
            .cloned()
    }

    fn relay_string(&self, key: &str) -> String {
        self.relay_value()
            .and_then(|value| value.get(key).and_then(Value::as_str).map(str::to_string))
            .unwrap_or_default()
    }

    fn relay_bool(&self, key: &str) -> bool {
        self.relay_value()
            .and_then(|value| value.get(key).and_then(Value::as_bool))
            .unwrap_or(false)
    }

    pub(super) fn relay_configure(
        &mut self,
        provider: &str,
        url: &str,
        enabled: bool,
    ) -> Result<Snapshot, String> {
        if !matches!(provider, "official" | "self-hosted" | "custom") {
            return Err("relay 提供方只能是 official、self-hosted 或 custom".into());
        }
        let url = match url.trim() {
            "" if provider == "official" => DEFAULT_RELAY_URL,
            "" if enabled => return Err("请填写自托管 relay 的地址".into()),
            url => url,
        };
        commit_message(&self.profile, "Configure relay");
        self.profile
            .get_map(PROFILE_ROOT)
            .ensure_mergeable_map("relay")
            .and_then(|relay| {
                relay.insert("enabled", enabled)?;
                relay.insert("provider", provider)?;
                relay.insert("url", url)
            })
            .map_err(|error| error.to_string())?;
        self.profile.commit();
        self.snapshot()
    }

    pub(super) fn relay_status(&self) -> RelayStatus {
        let or = |value: String, default: &str| {
            if value.is_empty() { default.to_string() } else { value }
        };
        RelayStatus {
            enabled: self.relay_bool("enabled"),
            provider: or(self.relay_string("provider"), "official"),
            url: or(self.relay_string("url"), DEFAULT_RELAY_URL),
        }
    }

    /// Takes over the relay the inviting device uses, so both look at the same
    /// one.
    fn adopt_relay_bootstrap(profile: &LoroDoc, data: &Bootstrap) -> Result<(), String> {
        if data.relay_url.is_empty() {
            return Ok(());
        }
        commit_message(profile, "Adopt relay pairing");
        profile
            .get_map(PROFILE_ROOT)
            .ensure_mergeable_map("relay")
            .and_then(|relay| {
                if relay.get("url").is_none() {
                    relay.insert("url", data.relay_url.as_str())?;
                    relay.insert("provider", data.relay_provider.as_str())?;
                }
                // Only between devices of one user; a member decides for itself.
                if data.relay_enabled && !data.root_secret.is_empty() {
                    relay.insert("enabled", true)?;
                }
                Ok(())
            })
            .map_err(|error| error.to_string())?;
        profile.commit();
        Ok(())
    }

    /// What the listening device sends once a sibling pairs.
    pub(crate) fn bootstrap_data(&mut self) -> Result<Bootstrap, String> {
        let identity = read_identity(&self.profile);
        let root_secret =
            profile_root_secret(&self.profile).ok_or("the profile has no recovery root")?;
        let acl = self.acl_exchange()?;
        let (_, _, book_key) = self.current_epoch_key()?;
        let view = self.verify_acl()?;
        let role = view
            .role_for_device(&identity.user_id, &identity.device_id)
            .unwrap_or(ROLE_OWNER)
            .to_string();
        Ok(Bootstrap {
            root_secret: base64_encode(&root_secret),
            user_id: identity.user_id,
            recovery_confirmed: identity.recovery_confirmed,
            acl: acl.snapshot,
            book: self.encrypted_book()?,
            signatures: base64_encode(&self.signatures.encode()?),
            devices: acl.devices,
            book_key: base64_encode(&book_key),
            role,
            relay_provider: self.relay_string("provider"),
            relay_url: self.relay_string("url"),
            relay_enabled: self.relay_bool("enabled"),
        })
    }

    /// What an invited member receives: the signed ACL, the ciphertext and
    /// the current book key, but never the owner's profile root. The member
    /// keeps its own UserID and device key.
    pub(crate) fn member_bootstrap_data(
        &mut self,
        role: &str,
    ) -> Result<Bootstrap, String> {
        let owner_user_id = self.verify_acl()?.owner_user_id;
        let acl = self.acl_exchange()?;
        let (_, _, book_key) = self.current_epoch_key()?;
        Ok(Bootstrap {
            root_secret: String::new(),
            user_id: owner_user_id,
            recovery_confirmed: false,
            acl: acl.snapshot,
            book: self.encrypted_book()?,
            signatures: base64_encode(&self.signatures.encode()?),
            devices: acl.devices,
            book_key: base64_encode(&book_key),
            role: role.into(),
            relay_provider: self.relay_string("provider"),
            relay_url: self.relay_string("url"),
            relay_enabled: self.relay_bool("enabled"),
        })
    }

    /// What a member's next device receives: the member's own root and book
    /// key, plus the signed ACL in which that device has just been added.
    pub(crate) fn member_device_bootstrap_data(&mut self) -> Result<Bootstrap, String> {
        let identity = read_identity(&self.profile);
        let active = self.active_device()?;
        let view = self.verify_acl()?;
        let role = view
            .role_for_device(&identity.user_id, &active.id)
            .ok_or("this device has no active role")?
            .to_string();
        let mut data = self.bootstrap_data()?;
        data.role = role;
        Ok(data)
    }

    /// The signatures under the Book a bootstrap carries. Its command records
    /// are not opened one by one: the device that sent it checked them.
    fn check_bootstrap(&self, book: &LoroDoc, data: &Bootstrap) -> Result<Signatures, String> {
        let signatures = base64_decode(&data.signatures)
            .ok_or("the bootstrap signatures are not base64")?;
        self.check_history(
            book,
            &VersionVector::new(),
            &Signatures::decode(&signatures)?,
            |_| Ok(()),
        )
    }

    pub(super) fn epoch_entry(&self, key_id: &str) -> Option<(i64, String)> {
        let value = self.acl.get_deep_value();
        let root = value.as_map()?.get(ACL_ROOT)?.as_map()?;
        let epochs = root.get("epochs")?.as_map()?;
        epochs.iter().find_map(|(key, value)| {
            let entry = value.as_map()?;
            if string_of(Some(entry), "key_id").as_deref() != Some(key_id) {
                return None;
            }
            Some((key.parse().ok()?, string_of(Some(entry), "key_commitment")?))
        })
    }

    /// Replaces this fresh install with the sibling's ledger after pairing.
    /// The local device key stays local; only the public certificates and the
    /// wrapped epoch key arrive from the peer.
    pub(crate) fn install_bootstrap(&mut self, data: &Bootstrap) -> Result<Snapshot, String> {
        let root_secret =
            base64_decode(&data.root_secret).ok_or("the bootstrap root is not base64")?;
        if root_secret.len() != 32 {
            return Err("the bootstrap root is malformed".into());
        }
        let active = self.active_device()?;
        let local_secret = active
            .secret_key
            .clone()
            .ok_or("this install has no active device key")?;
        let local_public = self
            .device(&active.id)
            .map(|device| device.public_key)
            .ok_or("this install's device is not registered")?;
        let advertised = data
            .devices
            .iter()
            .find(|device| device.id == active.id)
            .ok_or("the bootstrap does not include this device")?;
        if advertised.public_key != local_public {
            return Err("the bootstrap names a different key for this device".into());
        }

        let profile = LoroDoc::new();
        commit_message(&profile, "Join book");
        {
            let map = profile.get_map(PROFILE_ROOT);
            map.insert("schema_version", json!(1))
                .map_err(|error| error.to_string())?;
            map.insert("profile_id", PROFILE_ID)
                .map_err(|error| error.to_string())?;
            map.insert("active_book_id", self.book_id.as_str())
                .map_err(|error| error.to_string())?;
            map.insert("user_id", data.user_id.as_str())
                .map_err(|error| error.to_string())?;
            map.insert("root_secret", data.root_secret.as_str())
                .map_err(|error| error.to_string())?;
            map.insert("recovery_confirmed", json!(data.recovery_confirmed))
                .map_err(|error| error.to_string())?;
            map.insert("active_device_id", active.id.as_str())
                .map_err(|error| error.to_string())?;
            map.insert("device_id", active.id.as_str())
                .map_err(|error| error.to_string())?;
            let books = map
                .ensure_mergeable_map("books")
                .map_err(|error| error.to_string())?;
            let summary = books
                .ensure_mergeable_map(data.book.book_id.as_str())
                .map_err(|error| error.to_string())?;
            summary
                .insert("name", "我的账本")
                .map_err(|error| error.to_string())?;
            summary
                .insert("base_currency", BASE_CURRENCY)
                .map_err(|error| error.to_string())?;
            summary
                .insert("role", data.role.as_str())
                .map_err(|error| error.to_string())?;
            summary
                .insert("joined_at", CREATED_AT)
                .map_err(|error| error.to_string())?;
            summary
                .insert("last_opened_at", CREATED_AT)
                .map_err(|error| error.to_string())?;
            summary
                .insert("archived", json!(false))
                .map_err(|error| error.to_string())?;

            let devices = map
                .ensure_mergeable_map("devices")
                .map_err(|error| error.to_string())?;
            for device in &data.devices {
                let entry = devices
                    .ensure_mergeable_map(&device.id)
                    .map_err(|error| error.to_string())?;
                entry
                    .insert(
                        "user_id",
                        if device.id == active.id {
                            data.user_id.as_str()
                        } else {
                            device.user_id.as_str()
                        },
                    )
                    .map_err(|error| error.to_string())?;
                entry
                    .insert("name", device.name.as_str())
                    .map_err(|error| error.to_string())?;
                entry
                    .insert("public_key", device.public_key.as_str())
                    .map_err(|error| error.to_string())?;
                entry
                    .insert(
                        "status",
                        if device.status.is_empty() {
                            DEVICE_ACTIVE
                        } else {
                            device.status.as_str()
                        },
                    )
                    .map_err(|error| error.to_string())?;
                entry
                    .insert("created_at", device.created_at.as_str())
                    .map_err(|error| error.to_string())?;
                entry
                    .insert("last_command_at", device.last_command_at.as_str())
                    .map_err(|error| error.to_string())?;
                entry
                    .insert("replaced_at", device.replaced_at.as_str())
                    .map_err(|error| error.to_string())?;
                if device.id == active.id {
                    entry
                        .insert("secret_key", local_secret.as_str())
                        .map_err(|error| error.to_string())?;
                }
            }
        }
        profile.commit();

        let acl = LoroDoc::new();
        acl.import(&base64_decode(&data.acl).ok_or("the bootstrap ACL is not base64")?)
            .map_err(|error| error.to_string())?;

        let mut probe = Store {
            profile,
            book: LoroDoc::new(),
            acl,
            signatures: Signatures::default(),
            book_id: data.book.book_id.clone(),
            quotes: BTreeMap::new(),
            pair_quotes: BTreeMap::new(),
        };
        let view = probe.verify_acl()?;
        let role = view
            .role_for_device(&data.user_id, &active.id)
            .ok_or("the paired device has no active role in the ACL")?;
        if (role == ROLE_OWNER) != (view.owner_user_id == data.user_id) {
            return Err("the bootstrap user does not match this device's ACL role".into());
        }
        let key = if data.book_key.is_empty() {
            probe.epoch_key(&data.book.key_id)?.1
        } else {
            let key = base64_decode(&data.book_key)
                .filter(|key| key.len() == 32)
                .ok_or("the bootstrap book key is malformed")?;
            let key: [u8; 32] = key.try_into().expect("a 32-byte key");
            if probe
                .epoch_entry(&data.book.key_id)
                .map(|(_, commitment)| commitment)
                .as_deref()
                != Some(crypto::key_commitment(&key).as_str())
            {
                return Err("the bootstrap book key does not match the ACL".into());
            }
            key
        };
        let epoch = probe
            .epoch_entry(&data.book.key_id)
            .map(|(epoch, _)| epoch)
            .ok_or("the bootstrap book key is not in the ACL")?;
        let plaintext = crypto::decrypt_book(
            &data.book,
            &key,
            &data.book.book_id,
            epoch,
            &data.book.key_id,
        )?;
        let book = LoroDoc::new();
        import_all(&book, vec![plaintext])?;
        probe.signatures = probe.check_bootstrap(&book, data)?;

        // The book's real name and currency came with its meta.
        let book_value = book.get_deep_value();
        let meta = book_value
            .as_map()
            .and_then(|root| root.get(BOOK_ROOT))
            .and_then(LoroValue::as_map)
            .and_then(|book| book.get("meta"))
            .and_then(LoroValue::as_map);
        let book_name = string_of(meta, "name").unwrap_or_else(|| "我的账本".into());
        let base_currency =
            string_of(meta, "base_currency").unwrap_or_else(|| BASE_CURRENCY.into());
        {
            commit_message(&probe.profile, "Name joined book");
            let profile = probe.profile.get_map(PROFILE_ROOT);
            let books = profile
                .ensure_mergeable_map("books")
                .map_err(|error| error.to_string())?;
            let summary = books
                .ensure_mergeable_map(data.book.book_id.as_str())
                .map_err(|error| error.to_string())?;
            summary
                .insert("name", book_name.as_str())
                .map_err(|error| error.to_string())?;
            summary
                .insert("base_currency", base_currency.as_str())
                .map_err(|error| error.to_string())?;
            summary
                .insert("role", role)
                .map_err(|error| error.to_string())?;
            probe.profile.commit();
        }

        Self::write_profile_book_key(&probe.profile, epoch, &data.book.key_id, &key)?;
        Self::adopt_relay_bootstrap(&probe.profile, data)?;
        self.profile = probe.profile;
        self.acl = probe.acl;
        self.signatures = probe.signatures;
        self.book = book;
        self.complete_book()?;
        self.snapshot()
    }

    /// Joins a shared book as a member: the local identity and device key
    /// stay, the owner's ACL and Book replace this empty install's documents,
    /// and the book key arrives in the encrypted pairing session.
    pub(crate) fn install_member_bootstrap(
        &mut self,
        data: &Bootstrap,
    ) -> Result<Snapshot, String> {
        if !data.root_secret.is_empty() {
            return Err("a member bootstrap must not contain the owner root".into());
        }
        let active = self.active_device()?;
        let device = self
            .device(&active.id)
            .ok_or("this install's device is not registered")?;
        let advertised = data
            .devices
            .iter()
            .find(|device| device.id == active.id)
            .ok_or("the bootstrap does not include this device")?;
        if advertised.public_key != device.public_key {
            return Err("the bootstrap names a different key for this device".into());
        }

        let profile = LoroDoc::new();
        profile
            .import(
                &self
                    .profile
                    .export(ExportMode::Snapshot)
                    .map_err(|error| error.to_string())?,
            )
            .map_err(|error| error.to_string())?;
        let acl = LoroDoc::new();
        acl.import(&base64_decode(&data.acl).ok_or("the bootstrap ACL is not base64")?)
            .map_err(|error| error.to_string())?;
        let mut probe = Store {
            profile,
            book: LoroDoc::new(),
            acl,
            signatures: Signatures::default(),
            book_id: data.book.book_id.clone(),
            quotes: BTreeMap::new(),
            pair_quotes: BTreeMap::new(),
        };
        probe.register_public_devices(&data.devices)?;
        let view = probe.verify_acl()?;
        let role = view
            .role_for_device(&device.user_id, &active.id)
            .ok_or("this device was not admitted to the shared book")?;
        if role == ROLE_OWNER || view.owner_user_id == device.user_id {
            return Err("this invite is for a member, not the owner".into());
        }

        let key = base64_decode(&data.book_key)
            .filter(|key| key.len() == 32)
            .ok_or("the bootstrap book key is malformed")?;
        let key: [u8; 32] = key.try_into().expect("a 32-byte key");
        let Some((epoch, commitment)) = probe.epoch_entry(&data.book.key_id) else {
            return Err("the bootstrap book key is not in the ACL".into());
        };
        if commitment != crypto::key_commitment(&key) {
            return Err("the bootstrap book key does not match the ACL".into());
        }
        let plaintext = crypto::decrypt_book(
            &data.book,
            &key,
            &data.book.book_id,
            epoch,
            &data.book.key_id,
        )?;
        let book = LoroDoc::new();
        import_all(&book, vec![plaintext])?;
        probe.signatures = probe.check_bootstrap(&book, data)?;
        let book_value = book.get_deep_value();
        let meta = book_value
            .as_map()
            .and_then(|root| root.get(BOOK_ROOT))
            .and_then(LoroValue::as_map)
            .and_then(|book| book.get("meta"))
            .and_then(LoroValue::as_map);
        let book_name = string_of(meta, "name").unwrap_or_else(|| "我的账本".into());
        let base_currency =
            string_of(meta, "base_currency").unwrap_or_else(|| BASE_CURRENCY.into());

        Self::write_profile_book_key(&probe.profile, epoch, &data.book.key_id, &key)?;
        Self::adopt_relay_bootstrap(&probe.profile, data)?;
        {
            commit_message(&probe.profile, "Join shared book");
            let profile = probe.profile.get_map(PROFILE_ROOT);
            let books = profile
                .ensure_mergeable_map("books")
                .map_err(|error| error.to_string())?;
            let summary = books
                .ensure_mergeable_map(data.book.book_id.as_str())
                .map_err(|error| error.to_string())?;
            for (key, value) in [
                ("name", book_name.as_str()),
                ("base_currency", base_currency.as_str()),
                ("role", role),
            ] {
                summary
                    .insert(key, value)
                    .map_err(|error| error.to_string())?;
            }
            summary
                .insert("last_opened_at", CREATED_AT)
                .map_err(|error| error.to_string())?;
            probe.profile.commit();
        }

        self.profile = probe.profile;
        self.acl = probe.acl;
        self.signatures = probe.signatures;
        self.book = book;
        self.complete_book()?;
        self.snapshot()
    }
}
