//! The signed chain of ACL revisions: members, devices, roles and epoch keys.

use super::*;

impl Store {
    /// Adds one audit entry to the ACL state the next revision signs. The
    /// actor is the active device, so callers never name it themselves.
    pub(super) fn append_audit(
        &mut self,
        rev: i64,
        action: &str,
        target: &str,
        detail: &str,
    ) -> Result<(), String> {
        let identity = read_identity(&self.profile);
        let acl = self.acl.get_map(ACL_ROOT);
        let audit = acl
            .ensure_mergeable_map("audit")
            .map_err(|error| error.to_string())?;
        let key = format!("{rev}-{}", audit.len() + 1);
        audit
            .insert(
                &key,
                json!({
                    "rev": rev,
                    "action": action,
                    "actor_user_id": identity.user_id,
                    "actor_device_id": identity.device_id,
                    "target": target,
                    "detail": detail,
                    "at": CREATED_AT,
                }),
            )
            .map_err(|error| error.to_string())?;
        Ok(())
    }

    /// Records an invitation the owner made or dropped. Member-device invites
    /// are the member's own business and do not need an owner revision.
    pub(super) fn record_invite_audit(&mut self, action: &str, detail: &str) -> Result<(), String> {
        self.ensure_acl()?;
        let view = self.verify_acl()?;
        let identity = read_identity(&self.profile);
        let role = view.role_for_device(&identity.user_id, &identity.device_id);
        if role != Some(ROLE_OWNER) {
            return Ok(());
        }
        let (_, signer, secret) = self.require_owner()?;
        self.append_audit(view.rev + 1, action, "", detail)?;
        self.advance_acl(&signer, &secret, CREATED_AT)
    }

    /// Appends a signed revision to the ACL after its members or epochs
    /// changed. `rev` and `prev_hash` form the causal chain.
    pub(super) fn advance_acl(
        &mut self,
        signer_device_id: &str,
        secret_key: &str,
        updated_at: &str,
    ) -> Result<(), String> {
        let value = self.acl.get_deep_value();
        let root = value
            .as_map()
            .and_then(|map| map.get(ACL_ROOT))
            .and_then(LoroValue::as_map)
            .ok_or("the ACL document has no acl")?;
        let book_id = string_of(Some(root), "book_id").unwrap_or_else(|| self.book_id.clone());
        let owner_user_id = string_of(Some(root), "owner_user_id").ok_or("the ACL has no owner")?;
        let members = root
            .get("members")
            .cloned()
            .ok_or("the ACL has no members")?;
        let epochs = root.get("epochs").cloned().ok_or("the ACL has no epochs")?;
        let audit = root.get("audit").cloned().unwrap_or(LoroValue::Null);
        let body = acl_body(&book_id, &owner_user_id, &members, &epochs, &audit)?;
        let state_hash = acl_body_hash(&body);
        let prev_rev = int_of(Some(root), "rev");
        let prev_hash = string_of(Some(root), "state_hash").unwrap_or_default();
        let rev = prev_rev + 1;
        let payload = acl_revision_payload(
            &book_id,
            rev,
            prev_rev,
            &prev_hash,
            &state_hash,
            signer_device_id,
            updated_at,
        );
        let signature = sign_acl(secret_key, &payload)?;
        commit_message(&self.acl, "Update ACL");
        {
            let acl = self.acl.get_map(ACL_ROOT);
            acl.insert("schema_version", json!(3))
                .map_err(|error| error.to_string())?;
            acl.insert("book_id", book_id.as_str())
                .map_err(|error| error.to_string())?;
            acl.insert("rev", json!(rev))
                .map_err(|error| error.to_string())?;
            acl.insert("prev_rev", json!(prev_rev))
                .map_err(|error| error.to_string())?;
            acl.insert("prev_hash", prev_hash.as_str())
                .map_err(|error| error.to_string())?;
            acl.insert("state_hash", state_hash.as_str())
                .map_err(|error| error.to_string())?;
            acl.insert("signature", signature.as_str())
                .map_err(|error| error.to_string())?;
            acl.insert("signer_device_id", signer_device_id)
                .map_err(|error| error.to_string())?;
            acl.insert("owner_user_id", owner_user_id.as_str())
                .map_err(|error| error.to_string())?;
            acl.insert("updated_at", updated_at)
                .map_err(|error| error.to_string())?;
            let revisions = acl
                .ensure_mergeable_map("revisions")
                .map_err(|error| error.to_string())?;
            revisions
                .insert(
                    &rev.to_string(),
                    json!({
                        "rev": rev,
                        "prev_rev": prev_rev,
                        "prev_hash": prev_hash,
                        "state_hash": state_hash,
                        "signer_device_id": signer_device_id,
                        "updated_at": updated_at,
                        "signature": signature,
                        "state": body,
                    }),
                )
                .map_err(|error| error.to_string())?;
        }
        self.acl.commit();
        Ok(())
    }

    /// Checks the whole ACL: every revision signature, the prev-hash chain, the
    /// current state hash and every member device's public key. Owner devices
    /// may sign any revision; a member device may only add its own devices.
    pub(super) fn verify_acl(&self) -> Result<AclView, String> {
        let value = self.acl.get_deep_value();
        let root = value
            .as_map()
            .and_then(|map| map.get(ACL_ROOT))
            .and_then(LoroValue::as_map)
            .ok_or("the ACL document has no acl")?;
        let schema_version = int_of(Some(root), "schema_version");
        if schema_version != 2 && schema_version != 3 {
            return Err("the ACL has no signed revisions".into());
        }
        let book_id = string_of(Some(root), "book_id").ok_or("the ACL has no book")?;
        if book_id != self.book_id {
            return Err("the ACL is for another book".into());
        }
        let owner_user_id = string_of(Some(root), "owner_user_id").ok_or("the ACL has no owner")?;
        let rev = int_of(Some(root), "rev");
        if rev < 1 {
            return Err("the ACL has no revision".into());
        }
        let members_value = root
            .get("members")
            .cloned()
            .ok_or("the ACL has no members")?;
        let epochs_value = root.get("epochs").cloned().ok_or("the ACL has no epochs")?;
        let audit_value = root.get("audit").cloned().unwrap_or(LoroValue::Null);
        let state_hash = acl_state_hash(
            &book_id,
            &owner_user_id,
            &members_value,
            &epochs_value,
            &audit_value,
        )?;
        if string_of(Some(root), "state_hash").as_deref() != Some(state_hash.as_str()) {
            return Err("the ACL state does not match its signed hash".into());
        }

        let revisions = root
            .get("revisions")
            .and_then(LoroValue::as_map)
            .ok_or("the ACL has no revision history")?;
        if revisions.len() != rev as usize {
            return Err("the ACL revision history is incomplete".into());
        }
        let mut previous_hash = String::new();
        let mut previous_body: Option<Value> = None;
        let mut last: Option<Value> = None;
        for number in 1..=rev {
            let record = revisions
                .get(&number.to_string())
                .and_then(LoroValue::as_map)
                .ok_or("the ACL revision history has a gap")?;
            if int_of(Some(record), "rev") != number
                || int_of(Some(record), "prev_rev") != number - 1
            {
                return Err("the ACL revision chain is broken".into());
            }
            let prev_hash = string_of(Some(record), "prev_hash").unwrap_or_default();
            if prev_hash != previous_hash {
                return Err("the ACL revision chain does not match".into());
            }
            let record_state =
                string_of(Some(record), "state_hash").ok_or("an ACL revision has no state hash")?;
            let signer = string_of(Some(record), "signer_device_id")
                .ok_or("an ACL revision has no signer")?;
            let updated_at = string_of(Some(record), "updated_at").unwrap_or_default();
            let payload = acl_revision_payload(
                &book_id,
                number,
                number - 1,
                &prev_hash,
                &record_state,
                &signer,
                &updated_at,
            );
            let signature =
                string_of(Some(record), "signature").ok_or("an ACL revision is unsigned")?;
            let signer_device = self
                .device(&signer)
                .ok_or("the ACL signer is not registered")?;
            verify_acl_signature(&signer_device.public_key, &payload, &signature)?;

            let body = match string_of(Some(record), "state") {
                Some(text) => {
                    let body = parse_acl_body(&text, &book_id)?;
                    if acl_body_hash(&text) != record_state {
                        return Err("an ACL revision state does not match its hash".into());
                    }
                    Some(body)
                }
                None => None,
            };
            let transfer = body.as_ref().is_some_and(|body| {
                previous_body.as_ref().is_some_and(|previous| {
                    previous.get("owner_user_id").and_then(Value::as_str)
                        == Some(signer_device.user_id.as_str())
                        && body.get("owner_user_id").and_then(Value::as_str)
                            != Some(signer_device.user_id.as_str())
                })
            });
            // A revision is judged by the owner its own signed state names,
            // not by the latest owner: after a transfer, older revisions were
            // signed by the previous owner.
            let revision_owner = body
                .as_ref()
                .and_then(|body| body.get("owner_user_id"))
                .and_then(Value::as_str)
                .unwrap_or(owner_user_id.as_str());
            if signer_device.user_id == revision_owner || transfer {
                // An owner device may change any signed state. The previous
                // owner may sign exactly the revision that hands ownership to
                // an existing editor; later revisions by that device are
                // checked as a member's.
                if transfer {
                    check_owner_transfer_revision(
                        previous_body
                            .as_ref()
                            .ok_or("an ownership transfer has no previous state")?,
                        body.as_ref().ok_or("an ownership transfer has no state")?,
                        &signer_device.user_id,
                        &signer,
                        number,
                    )?;
                }
            } else {
                let body = body
                    .as_ref()
                    .ok_or("a member-signed ACL revision has no state")?;
                let previous = previous_body
                    .as_ref()
                    .ok_or("a member-signed ACL revision has no previous state")?;
                check_member_device_revision(
                    previous,
                    body,
                    &signer_device.user_id,
                    &signer,
                    number,
                )?;
            }
            if let Some(body) = body {
                previous_body = Some(body);
            }
            previous_hash = record_state.clone();
            last = Some(json!({
                "rev": number,
                "prev_rev": number - 1,
                "prev_hash": prev_hash,
                "state_hash": record_state,
                "signer_device_id": signer,
                "updated_at": updated_at,
                "signature": signature,
            }));
        }
        let last = last.ok_or("the ACL has no revisions")?;
        for field in [
            "rev",
            "prev_rev",
            "prev_hash",
            "state_hash",
            "signer_device_id",
            "updated_at",
            "signature",
        ] {
            let root_value = match field {
                "rev" => json!(int_of(Some(root), "rev")),
                "prev_rev" => json!(int_of(Some(root), "prev_rev")),
                _ => json!(string_of(Some(root), field).unwrap_or_default()),
            };
            if root_value != last[field] {
                return Err("the ACL root does not match its latest revision".into());
            }
        }
        if previous_hash != state_hash {
            return Err("the ACL state does not match its latest revision".into());
        }
        if let Some(body) = &previous_body {
            let current_members =
                serde_json::to_value(&members_value).map_err(|error| error.to_string())?;
            let current_epochs =
                serde_json::to_value(&epochs_value).map_err(|error| error.to_string())?;
            let current_audit =
                serde_json::to_value(&audit_value).map_err(|error| error.to_string())?;
            let empty_audit = current_audit
                .as_object()
                .is_none_or(|audit| audit.is_empty());
            if body.get("book_id").and_then(Value::as_str) != Some(book_id.as_str())
                || body.get("owner_user_id").and_then(Value::as_str) != Some(owner_user_id.as_str())
                || body.get("members") != Some(&current_members)
                || body.get("epochs") != Some(&current_epochs)
                || (empty_audit && body.get("audit").is_some())
                || (!empty_audit && body.get("audit") != Some(&current_audit))
            {
                return Err("the ACL root does not match its latest state".into());
            }
        }

        let mut members = BTreeMap::new();
        let members_map = members_value
            .as_map()
            .ok_or("the ACL members are not a map")?;
        for (user_id, value) in members_map.iter() {
            let member = value.as_map().ok_or("an ACL member is malformed")?;
            let mut devices = BTreeMap::new();
            if let Some(device_map) = member.get("devices").and_then(LoroValue::as_map) {
                for (device_id, value) in device_map.iter() {
                    let certificate = value.as_map().ok_or("an ACL device is malformed")?;
                    let public_key = string_of(Some(certificate), "public_key")
                        .ok_or("an ACL device has no public key")?;
                    let registered = self
                        .device(device_id)
                        .ok_or("an ACL device is not in the profile")?;
                    if registered.public_key != public_key {
                        return Err("an ACL device key does not match the profile".into());
                    }
                    devices.insert(
                        device_id.to_string(),
                        AclDeviceState {
                            status: string_of(Some(certificate), "status")
                                .unwrap_or_else(|| DEVICE_REPLACED.into()),
                            added_at_rev: int_of(Some(certificate), "added_at_rev"),
                        },
                    );
                }
            }
            let role = string_of(Some(member), "role").unwrap_or_default();
            if role != ROLE_OWNER && role != ROLE_EDITOR && role != ROLE_VIEWER {
                return Err("the ACL has an unknown member role".into());
            }
            members.insert(
                user_id.to_string(),
                AclMemberState {
                    name: string_of(Some(member), "name").unwrap_or_default(),
                    role,
                    status: string_of(Some(member), "status").unwrap_or_default(),
                    added_at_rev: int_of(Some(member), "added_at_rev"),
                    devices,
                },
            );
        }
        let owner = members
            .get(&owner_user_id)
            .ok_or("the ACL has no owner member")?;
        if owner.role != ROLE_OWNER || owner.status != MEMBER_ACTIVE {
            return Err("the ACL owner is not active".into());
        }

        let epochs_map = epochs_value
            .as_map()
            .ok_or("the ACL epochs are not a map")?;
        let mut active_epoch: Option<(i64, String)> = None;
        for (key, value) in epochs_map.iter() {
            let epoch: i64 = key.parse().map_err(|_| "an ACL epoch is malformed")?;
            let entry = value.as_map().ok_or("an ACL epoch is malformed")?;
            let key_id = string_of(Some(entry), "key_id").ok_or("an ACL epoch has no key id")?;
            let retired = int_of(Some(entry), "retired_at_rev");
            if retired == 0
                && active_epoch
                    .as_ref()
                    .is_none_or(|(current, _)| epoch > *current)
            {
                active_epoch = Some((epoch, key_id));
            }
        }
        let (epoch, key_id) = active_epoch.ok_or("the ACL has no active epoch")?;

        Ok(AclView {
            rev,
            owner_user_id,
            epoch,
            key_id,
            state_hash,
            members,
        })
    }

    /// Upgrades an ACL made before revisions existed. A tampered ACL that
    /// already has a revision chain is rejected, never re-signed.
    pub(super) fn ensure_acl(&mut self) -> Result<(), String> {
        if self.verify_acl().is_ok() {
            return Ok(());
        }
        let value = self.acl.get_deep_value();
        let root = value
            .as_map()
            .and_then(|map| map.get(ACL_ROOT))
            .and_then(LoroValue::as_map);
        let has_revisions = root
            .and_then(|map| map.get("revisions"))
            .and_then(LoroValue::as_map)
            .map(|map| !map.is_empty())
            .unwrap_or(false);
        let claims_signature = root
            .map(|map| {
                int_of(Some(map), "schema_version") >= 2
                    || string_of(Some(map), "signature").is_some_and(|text| !text.is_empty())
            })
            .unwrap_or(false);
        if has_revisions || claims_signature {
            return self.verify_acl().map(|_| ());
        }

        self.ensure_identity()?;
        let identity = read_identity(&self.profile);
        let active = self.active_device()?;
        let secret = active
            .secret_key
            .clone()
            .ok_or("the active device has no secret key")?;
        let device = self
            .device(&active.id)
            .ok_or("the active device is not registered")?;
        let root_secret =
            profile_root_secret(&self.profile).ok_or("the profile has no recovery root")?;
        let owner_user_id = identity.user_id;
        commit_message(&self.acl, "Sign ACL");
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
            acl.insert("owner_user_id", owner_user_id.as_str())
                .map_err(|error| error.to_string())?;
            acl.insert("updated_at", CREATED_AT)
                .map_err(|error| error.to_string())?;
            let members = acl
                .ensure_mergeable_map("members")
                .map_err(|error| error.to_string())?;
            let owner = members
                .ensure_mergeable_map(&owner_user_id)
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
                .ensure_mergeable_map(&device.id)
                .map_err(|error| error.to_string())?;
            certificate
                .insert("public_key", device.public_key.as_str())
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
            if epochs.get("1").is_none() {
                let (key, key_id) = crypto::new_epoch_key()?;
                let wrapped =
                    crypto::wrap_epoch_key(&key, &root_secret, &self.book_id, 1, &key_id)?;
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
            }
            acl.ensure_mergeable_map("revisions")
                .map_err(|error| error.to_string())?;
        }
        self.advance_acl(&active.id, &secret, CREATED_AT)?;
        Ok(())
    }

    /// The current ACL as screens see it, with this device's role resolved.
    pub(super) fn read_acl_summary(&self) -> Result<AclSummary, String> {
        let view = self.verify_acl()?;
        let identity = read_identity(&self.profile);
        let active_user = identity
            .devices
            .iter()
            .find(|device| device.id == identity.device_id)
            .map(|device| device.user_id.as_str());
        let role = active_user
            .and_then(|user_id| view.role_for_device(user_id, &identity.device_id))
            .unwrap_or("none");
        let mut members: Vec<AclMember> = view
            .members
            .iter()
            .map(|(user_id, member)| AclMember {
                user_id: user_id.clone(),
                name: member.name.clone(),
                role: member.role.clone(),
                status: member.status.clone(),
                devices: member
                    .devices
                    .iter()
                    .map(|(device_id, certificate)| {
                        let local = self
                            .device(device_id)
                            .map(|device| device.local)
                            .unwrap_or(false);
                        AclMemberDevice {
                            id: device_id.clone(),
                            name: self
                                .device(device_id)
                                .map(|device| device.name)
                                .unwrap_or_default(),
                            status: certificate.status.clone(),
                            local,
                        }
                    })
                    .collect(),
            })
            .collect();
        members.sort_by(|left, right| {
            role_order(&left.role)
                .cmp(&role_order(&right.role))
                .then_with(|| left.name.cmp(&right.name))
                .then_with(|| left.user_id.cmp(&right.user_id))
        });
        Ok(AclSummary {
            rev: view.rev,
            role: role.to_string(),
            epoch: view.epoch,
            key_id: view.key_id,
            owner_user_id: view.owner_user_id,
            members,
        })
    }

    /// The active epoch key, unwrapped with this profile's recovery root.
    pub(super) fn current_epoch_key(&self) -> Result<(i64, String, [u8; 32]), String> {
        let view = self.verify_acl()?;
        let (epoch, key) = self.epoch_key(&view.key_id)?;
        Ok((epoch, view.key_id, key))
    }

    /// A book key this install received over a pairing session. Members do
    /// not hold the owner root, so their unwrapped copy lives in the Profile.
    pub(super) fn profile_book_key(profile: &LoroDoc, key_id: &str) -> Option<[u8; 32]> {
        let value = profile.get_deep_value();
        let key = value
            .as_map()?
            .get(PROFILE_ROOT)?
            .as_map()?
            .get("book_keys")?
            .as_map()?
            .get(key_id)?
            .as_map()?
            .get("key")?
            .as_string()
            .and_then(|text| base64_decode(text))?;
        (key.len() == 32).then(|| key.try_into().expect("a 32-byte key"))
    }

    pub(super) fn write_profile_book_key(
        profile: &LoroDoc,
        epoch: i64,
        key_id: &str,
        key: &[u8; 32],
    ) -> Result<(), String> {
        commit_message(profile, "Store book key");
        let root = profile.get_map(PROFILE_ROOT);
        let keys = root
            .ensure_mergeable_map("book_keys")
            .map_err(|error| error.to_string())?;
        let entry = keys
            .ensure_mergeable_map(key_id)
            .map_err(|error| error.to_string())?;
        entry
            .insert("epoch", json!(epoch))
            .map_err(|error| error.to_string())?;
        entry
            .insert("key", base64_encode(key))
            .map_err(|error| error.to_string())?;
        profile.commit();
        Ok(())
    }

    /// Looks up an epoch key by id. Retired keys stay readable so old exports
    /// and old ciphertext can still be opened.
    pub(super) fn epoch_key(&self, key_id: &str) -> Result<(i64, [u8; 32]), String> {
        let value = self.acl.get_deep_value();
        let root = value
            .as_map()
            .and_then(|map| map.get(ACL_ROOT))
            .and_then(LoroValue::as_map)
            .ok_or("the ACL document has no acl")?;
        let book_id = string_of(Some(root), "book_id").ok_or("the ACL has no book")?;
        let epochs = root
            .get("epochs")
            .and_then(LoroValue::as_map)
            .ok_or("the ACL has no epochs")?;
        for (key, value) in epochs.iter() {
            let epoch: i64 = match key.parse() {
                Ok(epoch) => epoch,
                Err(_) => continue,
            };
            let entry = match value.as_map() {
                Some(entry) => entry,
                None => continue,
            };
            if string_of(Some(entry), "key_id").as_deref() != Some(key_id) {
                continue;
            }
            let wrapped =
                string_of(Some(entry), "wrapped_key").ok_or("the epoch key is not wrapped")?;
            let commitment = string_of(Some(entry), "key_commitment")
                .ok_or("the epoch key has no commitment")?;
            let key = if let Some(key) = Self::profile_book_key(&self.profile, key_id) {
                key
            } else {
                let root_secret =
                    profile_root_secret(&self.profile).ok_or("the profile has no recovery root")?;
                crypto::unwrap_epoch_key(&wrapped, &root_secret, &book_id, epoch, key_id)?
            };
            if crypto::key_commitment(&key) != commitment {
                return Err("the epoch key does not match its commitment".into());
            }
            return Ok((epoch, key));
        }
        Err("the epoch key is not in the ACL".into())
    }

    /// The owner device and its secret, for ACL and epoch writes.
    pub(super) fn require_owner(&self) -> Result<(AclView, String, String), String> {
        let view = self.verify_acl()?;
        let active = self.active_device()?;
        let device = self
            .device(&active.id)
            .ok_or("the active device is not registered")?;
        let role = view
            .role_for_device(&device.user_id, &device.id)
            .ok_or("the active device has no active role")?;
        if role != ROLE_OWNER {
            return Err("only the owner can manage members and keys".into());
        }
        let secret = active
            .secret_key
            .ok_or("the active device has no secret key")?;
        Ok((view, active.id, secret))
    }

    /// Adds a local preview member and device. Owner only; real invitations
    /// arrive with sync. This is what lets the UI exercise role switching
    /// before there is a second install.
    pub(super) fn add_local_member(&mut self, name: &str, role: &str) -> Result<Snapshot, String> {
        self.ensure_identity()?;
        self.ensure_acl()?;
        let (view, owner_device, secret) = self.require_owner()?;
        let name = name.trim();
        if name.is_empty() {
            return Err("a member needs a name".into());
        }
        if role != ROLE_EDITOR && role != ROLE_VIEWER {
            return Err("a member role must be editor or viewer".into());
        }
        let user_id = new_user_id()?;
        let device_id = new_device_id()?;
        let (key, public_key) = generate_device_key()?;
        let device_secret = base64_encode(&key.to_bytes());

        commit_message(&self.profile, "Add local member");
        {
            let profile = self.profile.get_map(PROFILE_ROOT);
            let devices = profile
                .ensure_mergeable_map("devices")
                .map_err(|error| error.to_string())?;
            let device = devices
                .ensure_mergeable_map(&device_id)
                .map_err(|error| error.to_string())?;
            for (key, value) in [
                ("user_id", user_id.as_str()),
                ("name", name),
                ("public_key", public_key.as_str()),
                ("secret_key", device_secret.as_str()),
                ("status", DEVICE_ACTIVE),
                ("created_at", CREATED_AT),
                ("last_command_at", ""),
                ("replaced_at", ""),
            ] {
                device
                    .insert(key, value)
                    .map_err(|error| error.to_string())?;
            }
        }
        self.profile.commit();

        let next_rev = view.rev + 1;
        {
            let acl = self.acl.get_map(ACL_ROOT);
            let members = acl
                .ensure_mergeable_map("members")
                .map_err(|error| error.to_string())?;
            let member = members
                .ensure_mergeable_map(&user_id)
                .map_err(|error| error.to_string())?;
            member
                .insert("name", name)
                .map_err(|error| error.to_string())?;
            member
                .insert("role", role)
                .map_err(|error| error.to_string())?;
            member
                .insert("status", MEMBER_ACTIVE)
                .map_err(|error| error.to_string())?;
            member
                .insert("added_at_rev", json!(next_rev))
                .map_err(|error| error.to_string())?;
            let certificates = member
                .ensure_mergeable_map("devices")
                .map_err(|error| error.to_string())?;
            let certificate = certificates
                .ensure_mergeable_map(&device_id)
                .map_err(|error| error.to_string())?;
            certificate
                .insert("public_key", public_key.as_str())
                .map_err(|error| error.to_string())?;
            certificate
                .insert("status", DEVICE_ACTIVE)
                .map_err(|error| error.to_string())?;
            certificate
                .insert("added_at_rev", json!(next_rev))
                .map_err(|error| error.to_string())?;
        }
        self.append_audit(next_rev, "member_added", &user_id, role)?;
        self.advance_acl(&owner_device, &secret, CREATED_AT)?;
        self.snapshot()
    }

    /// Changes which of this install's keys signs. The target must be an
    /// active device with an active ACL role.
    pub(super) fn switch_device(&mut self, device_id: &str) -> Result<Snapshot, String> {
        self.ensure_identity()?;
        self.ensure_acl()?;
        let device = self
            .device(device_id)
            .ok_or("the device is not registered")?;
        if device.status != DEVICE_ACTIVE {
            return Err("the device was replaced".into());
        }
        if !device.local {
            return Err("this install does not hold that device key".into());
        }
        let view = self.verify_acl()?;
        if view.role_for_device(&device.user_id, device_id).is_none() {
            return Err("that device has no active role".into());
        }
        commit_message(&self.profile, "Switch signing device");
        {
            let profile = self.profile.get_map(PROFILE_ROOT);
            profile
                .insert("active_device_id", device_id)
                .map_err(|error| error.to_string())?;
            profile
                .insert("device_id", device_id)
                .map_err(|error| error.to_string())?;
        }
        self.profile.commit();
        self.snapshot()
    }

    /// Retires the current epoch and signs a new one. Old ciphertext remains
    /// readable with its retained key; future writes use the new key.
    pub(super) fn rotate_epoch(&mut self) -> Result<Snapshot, String> {
        self.ensure_identity()?;
        self.ensure_acl()?;
        let (view, signer, secret) = self.require_owner()?;
        let next_rev = view.rev + 1;
        let next_epoch = self.stage_epoch_rotation(&view, next_rev)?;
        self.append_audit(
            next_rev,
            "epoch_rotated",
            "",
            &format!("epoch {next_epoch}"),
        )?;
        self.advance_acl(&signer, &secret, CREATED_AT)?;
        self.snapshot()
    }

    /// Writes the next epoch key into the ACL, wrapped under the owner root,
    /// and retires the current one at `next_rev`. Callers append their audit
    /// entry and sign the revision in the same step, so a revocation and its
    /// key rotation cannot be split.
    pub(super) fn stage_epoch_rotation(&mut self, view: &AclView, next_rev: i64) -> Result<i64, String> {
        let root_secret =
            profile_root_secret(&self.profile).ok_or("the profile has no recovery root")?;
        let next_epoch = view.epoch + 1;
        let (key, key_id) = crypto::new_epoch_key()?;
        let wrapped =
            crypto::wrap_epoch_key(&key, &root_secret, &self.book_id, next_epoch, &key_id)?;
        commit_message(&self.acl, "Rotate book key");
        let acl = self.acl.get_map(ACL_ROOT);
        let epochs = acl
            .ensure_mergeable_map("epochs")
            .map_err(|error| error.to_string())?;
        if let Some(old) = epochs.get(&view.epoch.to_string()).and_then(ValueExt::map) {
            old.insert("retired_at_rev", json!(next_rev))
                .map_err(|error| error.to_string())?;
        }
        let epoch = epochs
            .ensure_mergeable_map(&next_epoch.to_string())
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
            .insert("created_at_rev", json!(next_rev))
            .map_err(|error| error.to_string())?;
        epoch
            .insert("retired_at_rev", json!(0))
            .map_err(|error| error.to_string())?;
        Ok(next_epoch)
    }

    /// Revokes a member and every device it registered. The same signed
    /// revision retires the epoch, so the revoked install cannot unwrap the
    /// key future ciphertext uses.
    pub(super) fn revoke_member(&mut self, user_id: &str) -> Result<Snapshot, String> {
        self.ensure_identity()?;
        self.ensure_acl()?;
        let (view, signer, secret) = self.require_owner()?;
        if user_id == view.owner_user_id {
            return Err("the owner cannot be revoked".into());
        }
        let member = view
            .members
            .get(user_id)
            .ok_or("the member is not in this book")?;
        if member.status == MEMBER_REVOKED {
            return Err("the member is already revoked".into());
        }
        let device_ids: Vec<String> = member.devices.keys().cloned().collect();
        let next_rev = view.rev + 1;
        let next_epoch = self.stage_epoch_rotation(&view, next_rev)?;
        commit_message(&self.acl, "Revoke member");
        {
            let acl = self.acl.get_map(ACL_ROOT);
            let members = acl
                .ensure_mergeable_map("members")
                .map_err(|error| error.to_string())?;
            let member_map = members
                .ensure_mergeable_map(user_id)
                .map_err(|error| error.to_string())?;
            member_map
                .insert("status", MEMBER_REVOKED)
                .map_err(|error| error.to_string())?;
            member_map
                .insert("revoked_at_rev", json!(next_rev))
                .map_err(|error| error.to_string())?;
            if let Some(devices) = member_map.get("devices").and_then(ValueExt::map) {
                for device_id in &device_ids {
                    if let Some(certificate) = devices.get(device_id).and_then(ValueExt::map) {
                        certificate
                            .insert("status", DEVICE_REVOKED)
                            .map_err(|error| error.to_string())?;
                        certificate
                            .insert("revoked_at_rev", json!(next_rev))
                            .map_err(|error| error.to_string())?;
                    }
                }
            }
        }
        self.append_audit(next_rev, "member_revoked", user_id, &member.role)?;
        self.append_audit(
            next_rev,
            "epoch_rotated",
            "",
            &format!("epoch {next_epoch}"),
        )?;
        self.advance_acl(&signer, &secret, CREATED_AT)?;
        self.snapshot()
    }

    /// Revokes one device. Any revocation rotates the epoch, because the
    /// revoked install may already hold the current key.
    pub(super) fn revoke_device(&mut self, device_id: &str) -> Result<Snapshot, String> {
        self.ensure_identity()?;
        self.ensure_acl()?;
        let (view, signer, secret) = self.require_owner()?;
        let active = self.active_device()?;
        if device_id == active.id {
            return Err("the device signing this change cannot revoke itself".into());
        }
        let (user_id, member) = view
            .members
            .iter()
            .find(|(_, member)| member.devices.contains_key(device_id))
            .ok_or("the device is not in this book")?;
        let device = member
            .devices
            .get(device_id)
            .ok_or("the device is not in this book")?;
        if device.status == DEVICE_REVOKED {
            return Err("the device is already revoked".into());
        }
        if *user_id == view.owner_user_id {
            // Owner devices share the recovery root, so they could still
            // unwrap a new epoch key. Revoking a member removes that member's
            // devices; retiring an owner device needs a new recovery identity.
            return Err("所有者设备共享恢复根，无法用轮换密钥阻止其解密".into());
        }
        let next_rev = view.rev + 1;
        let next_epoch = self.stage_epoch_rotation(&view, next_rev)?;
        commit_message(&self.acl, "Revoke device");
        {
            let acl = self.acl.get_map(ACL_ROOT);
            let members = acl
                .ensure_mergeable_map("members")
                .map_err(|error| error.to_string())?;
            let member_map = members
                .ensure_mergeable_map(user_id)
                .map_err(|error| error.to_string())?;
            let devices = member_map
                .ensure_mergeable_map("devices")
                .map_err(|error| error.to_string())?;
            let certificate = devices
                .ensure_mergeable_map(device_id)
                .map_err(|error| error.to_string())?;
            certificate
                .insert("status", DEVICE_REVOKED)
                .map_err(|error| error.to_string())?;
            certificate
                .insert("revoked_at_rev", json!(next_rev))
                .map_err(|error| error.to_string())?;
        }
        self.append_audit(next_rev, "device_revoked", device_id, &member.role)?;
        self.append_audit(
            next_rev,
            "epoch_rotated",
            "",
            &format!("epoch {next_epoch}"),
        )?;
        self.advance_acl(&signer, &secret, CREATED_AT)?;
        self.snapshot()
    }

    /// Verifies a member's signed leave request and revokes that member. The
    /// same revision rotates the epoch, so future ciphertext is unreadable to
    /// the device that left; anything it already copied stays with it.
    pub(super) fn accept_leave_request(&mut self, raw: &str) -> Result<Snapshot, String> {
        self.ensure_identity()?;
        self.ensure_acl()?;
        let value: Value =
            serde_json::from_str(raw).map_err(|error| format!("退出请求格式无效：{error}"))?;
        let book_id = value
            .get("book_id")
            .and_then(Value::as_str)
            .ok_or("退出请求缺少账本")?;
        if book_id != self.book_id {
            return Err("退出请求属于另一个账本".into());
        }
        let user_id = value
            .get("user_id")
            .and_then(Value::as_str)
            .ok_or("退出请求缺少成员")?;
        let device_id = value
            .get("device_id")
            .and_then(Value::as_str)
            .ok_or("退出请求缺少设备")?;
        let created_at = value
            .get("created_at")
            .and_then(Value::as_str)
            .ok_or("退出请求缺少时间")?;
        let signature = value
            .get("signature")
            .and_then(Value::as_str)
            .ok_or("退出请求没有签名")?;
        let (view, _, _) = self.require_owner()?;
        let member = view
            .members
            .get(user_id)
            .ok_or("该成员不在这个账本里")?;
        if user_id == view.owner_user_id {
            return Err("所有者不能退出自己的账本".into());
        }
        if member.status != MEMBER_ACTIVE {
            return Err("该成员已经不在账本里".into());
        }
        let certificate = member
            .devices
            .get(device_id)
            .ok_or("退出请求的设备不在这个账本里")?;
        if certificate.status != DEVICE_ACTIVE {
            return Err("退出请求的设备已停用".into());
        }
        let device = self.device(device_id).ok_or("退出请求的设备没有公钥")?;
        crypto::verify_bytes(
            &device.public_key,
            leave_request_bytes(book_id, user_id, device_id, created_at).as_bytes(),
            signature,
        )
        .map_err(|_| "退出请求的签名无效".to_string())?;
        self.revoke_member(user_id)
    }

    /// Signs a deletion tombstone in the ACL. The tombstone travels with the
    /// ACL; deleting the local copy afterwards is the caller's next step.
    pub(super) fn write_delete_tombstone(&mut self, confirm_name: &str) -> Result<(), String> {
        self.ensure_identity()?;
        self.ensure_acl()?;
        let (view, signer, secret) = self.require_owner()?;
        if self.acl_deleted_at_rev() > 0 {
            return Err("这个账本已经签署了删除 tombstone".into());
        }
        let name = self.book_name();
        if confirm_name.trim() != name {
            return Err("请输入完整的账本名称以确认删除".into());
        }
        let next_rev = view.rev + 1;
        let book_id = self.book_id.clone();
        self.append_audit(next_rev, "book_deleted", &book_id, &name)?;
        commit_message(&self.acl, "Sign delete tombstone");
        {
            let acl = self.acl.get_map(ACL_ROOT);
            acl.insert("deleted_at_rev", json!(next_rev))
                .map_err(|error| error.to_string())?;
            acl.insert("deleted_by_device_id", signer.as_str())
                .map_err(|error| error.to_string())?;
        }
        self.advance_acl(&signer, &secret, CREATED_AT)
    }

    /// What an observer gets: the signed ACL (no profile, no
    /// secrets) and the Book ciphertext with only its public header.
    pub(super) fn sync_package(&self) -> Result<String, String> {
        let view = self.verify_acl()?;
        let (epoch, key_id, key) = self.current_epoch_key()?;
        let book = self
            .book
            .export(ExportMode::Snapshot)
            .map_err(|error| error.to_string())?;
        let encrypted = crypto::encrypt_book(&book, &key, &self.book_id, epoch, &key_id)?;
        let value = self.acl.get_deep_value();
        let root = value
            .as_map()
            .and_then(|map| map.get(ACL_ROOT))
            .and_then(LoroValue::as_map)
            .ok_or("the ACL document has no acl")?;
        let members = serde_json::to_value(root.get("members").cloned().unwrap_or(LoroValue::Null))
            .map_err(|error| error.to_string())?;
        let epochs = serde_json::to_value(root.get("epochs").cloned().unwrap_or(LoroValue::Null))
            .map_err(|error| error.to_string())?;
        Ok(json!({
            "schema": 1,
            "book": encrypted,
            "acl": {
                "book_id": self.book_id,
                "rev": view.rev,
                "owner_user_id": view.owner_user_id,
                "state_hash": string_of(Some(root), "state_hash").unwrap_or_default(),
                "prev_hash": string_of(Some(root), "prev_hash").unwrap_or_default(),
                "signer_device_id": string_of(Some(root), "signer_device_id").unwrap_or_default(),
                "updated_at": string_of(Some(root), "updated_at").unwrap_or_default(),
                "signature": string_of(Some(root), "signature").unwrap_or_default(),
                "members": members,
                "epochs": epochs,
                "deleted_at_rev": self.acl_deleted_at_rev(),
            },
        })
        .to_string())
    }

    pub(super) fn latest_acl_state_is_defined(&self) -> Result<bool, String> {
        let value = self.acl.get_deep_value();
        let root = value
            .as_map()
            .and_then(|map| map.get(ACL_ROOT))
            .and_then(LoroValue::as_map)
            .ok_or("the ACL document has no acl")?;
        let rev = int_of(Some(root), "rev");
        Ok(root
            .get("revisions")
            .and_then(LoroValue::as_map)
            .and_then(|revisions| revisions.get(&rev.to_string()))
            .and_then(LoroValue::as_map)
            .map(|record| string_of(Some(record), "state").is_some())
            .unwrap_or(false))
    }

    /// The signed ACL snapshot and every public device key a peer needs.
    pub(crate) fn acl_exchange(&self) -> Result<AclExchange, String> {
        let view = self.verify_acl()?;
        let snapshot = self
            .acl
            .export(ExportMode::Snapshot)
            .map_err(|error| error.to_string())?;
        Ok(AclExchange {
            rev: view.rev,
            state_hash: view.state_hash,
            snapshot: base64_encode(&snapshot),
            devices: self.peer_devices(),
            deleted_at_rev: self.acl_deleted_at_rev(),
        })
    }

    /// Accepts a peer's ACL only when it extends the local chain. Divergent
    /// revisions are an explicit conflict, never a CRDT merge.
    pub(crate) fn apply_acl_exchange(&mut self, exchange: &AclExchange) -> Result<bool, String> {
        let local = self.verify_acl()?;
        let bytes = base64_decode(&exchange.snapshot).ok_or("the ACL snapshot is not base64")?;
        let remote_acl = LoroDoc::new();
        remote_acl
            .import(&bytes)
            .map_err(|error| error.to_string())?;

        // Verify the incoming chain against the local profile plus the peer's
        // public devices before touching the open documents.
        let probe_profile = LoroDoc::new();
        probe_profile
            .import(
                &self
                    .profile
                    .export(ExportMode::Snapshot)
                    .map_err(|error| error.to_string())?,
            )
            .map_err(|error| error.to_string())?;
        {
            let profile = probe_profile.get_map(PROFILE_ROOT);
            let devices = profile
                .ensure_mergeable_map("devices")
                .map_err(|error| error.to_string())?;
            for device in &exchange.devices {
                if devices.get(&device.id).is_some() {
                    continue;
                }
                let map = devices
                    .ensure_mergeable_map(&device.id)
                    .map_err(|error| error.to_string())?;
                map.insert("user_id", device.user_id.as_str())
                    .map_err(|error| error.to_string())?;
                map.insert("name", device.name.as_str())
                    .map_err(|error| error.to_string())?;
                map.insert("public_key", device.public_key.as_str())
                    .map_err(|error| error.to_string())?;
                map.insert("status", device.status.as_str())
                    .map_err(|error| error.to_string())?;
            }
        }
        probe_profile.commit();
        let probe = Store {
            profile: probe_profile,
            book: LoroDoc::new(),
            acl: remote_acl,
            signatures: Signatures::default(),
            book_id: self.book_id.clone(),
            quotes: BTreeMap::new(),
            pair_quotes: BTreeMap::new(),
        };
        let remote = probe.verify_acl()?;
        if remote.rev < local.rev {
            return Ok(false);
        }
        if remote.rev == local.rev {
            if remote.state_hash != local.state_hash {
                return Err("the peers have conflicting ACL revisions".into());
            }
            self.register_public_devices(&exchange.devices)?;
            return Ok(false);
        }

        // The remote chain must contain the local revision as its prefix.
        let remote_value = probe.acl.get_deep_value();
        let remote_root = remote_value
            .as_map()
            .and_then(|map| map.get(ACL_ROOT))
            .and_then(LoroValue::as_map)
            .ok_or("the remote ACL has no acl")?;
        let anchor = remote_root
            .get("revisions")
            .and_then(LoroValue::as_map)
            .and_then(|revisions| revisions.get(&local.rev.to_string()))
            .and_then(|value| value.as_map())
            .ok_or("the remote ACL does not contain the local revision")?;
        if string_of(Some(anchor), "state_hash").as_deref() != Some(local.state_hash.as_str()) {
            return Err("the peers have conflicting ACL histories".into());
        }

        self.register_public_devices(&exchange.devices)?;
        self.acl.import(&bytes).map_err(|error| error.to_string())?;
        let applied = self.verify_acl()?;
        if applied.rev != remote.rev {
            return Err("the imported ACL did not apply cleanly".into());
        }
        Ok(true)
    }
}

/// The verified ACL state commands and snapshots use.
pub(super) struct AclView {
    pub(super) rev: i64,
    pub(super) owner_user_id: String,
    pub(super) epoch: i64,
    pub(super) key_id: String,
    pub(super) state_hash: String,
    pub(super) members: BTreeMap<String, AclMemberState>,
}

pub(super) struct AclMemberState {
    pub(super) name: String,
    pub(super) role: String,
    pub(super) status: String,
    pub(super) added_at_rev: i64,
    pub(super) devices: BTreeMap<String, AclDeviceState>,
}

pub(super) struct AclDeviceState {
    pub(super) status: String,
    pub(super) added_at_rev: i64,
}

impl AclView {
    /// The role of `device_id` if its member and device are both active.
    pub(super) fn role_for_device(&self, user_id: &str, device_id: &str) -> Option<&str> {
        self.role_for_device_at(user_id, device_id, self.rev)
    }

    /// The member's role when command revision `rev` was current. A member or
    /// device added later did not exist then and cannot have signed it.
    pub(super) fn role_for_device_at(&self, user_id: &str, device_id: &str, rev: i64) -> Option<&str> {
        let member = self.members.get(user_id)?;
        if member.status != MEMBER_ACTIVE || member.added_at_rev > rev {
            return None;
        }
        let device = member.devices.get(device_id)?;
        if device.status != DEVICE_ACTIVE || device.added_at_rev > rev {
            return None;
        }
        Some(member.role.as_str())
    }
}

fn role_order(role: &str) -> i64 {
    match role {
        ROLE_OWNER => 0,
        ROLE_EDITOR => 1,
        ROLE_VIEWER => 2,
        _ => 3,
    }
}

/// A member's leave request: the exact bytes its device signs. The owner
/// verifies them against the device certificate before revoking membership.
pub(super) fn leave_request_bytes(
    book_id: &str,
    user_id: &str,
    device_id: &str,
    created_at: &str,
) -> String {
    format!(
        "{LEAVE_LABEL}{}",
        canonical_value(&json!({
            "kind": "leave_book",
            "book_id": book_id,
            "user_id": user_id,
            "device_id": device_id,
            "created_at": created_at,
        }))
    )
}

/// The state a revision signs: who owns the book, who may act, and the wrapped
/// epoch keys. A schema 3 revision stores the same canonical string, so a
/// member-signed revision can be checked against the state it extends.
fn acl_body(
    book_id: &str,
    owner_user_id: &str,
    members: &LoroValue,
    epochs: &LoroValue,
    audit: &LoroValue,
) -> Result<String, String> {
    let mut state = json!({
        "book_id": book_id,
        "owner_user_id": owner_user_id,
        "members": serde_json::to_value(members).map_err(|error| error.to_string())?,
        "epochs": serde_json::to_value(epochs).map_err(|error| error.to_string())?,
    });
    let audit = serde_json::to_value(audit).map_err(|error| error.to_string())?;
    if audit.as_object().is_some_and(|audit| !audit.is_empty()) {
        state
            .as_object_mut()
            .expect("the ACL state is an object")
            .insert("audit".into(), audit);
    }
    Ok(canonical_value(&state).to_string())
}

fn acl_body_hash(body: &str) -> String {
    base64_encode(&Sha256::digest(body.as_bytes()))
}

fn acl_state_hash(
    book_id: &str,
    owner_user_id: &str,
    members: &LoroValue,
    epochs: &LoroValue,
    audit: &LoroValue,
) -> Result<String, String> {
    Ok(acl_body_hash(&acl_body(
        book_id,
        owner_user_id,
        members,
        epochs,
        audit,
    )?))
}

pub(super) fn parse_acl_body(text: &str, book_id: &str) -> Result<Value, String> {
    let body: Value =
        serde_json::from_str(text).map_err(|_| "an ACL revision state is not JSON")?;
    if canonical_value(&body).to_string() != text {
        return Err("an ACL revision state is not canonical".into());
    }
    if body.get("book_id").and_then(Value::as_str) != Some(book_id) {
        return Err("an ACL revision state is for another book".into());
    }
    if body.get("owner_user_id").and_then(Value::as_str).is_none() {
        return Err("an ACL revision state has no owner".into());
    }
    if !body.get("members").is_some_and(Value::is_object)
        || !body.get("epochs").is_some_and(Value::is_object)
        || body.get("audit").is_some_and(|audit| !audit.is_object())
    {
        return Err("an ACL revision state is malformed".into());
    }
    Ok(body)
}

/// A member device may add a device to its own member entry, and change
/// nothing else: roles, membership, the owner and the epochs stay exactly as
/// the previous signed state had them.
pub(super) fn check_member_device_revision(
    previous: &Value,
    current: &Value,
    signer_user: &str,
    signer_device: &str,
    rev: i64,
) -> Result<(), String> {
    if previous.get("book_id") != current.get("book_id")
        || previous.get("owner_user_id") != current.get("owner_user_id")
        || previous.get("epochs") != current.get("epochs")
    {
        return Err("a member cannot change the owner, roles or epochs".into());
    }
    let previous_members = previous
        .get("members")
        .and_then(Value::as_object)
        .ok_or("the previous ACL members are malformed")?;
    let current_members = current
        .get("members")
        .and_then(Value::as_object)
        .ok_or("the ACL members are malformed")?;
    if previous_members.len() != current_members.len() {
        return Err("a member cannot add or remove members".into());
    }

    let mut added_device_ids: Vec<String> = Vec::new();
    let signer_member = previous_members
        .get(signer_user)
        .and_then(Value::as_object)
        .ok_or("the ACL signer is not a member")?;
    if signer_member.get("status").and_then(Value::as_str) != Some(MEMBER_ACTIVE) {
        return Err("the ACL signer is not active".into());
    }
    let role = signer_member
        .get("role")
        .and_then(Value::as_str)
        .unwrap_or_default();
    if role != ROLE_EDITOR && role != ROLE_VIEWER {
        return Err("only a member device can add a member device".into());
    }

    for (user_id, previous_member) in previous_members {
        let current_member = current_members
            .get(user_id)
            .and_then(Value::as_object)
            .ok_or("a member-signed revision removed a member")?;
        if user_id != signer_user {
            if Some(current_member) != previous_member.as_object() {
                return Err("a member cannot change another member".into());
            }
            continue;
        }
        let previous_member = previous_member
            .as_object()
            .ok_or("the ACL signer member is malformed")?;
        let mut previous_fields = previous_member.clone();
        let mut current_fields = current_member.clone();
        let previous_devices = previous_fields
            .remove("devices")
            .and_then(|devices| devices.as_object().cloned())
            .ok_or("the ACL signer has no devices")?;
        let current_devices = current_fields
            .remove("devices")
            .and_then(|devices| devices.as_object().cloned())
            .ok_or("the ACL member has no devices")?;
        if previous_fields != current_fields {
            return Err("a member cannot change its own role or name".into());
        }
        if previous_devices
            .get(signer_device)
            .and_then(Value::as_object)
            .is_none()
        {
            return Err("the ACL signer device is not registered".into());
        }
        if previous_devices
            .get(signer_device)
            .and_then(Value::as_object)
            .and_then(|device| device.get("status"))
            .and_then(Value::as_str)
            != Some(DEVICE_ACTIVE)
        {
            return Err("the ACL signer device is not active".into());
        }
        for (device_id, certificate) in &previous_devices {
            if current_devices.get(device_id) != Some(certificate) {
                return Err("a member cannot change an existing device".into());
            }
        }
        let added = current_devices
            .iter()
            .filter(|(device_id, _)| !previous_devices.contains_key(*device_id))
            .collect::<Vec<_>>();
        if added.is_empty() {
            return Err("a member-signed ACL revision adds no device".into());
        }
        added_device_ids.extend(added.iter().map(|(device_id, _)| (*device_id).clone()));
        for (device_id, certificate) in added {
            if device_id.trim().is_empty() {
                return Err("a member device needs an id".into());
            }
            let certificate = certificate
                .as_object()
                .ok_or("a member device certificate is malformed")?;
            let public_key = certificate
                .get("public_key")
                .and_then(Value::as_str)
                .ok_or("a member device has no public key")?;
            let public = base64_decode(public_key).ok_or("a member device key is not base64")?;
            VerifyingKey::from_sec1_bytes(&public)
                .map_err(|_| "a member device key is malformed")?;
            if certificate.get("status").and_then(Value::as_str) != Some(DEVICE_ACTIVE)
                || certificate.get("added_at_rev").and_then(Value::as_i64) != Some(rev)
            {
                return Err("a member device certificate is malformed".into());
            }
        }
    }
    check_member_audit(previous, current, signer_user, rev, &added_device_ids)?;
    Ok(())
}

/// The one revision the old owner may sign after handing the book over. It
/// changes the owner to an active editor, retires the old epoch for a new one,
/// and either demotes the old owner to editor/viewer or revokes it.
fn check_owner_transfer_revision(
    previous: &Value,
    current: &Value,
    signer_user: &str,
    signer_device: &str,
    rev: i64,
) -> Result<(), String> {
    if previous.get("book_id") != current.get("book_id") {
        return Err("an ownership transfer cannot change the book".into());
    }
    let previous_owner = previous
        .get("owner_user_id")
        .and_then(Value::as_str)
        .ok_or("the previous ACL has no owner")?;
    let next_owner = current
        .get("owner_user_id")
        .and_then(Value::as_str)
        .ok_or("the new ACL has no owner")?;
    if previous_owner != signer_user || next_owner == signer_user {
        return Err("only the previous owner can transfer ownership".into());
    }
    let previous_members = previous
        .get("members")
        .and_then(Value::as_object)
        .ok_or("the previous ACL members are malformed")?;
    let current_members = current
        .get("members")
        .and_then(Value::as_object)
        .ok_or("the ACL members are malformed")?;
    if previous_members.len() != current_members.len() {
        return Err("an ownership transfer cannot add or remove members".into());
    }

    let previous_owner_member = previous_members
        .get(signer_user)
        .and_then(Value::as_object)
        .ok_or("the previous owner is not a member")?;
    if previous_owner_member.get("role").and_then(Value::as_str) != Some(ROLE_OWNER)
        || previous_owner_member.get("status").and_then(Value::as_str) != Some(MEMBER_ACTIVE)
    {
        return Err("the signing user is not the active owner".into());
    }
    let previous_owner_devices = previous_owner_member
        .get("devices")
        .and_then(Value::as_object)
        .ok_or("the previous owner has no devices")?;
    if previous_owner_devices
        .get(signer_device)
        .and_then(Value::as_object)
        .and_then(|device| device.get("status"))
        .and_then(Value::as_str)
        != Some(DEVICE_ACTIVE)
    {
        return Err("the transfer signer is not an active owner device".into());
    }

    let target_before = previous_members
        .get(next_owner)
        .and_then(Value::as_object)
        .ok_or("ownership can only move to an existing member")?;
    if target_before.get("role").and_then(Value::as_str) != Some(ROLE_EDITOR)
        || target_before.get("status").and_then(Value::as_str) != Some(MEMBER_ACTIVE)
    {
        return Err("ownership can only move to an active editor".into());
    }
    let target_after = current_members
        .get(next_owner)
        .and_then(Value::as_object)
        .ok_or("the new owner is missing")?;
    if target_after.get("role").and_then(Value::as_str) != Some(ROLE_OWNER)
        || target_after.get("status").and_then(Value::as_str) != Some(MEMBER_ACTIVE)
    {
        return Err("the new owner must be active".into());
    }

    let old_after = current_members
        .get(signer_user)
        .and_then(Value::as_object)
        .ok_or("the old owner is missing")?;
    match old_after.get("status").and_then(Value::as_str) {
        Some(MEMBER_ACTIVE) => {
            let role = old_after.get("role").and_then(Value::as_str).unwrap_or_default();
            if role != ROLE_EDITOR && role != ROLE_VIEWER {
                return Err("the old owner must become editor, viewer, or leave".into());
            }
        }
        Some(MEMBER_REVOKED) => {
            let devices = old_after
                .get("devices")
                .and_then(Value::as_object)
                .ok_or("the old owner has no devices")?;
            if devices.values().any(|device| {
                device.get("status").and_then(Value::as_str) != Some(DEVICE_REVOKED)
            }) {
                return Err("a leaving owner must revoke every device".into());
            }
        }
        _ => return Err("the old owner has an invalid status".into()),
    }

    for (user_id, member) in previous_members {
        if user_id == signer_user || user_id == next_owner {
            continue;
        }
        if current_members.get(user_id) != Some(member) {
            return Err("an ownership transfer cannot change another member".into());
        }
    }

    let previous_epochs = previous
        .get("epochs")
        .and_then(Value::as_object)
        .ok_or("the previous ACL epochs are malformed")?;
    let current_epochs = current
        .get("epochs")
        .and_then(Value::as_object)
        .ok_or("the ACL epochs are malformed")?;
    let active_epoch = |epochs: &serde_json::Map<String, Value>| -> Option<i64> {
        let mut active = epochs.iter().filter_map(|(key, value)| {
            let entry = value.as_object()?;
            if entry.get("retired_at_rev").and_then(Value::as_i64) == Some(0) {
                key.parse().ok()
            } else {
                None
            }
        });
        let first = active.next()?;
        active.next().is_none().then_some(first)
    };
    let previous_active = active_epoch(previous_epochs).ok_or("the previous ACL has no single active epoch")?;
    let current_active = active_epoch(current_epochs).ok_or("the ACL has no single active epoch")?;
    if current_active <= previous_active {
        return Err("an ownership transfer must create a new epoch".into());
    }
    for (key, value) in previous_epochs {
        if key == &previous_active.to_string() {
            continue;
        }
        if current_epochs.get(key) != Some(value) {
            return Err("an ownership transfer cannot change an old epoch".into());
        }
    }
    if current_epochs
        .get(&previous_active.to_string())
        .and_then(Value::as_object)
        .and_then(|entry| entry.get("retired_at_rev"))
        .and_then(Value::as_i64)
        != Some(rev)
    {
        return Err("the previous epoch must retire in the transfer".into());
    }
    let new_epoch = current_epochs
        .get(&current_active.to_string())
        .and_then(Value::as_object)
        .ok_or("the new epoch is missing")?;
    if new_epoch.get("created_at_rev").and_then(Value::as_i64) != Some(rev) {
        return Err("the new epoch must be created in the transfer".into());
    }
    Ok(())
}

/// A member-signed revision may only append the audit entry for the device it
/// just added; every earlier entry must stay byte-identical.
pub(super) fn check_member_audit(
    previous: &Value,
    current: &Value,
    signer_user: &str,
    rev: i64,
    added_devices: &[String],
) -> Result<(), String> {
    let previous_audit = previous.get("audit").and_then(Value::as_object);
    let current_audit = current.get("audit").and_then(Value::as_object);
    let current_audit = match current_audit {
        Some(audit) => audit,
        None if previous_audit.is_some_and(|audit| !audit.is_empty()) => {
            return Err("a member cannot remove the audit log".into());
        }
        None => return Ok(()),
    };
    if let Some(previous_audit) = previous_audit {
        for (id, entry) in previous_audit {
            if current_audit.get(id) != Some(entry) {
                return Err("a member cannot rewrite the audit log".into());
            }
        }
    }
    for (id, entry) in current_audit {
        if previous_audit.is_some_and(|previous| previous.contains_key(id)) {
            continue;
        }
        let entry = entry
            .as_object()
            .ok_or("a member-signed audit entry is malformed")?;
        let target = entry.get("target").and_then(Value::as_str);
        if entry.get("rev").and_then(Value::as_i64) != Some(rev)
            || entry.get("actor_user_id").and_then(Value::as_str) != Some(signer_user)
            || entry.get("action").and_then(Value::as_str) != Some("device_added")
            || !target.is_some_and(|target| added_devices.iter().any(|id| id == target))
        {
            return Err("a member may only record its own device additions".into());
        }
    }
    Ok(())
}

fn acl_revision_payload(
    book_id: &str,
    rev: i64,
    prev_rev: i64,
    prev_hash: &str,
    state_hash: &str,
    signer_device_id: &str,
    updated_at: &str,
) -> Value {
    json!({
        "book_id": book_id,
        "rev": rev,
        "prev_rev": prev_rev,
        "prev_hash": prev_hash,
        "state_hash": state_hash,
        "signer_device_id": signer_device_id,
        "updated_at": updated_at,
    })
}

fn acl_signed_bytes(payload: &Value) -> String {
    format!("{ACL_REVISION_LABEL}{}", canonical_value(payload))
}

fn sign_acl(secret_key: &str, payload: &Value) -> Result<String, String> {
    let key = SigningKey::from_slice(
        &base64_decode(secret_key).ok_or("the owner device key is corrupt")?,
    )
    .map_err(|_| "the owner device key is corrupt")?;
    let signature: Signature = key.sign(acl_signed_bytes(payload).as_bytes());
    Ok(base64_encode(&signature.to_bytes()))
}

fn verify_acl_signature(public_key: &str, payload: &Value, signature: &str) -> Result<(), String> {
    let public = base64_decode(public_key).ok_or("the owner device key is corrupt")?;
    let verifying_key =
        VerifyingKey::from_sec1_bytes(&public).map_err(|_| "the owner device key is corrupt")?;
    let signature = base64_decode(signature).ok_or("the ACL signature is not base64")?;
    let signature =
        Signature::from_slice(&signature).map_err(|_| "the ACL signature is malformed")?;
    verifying_key
        .verify(acl_signed_bytes(payload).as_bytes(), &signature)
        .map_err(|_| "the ACL signature is invalid".into())
}

pub(super) fn merge_doc(into: &LoroDoc, from: &LoroDoc) -> Result<(), String> {
    into.commit();
    let update = export_since(from, Some(&into.oplog_vv()))?;
    into.import(&update).map_err(|error| error.to_string())?;
    Ok(())
}

/// Every audit entry the signed ACL carries, newest first. Names are resolved
/// from the member list so the UI does not have to join ids itself.
pub(super) fn read_audit(acl: &LoroDoc) -> Vec<AuditEntry> {
    let value = acl.get_deep_value();
    let root = value
        .as_map()
        .and_then(|map| map.get(ACL_ROOT))
        .and_then(LoroValue::as_map);
    let members = root
        .and_then(|root| root.get("members"))
        .and_then(LoroValue::as_map);
    let name_of = |user_id: &str| {
        members
            .and_then(|members| members.get(user_id))
            .and_then(LoroValue::as_map)
            .and_then(|member| string_of(Some(member), "name"))
            .unwrap_or_default()
    };
    let mut out: Vec<AuditEntry> = root
        .and_then(|root| root.get("audit"))
        .and_then(LoroValue::as_map)
        .map(|audit| {
            audit
                .iter()
                .filter_map(|(_, value)| {
                    let entry = value.as_map()?;
                    let actor_user_id = string_of(Some(entry), "actor_user_id").unwrap_or_default();
                    Some(AuditEntry {
                        rev: int_of(Some(entry), "rev"),
                        action: string_of(Some(entry), "action").unwrap_or_default(),
                        actor_name: name_of(&actor_user_id),
                        actor_user_id,
                        actor_device_id: string_of(Some(entry), "actor_device_id")
                            .unwrap_or_default(),
                        target: string_of(Some(entry), "target").unwrap_or_default(),
                        detail: string_of(Some(entry), "detail").unwrap_or_default(),
                        at: string_of(Some(entry), "at").unwrap_or_default(),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    out.sort_by(|left, right| right.rev.cmp(&left.rev));
    out
}
