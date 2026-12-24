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
        match &payload {
            CommandPayload::CreateAccount {
                name,
                kind,
                currency,
                group_id,
                institution,
                website,
                currency_settings,
                subtype,
                tax_treatment,
                display_crypto,
            } => {
                let name = name.trim();
                if name.is_empty() {
                    return Err("an account needs a name".into());
                }
                if !valid_account_kind(kind) {
                    return Err(format!("unknown account kind {kind}"));
                }
                let subtype = subtype.trim();
                check_tax_treatment(subtype, tax_treatment)?;
                if subtype.is_empty() || subtype.chars().count() > 40 {
                    return Err("invalid account type".into());
                }
                require_currency(&book, currency)?;
                let group_id = group_id.trim();
                if !group_id.is_empty() {
                    require_group(&book, group_id)?;
                }
                let institution = institution.trim();
                if institution.chars().count() > 80 {
                    return Err("the institution's name is too long".into());
                }
                let website = website.trim();
                if !website.is_empty() && !valid_website_host(website) {
                    return Err(format!("{website} is not a website host"));
                }
                let accounts = book
                    .ensure_mergeable_map("accounts")
                    .map_err(|error| error.to_string())?;
                let id = format!("acc-{}", command.command_id);
                if accounts.get(&id).is_some() {
                    return Err("the account already exists".into());
                }
                let account = accounts
                    .ensure_mergeable_map(&id)
                    .map_err(|error| error.to_string())?;
                account
                    .insert("name", name)
                    .map_err(|error| error.to_string())?;
                account
                    .insert("kind", kind.as_str())
                    .map_err(|error| error.to_string())?;
                account
                    .insert("primary_currency", currency.as_str())
                    .map_err(|error| error.to_string())?;
                account
                    .insert("group_id", group_id)
                    .map_err(|error| error.to_string())?;
                account
                    .insert("institution", institution)
                    .map_err(|error| error.to_string())?;
                account
                    .insert("website", website)
                    .map_err(|error| error.to_string())?;
                account
                    .insert("sort_order", json!(0))
                    .map_err(|error| error.to_string())?;
                account
                    .insert("archived", json!(false))
                    .map_err(|error| error.to_string())?;
                account
                    .insert("hidden", json!(false))
                    .map_err(|error| error.to_string())?;
                account
                    .insert("subtype", subtype)
                    .map_err(|error| error.to_string())?;
                account
                    .insert("tax_treatment", tax_treatment.as_str())
                    .map_err(|error| error.to_string())?;
                account
                    .insert("display_crypto", display_crypto.trim().to_uppercase().as_str())
                    .map_err(|error| error.to_string())?;
                let mut settings = currency_settings.as_ref().cloned().unwrap_or_default();
                settings.primary_currency = currency.clone();
                write_account_currencies(&book, &id, &settings)?;
            }
            CommandPayload::AdjustBalance {
                account_id,
                amount_minor,
                currency,
                occurred_on,
                description,
            } => {
                if *amount_minor == 0 {
                    return Err("the balance is already that".into());
                }
                let first = account_bucket_balances(&book, account_id).is_empty();
                let (category, default) = if first { ("cat-opening", "期初余额") } else { ("cat-balance-adjust", "余额校正") };
                post_adjustment(
                    &book,
                    &command.command_id,
                    &command.issued_at,
                    account_id,
                    *amount_minor,
                    currency,
                    occurred_on,
                    category,
                    if description.trim().is_empty() { default } else { description },
                )?
            }
            CommandPayload::PostOpening {
                account_id,
                amount_minor,
                currency,
                occurred_on,
                description,
            } => post_opening(
                &book,
                &command.command_id,
                &command.issued_at,
                account_id,
                *amount_minor,
                currency,
                occurred_on,
                description,
            )?,
            CommandPayload::PostExpense {
                account_id,
                category_id,
                amount_minor,
                currency,
                occurred_on,
                description,
                extras,
                ..
            } => post_entry(
                &book,
                &command.command_id,
                &command.issued_at,
                "expense",
                account_id,
                category_id,
                *amount_minor,
                currency,
                occurred_on,
                description,
                extras,
            )?,
            CommandPayload::PostIncome {
                account_id,
                category_id,
                amount_minor,
                currency,
                occurred_on,
                description,
                extras,
                ..
            } => post_entry(
                &book,
                &command.command_id,
                &command.issued_at,
                "income",
                account_id,
                category_id,
                *amount_minor,
                currency,
                occurred_on,
                description,
                extras,
            )?,
            CommandPayload::PostTransfer {
                from_account_id,
                to_account_id,
                amount_minor,
                currency,
                to_currency,
                to_amount_minor,
                occurred_on,
                description,
                fee_minor,
                fee_currency,
                extras,
                ..
            } => {
                // Before anything is written: a failed command leaves no legs.
                extras.validate(&book, "transfer", currency)?;
                if extras.discount_minor > 0 && extras.discount_minor >= *amount_minor {
                    return Err("the discount must be less than the amount".into());
                }
                post_transfer(
                    &book,
                    &command.command_id,
                    &command.issued_at,
                    from_account_id,
                    to_account_id,
                    *amount_minor,
                    currency,
                    to_currency,
                    *to_amount_minor,
                    occurred_on,
                    description,
                )?;
                let fee_currency = if fee_currency.trim().is_empty() { currency.as_str() } else { fee_currency.trim() };
                let tx_id = format!("tx-{}", command.command_id);
                post_transfer_fee(&book, &tx_id, from_account_id, *fee_minor, fee_currency)?;
                post_transfer_discount(&book, &tx_id, *amount_minor, currency, extras.discount_minor)?;
                extras.write(&transaction_map(&book, &tx_id)?)?;
            }
            CommandPayload::PostRefund {
                account_id,
                expense_id,
                amount_minor,
                currency,
                occurred_on,
                description,
                ..
            } => post_recovery(
                &book,
                &command.command_id,
                &command.issued_at,
                "refund",
                account_id,
                expense_id,
                *amount_minor,
                currency,
                occurred_on,
                description,
            )?,
            CommandPayload::PostReimbursement {
                account_id,
                expense_id,
                amount_minor,
                currency,
                occurred_on,
                description,
                ..
            } => post_recovery(
                &book,
                &command.command_id,
                &command.issued_at,
                "reimbursement",
                account_id,
                expense_id,
                *amount_minor,
                currency,
                occurred_on,
                description,
            )?,
            CommandPayload::ReverseTransaction {
                transaction_id,
                occurred_on,
                description,
            } => reverse_transaction(
                &book,
                &format!("tx-{}", command.command_id),
                &command.issued_at,
                transaction_id,
                occurred_on,
                description,
            )?,
            CommandPayload::UpdateTransaction {
                transaction_id,
                reimbursable,
                amount_minor,
                category_id,
                occurred_on,
                description,
                ..
            } => {
                if let Some(reimbursable) = reimbursable {
                    set_reimbursable(&book, transaction_id, *reimbursable)?;
                }
                if amount_minor.is_some()
                    || category_id.is_some()
                    || occurred_on.is_some()
                    || description.is_some()
                    || reimbursable.is_none()
                {
                    update_transaction(
                        &book,
                        transaction_id,
                        *amount_minor,
                        category_id.as_deref(),
                        occurred_on.as_deref(),
                        description.as_deref(),
                    )?
                }
            }
            CommandPayload::CreateCategory {
                name,
                kind,
                parent_id,
                icon,
                color,
            } => create_category(&book, &command.command_id, name, kind, parent_id, icon, color)?,
            CommandPayload::AddCurrency { code } => add_currency(&book, code)?,
            CommandPayload::UpdateCategory {
                category_id,
                name,
                icon,
                color,
                archived,
            } => update_category(
                &book,
                category_id,
                name.as_deref(),
                icon.as_deref(),
                color.as_deref(),
                *archived,
            )?,
            CommandPayload::BulkUpdateTransactions {
                transaction_ids,
                category_id,
                occurred_on,
                description,
            } => bulk_update_transactions(
                &book,
                transaction_ids,
                category_id.as_deref(),
                occurred_on.as_deref(),
                description.as_deref(),
            )?,
            CommandPayload::BulkReverseTransactions {
                transaction_ids,
                occurred_on,
                description,
            } => bulk_reverse_transactions(
                &book,
                &command.command_id,
                &command.issued_at,
                transaction_ids,
                occurred_on,
                description,
            )?,
            CommandPayload::SetFxRate {
                from_currency,
                to_currency,
                rate_scaled,
                occurred_on,
            } => set_fx_rate(
                &book,
                &command.issued_at,
                from_currency,
                to_currency,
                *rate_scaled,
                occurred_on,
            )?,
            CommandPayload::CreateAccountGroup { name } => {
                let name = name.trim();
                if name.is_empty() {
                    return Err("a group needs a name".into());
                }
                let groups = book
                    .ensure_mergeable_map("account_groups")
                    .map_err(|error| error.to_string())?;
                let id = format!("grp-{}", command.command_id);
                if groups.get(&id).is_some() {
                    return Err("the group already exists".into());
                }
                let group = groups
                    .ensure_mergeable_map(&id)
                    .map_err(|error| error.to_string())?;
                group
                    .insert("name", name)
                    .map_err(|error| error.to_string())?;
                group
                    .insert("sort_order", json!(0))
                    .map_err(|error| error.to_string())?;
            }
            CommandPayload::UpdateAccount {
                account_id,
                group_id,
                hidden,
                archived,
                tax_treatment,
                display_crypto,
                currency_settings,
            } => {
                let account = account_map(&book, account_id)?;
                if let Some(treatment) = tax_treatment {
                    check_tax_treatment(
                        &map_string(&account, "subtype").unwrap_or_default(),
                        treatment,
                    )?;
                }
                update_account(&book, account_id, group_id.as_deref(), *hidden, *archived)?;
                if let Some(treatment) = tax_treatment {
                    account
                        .insert("tax_treatment", treatment.as_str())
                        .map_err(|error| error.to_string())?;
                }
                if let Some(crypto) = display_crypto {
                    account
                        .insert("display_crypto", crypto.trim().to_uppercase().as_str())
                        .map_err(|error| error.to_string())?;
                }
                if let Some(settings) = currency_settings {
                    write_account_currencies(&book, account_id, settings)?;
                }
            }
            CommandPayload::PostValuation {
                account_id,
                amount_minor,
                currency,
                occurred_on,
                description,
            } => post_valuation(
                &book,
                &command.command_id,
                &command.issued_at,
                account_id,
                *amount_minor,
                currency,
                occurred_on,
                description,
            )?,
            CommandPayload::PostCrossBookTransfer {
                group_id,
                peer_book_id,
                account_id,
                amount_minor,
                currency,
                occurred_on,
                direction,
                description,
            } => post_cross_book_leg(
                &book,
                &command.command_id,
                &command.issued_at,
                group_id,
                peer_book_id,
                account_id,
                *amount_minor,
                currency,
                occurred_on,
                direction,
                description,
            )?,
            CommandPayload::ImportBatch {
                batch_id,
                accounts,
                categories,
                rows,
            } => apply_import_batch(
                &book,
                &command.issued_at,
                batch_id,
                accounts,
                categories,
                rows,
            )?,
            CommandPayload::CreatePlan {
                name,
                kind,
                account_id,
                to_account_id,
                category_id,
                amount_minor,
                currency,
                description,
                frequency,
                interval,
                start_on,
                end_on,
                auto_post,
            } => create_plan(
                &book,
                &format!("plan-{}", command.command_id),
                &command.device_id,
                PlanFields {
                    name,
                    kind,
                    account_id,
                    to_account_id,
                    category_id,
                    amount_minor: *amount_minor,
                    currency,
                    description,
                    frequency,
                    interval: *interval,
                    start_on,
                    end_on,
                    auto_post: *auto_post,
                },
            )?,
            CommandPayload::ConfigureCreditCard {
                account_id,
                statement_day,
                due_day,
                grace_days,
            } => configure_credit_card(&book, account_id, *statement_day, *due_day, *grace_days)?,
            CommandPayload::CreateInstallment {
                name,
                installment_kind,
                account_id,
                from_account_id,
                category_id,
                fee_category_id,
                principal_minor,
                periods,
                fee_minor,
                fee_mode,
                currency,
                purchase_on,
                start_on,
                description,
                auto_post,
            } => create_installment(
                &book,
                &format!("plan-{}", command.command_id),
                &command.device_id,
                InstallmentFields {
                    name,
                    installment_kind,
                    account_id,
                    from_account_id,
                    category_id,
                    fee_category_id,
                    principal_minor: *principal_minor,
                    periods: *periods,
                    fee_minor: *fee_minor,
                    fee_mode,
                    currency,
                    purchase_on,
                    start_on,
                    description,
                    auto_post: *auto_post,
                },
            )?,
            CommandPayload::CreateLoan {
                name,
                account_id,
                from_account_id,
                category_id,
                principal_minor,
                currency,
                annual_rate_bps,
                periods,
                method,
                start_on,
                description,
                auto_post,
            } => create_loan(
                &book,
                &format!("plan-{}", command.command_id),
                &command.device_id,
                LoanFields {
                    name,
                    account_id,
                    from_account_id,
                    category_id,
                    principal_minor: *principal_minor,
                    currency,
                    annual_rate_bps: *annual_rate_bps,
                    periods: *periods,
                    method,
                    start_on,
                    description,
                    auto_post: *auto_post,
                },
            )?,
            CommandPayload::ReviseLoanRate {
                plan_id,
                from_period,
                annual_rate_bps,
            } => revise_loan_rate(&book, plan_id, *from_period, *annual_rate_bps)?,
            CommandPayload::SettleLoan {
                plan_id,
                occurred_on,
                fee_minor,
                description,
            } => settle_loan(&book, plan_id, occurred_on, *fee_minor, description)?,
            CommandPayload::CreateSavingPlan {
                name,
                from_account_id,
                saving_account_id,
                amount_minor,
                currency,
                frequency,
                interval,
                start_on,
                end_on,
                goal_id,
                target_minor,
                target_on,
                description,
                auto_post,
            } => create_saving_plan(
                &book,
                &format!("plan-{}", command.command_id),
                &command.device_id,
                SavingFields {
                    name,
                    from_account_id,
                    saving_account_id,
                    amount_minor: *amount_minor,
                    currency,
                    frequency,
                    interval: *interval,
                    start_on,
                    end_on,
                    goal_id,
                    target_minor: *target_minor,
                    target_on,
                    description,
                    auto_post: *auto_post,
                },
            )?,
            CommandPayload::CreateBudget {
                name,
                period,
                period_key,
                rollover,
                alert_thresholds,
                targets,
            } => create_budget(
                &book,
                &format!("budget-{}", command.command_id),
                &command.device_id,
                BudgetFields {
                    name,
                    period,
                    period_key,
                    rollover: *rollover,
                    alert_thresholds,
                    targets,
                },
            )?,
            CommandPayload::CreateGoal {
                goal_type,
                name,
                note,
                currency,
                target_minor,
                amount_mode,
                target_on,
                linked_account_ids,
                linked_group_ids,
                linked_saving_plan_ids,
                monthly_contribution_minor,
                expected_return_bps,
                inflation_bps,
            } => create_goal(
                &book,
                &format!("goal-{}", command.command_id),
                &command.device_id,
                GoalFields {
                    goal_type,
                    name,
                    note,
                    currency,
                    target_minor: *target_minor,
                    amount_mode,
                    target_on,
                    linked_account_ids,
                    linked_group_ids,
                    linked_saving_plan_ids,
                    monthly_contribution_minor: *monthly_contribution_minor,
                    expected_return_bps: *expected_return_bps,
                    inflation_bps: *inflation_bps,
                },
            )?,
            CommandPayload::SetGoalStatus {
                goal_id,
                status,
                occurred_on,
            } => set_goal_status(&book, goal_id, status, occurred_on)?,
            CommandPayload::DeleteGoal { goal_id } => delete_goal(&book, goal_id)?,
            CommandPayload::SaveFirePlan {
                goal_id,
                birth_year,
                retirement_age,
                end_age,
                retirement_spending_minor,
                current_spending_minor,
                expected_return_bps,
                inflation_bps,
                volatility_bps,
                fee_bps,
                effective_tax_bps,
                withdrawal_bps,
                lean_percent,
                fat_percent,
                income_streams,
            } => save_fire_plan(
                &book,
                &command.device_id,
                FirePlanFields {
                    goal_id: goal_id.clone(),
                    birth_year: *birth_year,
                    retirement_age: *retirement_age,
                    end_age: *end_age,
                    retirement_spending_minor: *retirement_spending_minor,
                    current_spending_minor: *current_spending_minor,
                    expected_return_bps: *expected_return_bps,
                    inflation_bps: *inflation_bps,
                    volatility_bps: *volatility_bps,
                    fee_bps: *fee_bps,
                    effective_tax_bps: *effective_tax_bps,
                    withdrawal_bps: *withdrawal_bps,
                    lean_percent: *lean_percent,
                    fat_percent: *fat_percent,
                    income_streams: income_streams.clone(),
                },
            )?,
            CommandPayload::SetPlanPaused {
                plan_id,
                paused,
                on,
                catch_up,
            } => set_plan_paused(&book, plan_id, *paused, on, *catch_up)?,
            CommandPayload::MaterializeOccurrences {
                plan_id,
                plan_rev,
                items,
            } => materialize_occurrences(&book, &command.device_id, plan_id, *plan_rev, items)?,
            CommandPayload::CreateInstrument {
                ticker,
                mic,
                name,
                instrument_type,
                currency,
                multiplier,
                underlying_instrument_id,
                option_kind,
                strike_minor,
                expiry_on,
                face_value_minor,
                coupon_rate_bps,
                coupon_frequency,
                maturity_on,
                conversion_instrument_id,
                conversion_ratio_num,
                conversion_ratio_den,
            } => {
                create_instrument(
                    &book,
                    ticker,
                    mic,
                    name,
                    instrument_type,
                    currency,
                    *multiplier,
                    underlying_instrument_id,
                    option_kind,
                    *strike_minor,
                    expiry_on,
                    *face_value_minor,
                    *coupon_rate_bps,
                    *coupon_frequency,
                    maturity_on,
                    conversion_instrument_id,
                    *conversion_ratio_num,
                    *conversion_ratio_den,
                )?;
            }
            CommandPayload::RecordTrade {
                account_id,
                instrument_id,
                side,
                quantity_scaled,
                price_scaled,
                fee_minor,
                fee_category_id,
                paid_minor,
                settlement,
                settlement_fee_quantity_scaled,
                pair_price_scaled,
                cash_account_id,
                cash_currency,
                cash_amount_minor,
                occurred_on,
                description,
                extras,
            } => {
                let purchase = side == "buy" && settlement.is_none();
                extras.validate(&book, if purchase { "purchase" } else { "trade" }, "")?;
                record_trade(
                &book,
                &command.command_id,
                &command.issued_at,
                account_id,
                instrument_id,
                side,
                *quantity_scaled,
                *price_scaled,
                *fee_minor,
                fee_category_id,
                *paid_minor,
                settlement.as_ref(),
                *settlement_fee_quantity_scaled,
                *pair_price_scaled,
                cash_account_id.as_deref(),
                cash_currency.as_deref(),
                *cash_amount_minor,
                occurred_on,
                description,
                )?;
                extras.write(&transaction_map(&book, &format!("tx-{}", command.command_id))?)?;
            }
            CommandPayload::TransferHolding {
                from_account_id,
                to_account_id,
                instrument_id,
                quantity_scaled,
                fee_quantity_scaled,
                occurred_on,
                description,
                extras,
            } => {
                extras.validate(&book, "holding", "")?;
                transfer_holding(
                &book,
                &command.command_id,
                &command.issued_at,
                from_account_id,
                to_account_id,
                instrument_id,
                *quantity_scaled,
                *fee_quantity_scaled,
                occurred_on,
                description,
                )?;
                extras.write(&transaction_map(&book, &format!("tx-{}", command.command_id))?)?;
            }
            CommandPayload::SetManualPrice {
                instrument_id,
                price_scaled,
                currency,
                occurred_on,
            } => set_manual_price(&book, instrument_id, *price_scaled, currency, occurred_on)?,
            CommandPayload::SetCryptoFiatRate {
                ticker,
                currency,
                rate_scaled,
                occurred_on,
            } => set_crypto_fiat_rate(&book, ticker, currency, *rate_scaled, occurred_on)?,
            CommandPayload::SetPairPrice {
                base_ticker,
                quote_ticker,
                price_scaled,
                occurred_on,
            } => set_pair_price(&book, base_ticker, quote_ticker, *price_scaled, occurred_on)?,
            CommandPayload::SyncPosition {
                account_id,
                instrument_id,
                target_quantity_scaled,
                cost_price_scaled,
                occurred_on,
                description,
            } => sync_position(
                &book,
                &command.command_id,
                &command.issued_at,
                account_id,
                instrument_id,
                *target_quantity_scaled,
                *cost_price_scaled,
                occurred_on,
                description,
            )?,
            CommandPayload::RecordInvestmentIncome {
                account_id,
                instrument_id,
                kind,
                gross_minor,
                tax_minor,
                price_scaled,
                currency,
                occurred_on,
                description,
            } => record_investment_income(
                &book,
                &command.command_id,
                &command.issued_at,
                account_id,
                instrument_id,
                kind,
                *gross_minor,
                *tax_minor,
                *price_scaled,
                currency,
                occurred_on,
                description,
            )?,
            CommandPayload::RecordInvestmentFee {
                account_id,
                amount_minor,
                currency,
                occurred_on,
                description,
            } => record_investment_fee(
                &book,
                &command.command_id,
                &command.issued_at,
                account_id,
                *amount_minor,
                currency,
                occurred_on,
                description,
            )?,
            CommandPayload::SetBenchmark { instrument_id } => set_benchmark(&book, instrument_id)?,
            CommandPayload::SetAllocationTargets {
                dimension,
                tolerance_bps,
                targets,
            } => set_allocation_targets(&book, dimension, *tolerance_bps, targets)?,
            CommandPayload::SetInstrumentClass {
                instrument_id,
                sector,
                region,
            } => set_instrument_class(&book, instrument_id, sector, region)?,
            CommandPayload::SetCostBasis {
                account_id,
                method,
                confirm,
            } => set_cost_basis(&book, account_id, method, *confirm)?,
            CommandPayload::RecordCorporateAction {
                account_id,
                instrument_id,
                kind,
                to_instrument_id,
                ratio_num,
                ratio_den,
                quantity_scaled,
                price_scaled,
                occurred_on,
                description,
            } => record_corporate_action(
                &book,
                &command.command_id,
                &command.issued_at,
                account_id,
                instrument_id,
                kind,
                to_instrument_id,
                *ratio_num,
                *ratio_den,
                *quantity_scaled,
                *price_scaled,
                occurred_on,
                description,
            )?,
            CommandPayload::RecordOptionAction {
                account_id,
                instrument_id,
                kind,
                occurred_on,
                description,
            } => record_option_action(
                &book,
                &command.command_id,
                &command.issued_at,
                account_id,
                instrument_id,
                kind,
                occurred_on,
                description,
            )?,
            CommandPayload::RecordBondAction {
                account_id,
                instrument_id,
                kind,
                occurred_on,
                description,
            } => record_bond_action(
                &book,
                &command.command_id,
                &command.issued_at,
                account_id,
                instrument_id,
                kind,
                occurred_on,
                description,
            )?,
        }
        match &payload {
            CommandPayload::PostExpense { occurred_time, .. }
            | CommandPayload::PostIncome { occurred_time, .. }
            | CommandPayload::PostTransfer { occurred_time, .. }
            | CommandPayload::PostRefund { occurred_time, .. }
            | CommandPayload::PostReimbursement { occurred_time, .. } => {
                if !occurred_time.trim().is_empty() {
                    set_occurred_time(&book, &format!("tx-{}", command.command_id), occurred_time)?;
                }
            }
            CommandPayload::UpdateTransaction {
                transaction_id,
                occurred_time: Some(occurred_time),
                ..
            } => set_occurred_time(&book, transaction_id, occurred_time)?,
            _ => {}
        }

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

/// One account an import needs before its rows can post.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub(super) struct ImportAccountCommand {
    pub(super) id: String,
    pub(super) name: String,
    pub(super) kind: String,
    pub(super) currency: String,
    /// Currencies in the import in addition to the primary currency.
    pub(super) currencies: Vec<String>,
    #[serde(default)]
    pub(super) group_id: String,
}

/// One category an import needs before its rows can post.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub(super) struct ImportCategoryCommand {
    pub(super) id: String,
    pub(super) name: String,
    pub(super) kind: String,
}

/// Security details carried by a broker import row. The values are already
/// scaled when the command is built, with cash amounts in minor units.
#[derive(Debug, Clone, Default, Deserialize, Serialize)]
pub(super) struct ImportBrokerDetails {
    #[serde(default)]
    pub(super) ticker: String,
    #[serde(default)]
    pub(super) name: String,
    #[serde(default)]
    pub(super) mic: String,
    #[serde(default)]
    pub(super) instrument_type: String,
    #[serde(default)]
    pub(super) quantity_scaled: i64,
    #[serde(default)]
    pub(super) price_scaled: i64,
    #[serde(default)]
    pub(super) fee_minor: i64,
    #[serde(default)]
    pub(super) withholding_minor: i64,
}

/// One normalized row inside an `import_batch` command.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub(super) struct ImportRowCommand {
    pub(super) id: String,
    pub(super) kind: String,
    #[serde(default)]
    pub(super) account_id: String,
    #[serde(default)]
    pub(super) category_id: String,
    #[serde(default)]
    pub(super) to_account_id: String,
    pub(super) amount_minor: i64,
    pub(super) currency: String,
    #[serde(default)]
    pub(super) to_currency: String,
    #[serde(default)]
    pub(super) to_amount_minor: i64,
    pub(super) occurred_on: String,
    #[serde(default)]
    pub(super) description: String,
    #[serde(default)]
    pub(super) expense_id: String,
    #[serde(default)]
    pub(super) exclude_from_income_expense: bool,
    #[serde(default)]
    pub(super) exclude_from_budget: bool,
    #[serde(default)]
    pub(super) source_key: String,
    #[serde(default)]
    pub(super) source_row: i64,
    #[serde(default)]
    pub(super) source_created_by: String,
    #[serde(default)]
    pub(super) broker: ImportBrokerDetails,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum CommandPayload {
    CreateAccount {
        name: String,
        kind: String,
        currency: String,
        #[serde(default)]
        group_id: String,
        /// The bank or card issuer, by its name in the app's list (or the
        /// user's own); empty for none.
        #[serde(default)]
        institution: String,
        /// The institution's website host, for its icon; empty for none.
        #[serde(default)]
        website: String,
        /// The currencies it holds and how it pays; none: one currency.
        #[serde(default)]
        currency_settings: Option<AccountCurrencySettings>,
        /// Account type such as `wechat`, `phone` or `mortgage`.
        subtype: String,
        #[serde(default)]
        tax_treatment: String,
        #[serde(default)]
        display_crypto: String,
    },
    /// Moves an account's balance in one currency by `amount_minor`, outside
    /// income and spending: its opening balance when the account has no
    /// entries yet, a balance correction after.
    AdjustBalance {
        account_id: String,
        amount_minor: i64,
        currency: String,
        occurred_on: String,
        #[serde(default)]
        description: String,
    },
    PostOpening {
        account_id: String,
        amount_minor: i64,
        currency: String,
        occurred_on: String,
        #[serde(default)]
        description: String,
    },
    PostExpense {
        account_id: String,
        category_id: String,
        amount_minor: i64,
        currency: String,
        occurred_on: String,
        #[serde(default)]
        description: String,
        #[serde(flatten)]
        extras: EntryExtras,
        /// The time of day, `HH:MM`; empty when only the day is known.
        #[serde(default)]
        occurred_time: String,
    },
    PostIncome {
        account_id: String,
        category_id: String,
        amount_minor: i64,
        currency: String,
        occurred_on: String,
        #[serde(default)]
        description: String,
        #[serde(flatten)]
        extras: EntryExtras,
        /// The time of day, `HH:MM`; empty when only the day is known.
        #[serde(default)]
        occurred_time: String,
    },
    /// Adds a category, top-level or under a top-level one of the same kind.
    CreateCategory {
        name: String,
        kind: String,
        #[serde(default)]
        parent_id: String,
        /// The icon the user chose, by its key in the app's set; empty: by name.
        #[serde(default)]
        icon: String,
        /// Its color, `#rrggbb`; empty: its parent's, or the app's choice.
        #[serde(default)]
        color: String,
    },
    /// Lets the book hold amounts in a currency from the app's list, with its
    /// symbol and decimal places. Adding one the book has is a no-op.
    AddCurrency { code: String },
    /// Renames a category, or archives it (and so its subcategories) so it is
    /// no longer offered; its transactions keep it.
    UpdateCategory {
        category_id: String,
        #[serde(default)]
        name: Option<String>,
        #[serde(default)]
        icon: Option<String>,
        #[serde(default)]
        color: Option<String>,
        #[serde(default)]
        archived: Option<bool>,
    },
    PostTransfer {
        from_account_id: String,
        to_account_id: String,
        amount_minor: i64,
        currency: String,
        #[serde(default)]
        to_currency: String,
        #[serde(default)]
        to_amount_minor: Option<i64>,
        occurred_on: String,
        #[serde(default)]
        description: String,
        /// The time of day, `HH:MM`; empty when only the day is known.
        #[serde(default)]
        occurred_time: String,
        /// A fee the source account paid on top, in `fee_currency` (the
        /// amount's currency when empty); 0 for none.
        #[serde(default)]
        fee_minor: i64,
        #[serde(default)]
        fee_currency: String,
        /// A discount lowers what the source pays; the target still gets
        /// `amount_minor`.
        #[serde(flatten)]
        extras: EntryExtras,
    },
    PostRefund {
        account_id: String,
        #[serde(default)]
        expense_id: String,
        amount_minor: i64,
        currency: String,
        occurred_on: String,
        #[serde(default)]
        description: String,
        /// The time of day, `HH:MM`; empty when only the day is known.
        #[serde(default)]
        occurred_time: String,
    },
    PostReimbursement {
        account_id: String,
        #[serde(default)]
        expense_id: String,
        amount_minor: i64,
        currency: String,
        occurred_on: String,
        #[serde(default)]
        description: String,
        /// The time of day, `HH:MM`; empty when only the day is known.
        #[serde(default)]
        occurred_time: String,
    },
    ReverseTransaction {
        transaction_id: String,
        occurred_on: String,
        #[serde(default)]
        description: String,
    },
    UpdateTransaction {
        transaction_id: String,
        #[serde(default)]
        reimbursable: Option<bool>,
        #[serde(default)]
        amount_minor: Option<i64>,
        #[serde(default)]
        category_id: Option<String>,
        #[serde(default)]
        occurred_on: Option<String>,
        #[serde(default)]
        description: Option<String>,
        /// A new time of day, `HH:MM`, or empty to keep only the day.
        #[serde(default)]
        occurred_time: Option<String>,
    },
    /// Edits the same category, date or note on several expense/income rows.
    /// Each row keeps its previous values in the document history.
    BulkUpdateTransactions {
        transaction_ids: Vec<String>,
        #[serde(default)]
        category_id: Option<String>,
        #[serde(default)]
        occurred_on: Option<String>,
        #[serde(default)]
        description: Option<String>,
    },
    /// Reverses several rows at once. The originals stay in the ledger, and
    /// each reversal is its own linked transaction.
    BulkReverseTransactions {
        transaction_ids: Vec<String>,
        occurred_on: String,
        #[serde(default)]
        description: String,
    },
    SetFxRate {
        from_currency: String,
        to_currency: String,
        rate_scaled: i64,
        /// The rate's day. Older commands leave it empty and only set the
        /// current rate; a dated rate is also kept as history.
        #[serde(default)]
        occurred_on: String,
    },
    CreateAccountGroup {
        name: String,
    },
    UpdateAccount {
        account_id: String,
        #[serde(default)]
        group_id: Option<String>,
        #[serde(default)]
        hidden: Option<bool>,
        #[serde(default)]
        archived: Option<bool>,
        #[serde(default)]
        tax_treatment: Option<String>,
        #[serde(default)]
        display_crypto: Option<String>,
        /// The currencies it holds and how it pays.
        #[serde(default)]
        currency_settings: Option<AccountCurrencySettings>,
    },
    PostValuation {
        account_id: String,
        amount_minor: i64,
        currency: String,
        occurred_on: String,
        #[serde(default)]
        description: String,
    },
    PostCrossBookTransfer {
        group_id: String,
        peer_book_id: String,
        account_id: String,
        amount_minor: i64,
        currency: String,
        occurred_on: String,
        /// `out` leaves this book through the clearing account; `in` enters.
        direction: String,
        #[serde(default)]
        description: String,
    },
    /// A chunk of an import. Accounts and categories are created first, then
    /// rows post through the same validators as hand-entered commands. A row
    /// that fails is skipped so the rest of the chunk still lands; the commit
    /// report inspects which transaction ids exist.
    ImportBatch {
        batch_id: String,
        #[serde(default)]
        accounts: Vec<ImportAccountCommand>,
        #[serde(default)]
        categories: Vec<ImportCategoryCommand>,
        rows: Vec<ImportRowCommand>,
    },
    CreatePlan {
        name: String,
        kind: String,
        account_id: String,
        #[serde(default)]
        to_account_id: String,
        #[serde(default)]
        category_id: String,
        amount_minor: i64,
        currency: String,
        #[serde(default)]
        description: String,
        frequency: String,
        #[serde(default = "one")]
        interval: i64,
        start_on: String,
        #[serde(default)]
        end_on: String,
        #[serde(default)]
        auto_post: bool,
    },
    /// Stores a credit card's statement day, due day and grace period. The
    /// statement itself stays derived from the account's postings.
    ConfigureCreditCard {
        account_id: String,
        statement_day: i64,
        due_day: i64,
        #[serde(default)]
        grace_days: i64,
    },
    /// A merchant or bill installment. Merchant installments also post the
    /// purchase on the card; bill installments only repay principal already
    /// posted, so the purchase is never counted twice.
    CreateInstallment {
        name: String,
        /// `merchant` or `bill`.
        installment_kind: String,
        /// The credit card that carries the debt.
        account_id: String,
        /// The account the monthly payment leaves.
        from_account_id: String,
        #[serde(default)]
        category_id: String,
        #[serde(default)]
        fee_category_id: String,
        principal_minor: i64,
        #[serde(default = "one")]
        periods: i64,
        #[serde(default)]
        fee_minor: i64,
        #[serde(default = "spread")]
        fee_mode: String,
        currency: String,
        #[serde(default)]
        purchase_on: String,
        start_on: String,
        #[serde(default)]
        description: String,
        #[serde(default = "default_true")]
        auto_post: bool,
    },
    /// A loan paid back in equal installments (annuity) or equal principal
    /// portions. Each period posts principal as a transfer and interest as an
    /// expense; the loan account stays negative until the principal is repaid.
    CreateLoan {
        name: String,
        /// The loan account that carries the debt.
        account_id: String,
        /// The account the payments leave.
        from_account_id: String,
        /// The interest expense category.
        category_id: String,
        principal_minor: i64,
        currency: String,
        /// Annual rate in basis points (490 = 4.9%).
        annual_rate_bps: i64,
        periods: i64,
        /// `annuity` or `equal_principal`.
        method: String,
        start_on: String,
        #[serde(default)]
        description: String,
        #[serde(default = "default_true")]
        auto_post: bool,
    },
    /// Applies a new annual rate from a period onward; earlier periods keep
    /// the amounts they were posted with.
    ReviseLoanRate {
        plan_id: String,
        /// 1-based first period the new rate applies to.
        from_period: i64,
        annual_rate_bps: i64,
    },
    /// Repays the remaining principal early, charges a penalty/fee, and stops
    /// future periods. Already posted periods stay.
    SettleLoan {
        plan_id: String,
        occurred_on: String,
        #[serde(default)]
        fee_minor: i64,
        #[serde(default)]
        description: String,
    },
    /// A saving plan moves money into a `saving` account on a schedule. The
    /// goal is optional until goals exist; progress always comes from the
    /// account's balance.
    CreateSavingPlan {
        name: String,
        from_account_id: String,
        saving_account_id: String,
        amount_minor: i64,
        currency: String,
        frequency: String,
        #[serde(default = "one")]
        interval: i64,
        start_on: String,
        #[serde(default)]
        end_on: String,
        #[serde(default)]
        goal_id: String,
        #[serde(default)]
        target_minor: i64,
        #[serde(default)]
        target_on: String,
        #[serde(default)]
        description: String,
        #[serde(default = "default_true")]
        auto_post: bool,
    },
    /// A budget for one concrete month, quarter or year. Targets are total,
    /// category or account-group scopes; actuals are derived from postings.
    CreateBudget {
        name: String,
        /// `month`, `quarter` or `year`.
        period: String,
        /// `2026-01`, `2026-Q1` or `2026`.
        period_key: String,
        #[serde(default)]
        rollover: bool,
        #[serde(default = "default_alerts")]
        alert_thresholds: Vec<i64>,
        targets: Vec<BudgetTargetCommand>,
    },
    SetPlanPaused {
        plan_id: String,
        paused: bool,
        on: String,
        /// On resume: false skips the paused days, true leaves them due.
        #[serde(default)]
        catch_up: bool,
    },
    MaterializeOccurrences {
        plan_id: String,
        plan_rev: i64,
        items: Vec<OccurrenceAction>,
    },
    /// Adds a tradable instrument. Identity is ticker + MIC + type, so the
    /// same listing cannot be added twice.
    CreateInstrument {
        ticker: String,
        #[serde(default)]
        mic: String,
        #[serde(default)]
        name: String,
        instrument_type: String,
        currency: String,
        /// Underlying units per instrument unit; options normally use 100.
        #[serde(default = "one")]
        multiplier: i64,
        #[serde(default)]
        underlying_instrument_id: String,
        /// `call` or `put` for options.
        #[serde(default)]
        option_kind: String,
        #[serde(default)]
        strike_minor: i64,
        #[serde(default)]
        expiry_on: String,
        #[serde(default)]
        face_value_minor: i64,
        #[serde(default)]
        coupon_rate_bps: i64,
        #[serde(default)]
        coupon_frequency: i64,
        #[serde(default)]
        maturity_on: String,
        #[serde(default)]
        conversion_instrument_id: String,
        #[serde(default)]
        conversion_ratio_num: i64,
        #[serde(default)]
        conversion_ratio_den: i64,
    },
    /// Buys or sells units in an investment account. Cash stays a separate
    /// bucket from the security postings that derive the holding.
    RecordTrade {
        account_id: String,
        instrument_id: String,
        /// `buy` or `sell`.
        side: String,
        /// Units scaled by 1e8.
        quantity_scaled: i64,
        /// Price per unit scaled by 1e8.
        price_scaled: i64,
        #[serde(default)]
        fee_minor: i64,
        #[serde(default)]
        fee_category_id: String,
        /// Actual final cash total: buy paid including fees, or sell net proceeds after fees.
        #[serde(default)]
        paid_minor: Option<i64>,
        /// Optional quote-crypto leg, with actual units paid or received.
        #[serde(default)]
        settlement: Option<TokenSettlement>,
        /// Optional fee paid in the settlement asset, used by crypto swaps.
        #[serde(default)]
        settlement_fee_quantity_scaled: Option<i64>,
        /// Optional trading-pair price (`base / settlement_quote`) scaled by 1e8.
        #[serde(default)]
        pair_price_scaled: Option<i64>,
        /// Optional external cash account (e.g. bank CNY -> Binance USDT or Alipay -> Fund).
        #[serde(default)]
        cash_account_id: Option<String>,
        /// Optional cash leg currency when different from the asset's currency.
        #[serde(default)]
        cash_currency: Option<String>,
        /// Optional cash amount paid/received in `cash_currency` (positive minor units).
        #[serde(default)]
        cash_amount_minor: Option<i64>,
        occurred_on: String,
        #[serde(default)]
        description: String,
        /// A discount is already off the amounts paid.
        #[serde(flatten)]
        extras: EntryExtras,
    },
    /// Transfers units of an investment asset between two investment accounts
    /// (crypto withdrawal or broker transfer), carrying over cost basis with no realized P/L.
    TransferHolding {
        from_account_id: String,
        to_account_id: String,
        instrument_id: String,
        /// Units leaving `from_account_id`, scaled by 1e8.
        quantity_scaled: i64,
        /// Optional network/transfer fee in units of the same asset, scaled by 1e8.
        #[serde(default)]
        fee_quantity_scaled: i64,
        occurred_on: String,
        #[serde(default)]
        description: String,
        #[serde(flatten)]
        extras: EntryExtras,
    },
    /// Writes a manual price into the shared Book. Automatic quotes use the
    /// local cache instead and never enter this document.
    SetManualPrice {
        instrument_id: String,
        price_scaled: i64,
        currency: String,
        occurred_on: String,
    },
    /// Sets (or clears when `rate_scaled == 0`) the book-wide fiat ratio for
    /// a cryptocurrency ticker (e.g. `1 USDT = 1 USD` or `1 BTC = 80500 USD`).
    SetCryptoFiatRate {
        ticker: String,
        currency: String,
        rate_scaled: i64,
        occurred_on: String,
    },
    /// Records a manual trading-pair price (`base_ticker / quote_ticker`) on a day.
    SetPairPrice {
        base_ticker: String,
        quote_ticker: String,
        price_scaled: i64,
        occurred_on: String,
    },
    /// Reconciles one holding's quantity to `target_quantity_scaled` without
    /// changing the cash bucket (offsets against opening balance).
    SyncPosition {
        account_id: String,
        instrument_id: String,
        target_quantity_scaled: i64,
        cost_price_scaled: i64,
        occurred_on: String,
        #[serde(default)]
        description: String,
    },
    /// Cash dividend, dividend reinvestment or interest on an investment
    /// account. Withholding tax is recorded separately and never enters the
    /// holding's cost basis.
    RecordInvestmentIncome {
        account_id: String,
        #[serde(default)]
        instrument_id: String,
        /// `dividend`, `reinvest` or `interest`.
        kind: String,
        gross_minor: i64,
        #[serde(default)]
        tax_minor: i64,
        /// Reinvestment price per unit; ignored for the other kinds.
        #[serde(default)]
        price_scaled: i64,
        currency: String,
        occurred_on: String,
        #[serde(default)]
        description: String,
    },
    /// A fee or commission charged against the investment cash bucket. Fees
    /// are expenses, not cost basis.
    RecordInvestmentFee {
        account_id: String,
        amount_minor: i64,
        currency: String,
        occurred_on: String,
        #[serde(default)]
        description: String,
    },
    /// Selects the instrument every investment performance card compares
    /// against. An empty id clears the benchmark.
    SetBenchmark {
        #[serde(default)]
        instrument_id: String,
    },
    /// Replaces the investment portfolio's target weights. An empty list
    /// clears them.
    SetAllocationTargets {
        /// `type` (instrument types) or `instrument`.
        dimension: String,
        /// How far a weight may drift before it is out of range.
        tolerance_bps: i64,
        targets: Vec<AllocationTargetInput>,
    },
    /// Puts an instrument in an industry and a region. An empty one clears it.
    SetInstrumentClass {
        instrument_id: String,
        #[serde(default)]
        sector: String,
        #[serde(default)]
        region: String,
    },
    /// Changes an investment account's cost-basis method. When the account
    /// already has trades, `confirm` must be true: the command recomputes the
    /// realized gain/loss of every past sell under the new method.
    SetCostBasis {
        account_id: String,
        /// `wac`, `fifo`, `lifo` or `hifo`.
        method: String,
        #[serde(default)]
        confirm: bool,
    },
    /// A split, bonus issue, rights issue or fund conversion. The command
    /// changes quantities and cost without pretending a market trade happened.
    RecordCorporateAction {
        account_id: String,
        instrument_id: String,
        /// `split`, `bonus`, `rights` or `conversion`.
        kind: String,
        #[serde(default)]
        to_instrument_id: String,
        #[serde(default)]
        ratio_num: i64,
        #[serde(default)]
        ratio_den: i64,
        #[serde(default)]
        quantity_scaled: i64,
        #[serde(default)]
        price_scaled: i64,
        occurred_on: String,
        #[serde(default)]
        description: String,
    },
    /// Expires, exercises or assigns an option position. Exercise is for a
    /// long option; assignment closes a short (written) option.
    RecordOptionAction {
        account_id: String,
        instrument_id: String,
        /// `expire`, `exercise` or `assign`.
        kind: String,
        occurred_on: String,
        #[serde(default)]
        description: String,
    },
    /// Pays a bond coupon, redeems a bond at maturity or converts it to stock.
    RecordBondAction {
        account_id: String,
        instrument_id: String,
        /// `coupon`, `maturity` or `conversion`.
        kind: String,
        occurred_on: String,
        #[serde(default)]
        description: String,
    },
    /// A savings goal. It only links existing assets; no transaction is posted.
    CreateGoal {
        /// `retirement`, `education`, `wedding`, `home`, `car` or `custom`.
        goal_type: String,
        name: String,
        #[serde(default)]
        note: String,
        currency: String,
        target_minor: i64,
        /// `real` (today's purchasing power) or `nominal` (target-date money).
        #[serde(default = "real_mode")]
        amount_mode: String,
        target_on: String,
        #[serde(default)]
        linked_account_ids: Vec<String>,
        #[serde(default)]
        linked_group_ids: Vec<String>,
        #[serde(default)]
        linked_saving_plan_ids: Vec<String>,
        #[serde(default)]
        monthly_contribution_minor: i64,
        #[serde(default = "default_expected_return")]
        expected_return_bps: i64,
        #[serde(default = "default_inflation")]
        inflation_bps: i64,
    },
    /// Moves a goal between active, completed and archived.
    SetGoalStatus {
        goal_id: String,
        /// `active`, `completed` or `archived`.
        status: String,
        #[serde(default)]
        occurred_on: String,
    },
    /// Removes the goal only; linked accounts and plans stay untouched.
    DeleteGoal {
        goal_id: String,
    },
    /// Creates or replaces the FIRE plan embedded in a retirement goal.
    SaveFirePlan {
        goal_id: String,
        birth_year: i64,
        retirement_age: i64,
        end_age: i64,
        retirement_spending_minor: i64,
        #[serde(default)]
        current_spending_minor: i64,
        #[serde(default = "default_expected_return")]
        expected_return_bps: i64,
        #[serde(default = "default_inflation")]
        inflation_bps: i64,
        #[serde(default = "default_fire_volatility")]
        volatility_bps: i64,
        #[serde(default = "default_fire_fee")]
        fee_bps: i64,
        #[serde(default = "default_fire_tax")]
        effective_tax_bps: i64,
        #[serde(default = "default_fire_withdrawal")]
        withdrawal_bps: i64,
        #[serde(default = "default_fire_lean")]
        lean_percent: i64,
        #[serde(default = "default_fire_fat")]
        fat_percent: i64,
        #[serde(default)]
        income_streams: Vec<FireStreamInput>,
    },
}

/// One income stream as the UI submits it. Ids and names of blank streams are
/// filled in by the handler so the stored plan is self-describing.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub(super) struct FireStreamInput {
    #[serde(default)]
    pub(super) id: String,
    #[serde(default)]
    pub(super) name: String,
    /// `pension`, `rental`, `part_time`, `annuity` or `other`.
    pub(super) stream_type: String,
    pub(super) annual_amount_minor: i64,
    pub(super) start_age: i64,
    #[serde(default)]
    pub(super) end_age: i64,
    #[serde(default = "default_true")]
    pub(super) inflation_adjusted: bool,
    #[serde(default)]
    pub(super) taxable: bool,
}

pub(super) fn one() -> i64 {
    1
}

pub(super) fn spread() -> String {
    "spread".into()
}

fn default_true() -> bool {
    true
}

fn default_alerts() -> Vec<i64> {
    vec![80, 100]
}

fn default_fire_volatility() -> i64 {
    1_500
}

fn default_fire_fee() -> i64 {
    30
}

fn default_fire_tax() -> i64 {
    1_500
}

fn default_fire_withdrawal() -> i64 {
    400
}

fn default_fire_lean() -> i64 {
    70
}

fn default_fire_fat() -> i64 {
    200
}

fn real_mode() -> String {
    "real".into()
}

fn default_expected_return() -> i64 {
    600
}

fn default_inflation() -> i64 {
    250
}

/// One target inside a `create_budget` command.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub(super) struct BudgetTargetCommand {
    /// `total`, `category` or `group`.
    pub(super) scope: String,
    #[serde(default)]
    pub(super) target_id: String,
    pub(super) amount_minor: i64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub(super) struct OccurrenceAction {
    pub(super) scheduled_on: String,
    /// `post` or `skip`.
    pub(super) action: String,
}

impl CommandPayload {
    fn check_account_currencies(&self, book: &LoroMap) -> Result<(), String> {
        let check = |id: &str, code: &str| check_posting_currency(book, id, code);
        match self {
            Self::CreateAccount { kind, subtype, currency_settings, .. } => {
                if currency_settings.as_ref().is_some_and(|s| s.multi_currency)
                    && !supports_multi_currency(kind, subtype.trim())
                {
                    return Err("this account type holds one currency".into());
                }
            }
            Self::UpdateAccount { account_id, currency_settings: Some(settings), .. }
                if settings.multi_currency =>
            {
                if !account_supports_multi_currency(&account_map(book, account_id)?) {
                    return Err("this account type holds one currency".into());
                }
            }
            Self::AdjustBalance { account_id, currency, .. }
            | Self::PostIncome { account_id, currency, .. }
            | Self::PostExpense { account_id, currency, .. }
            | Self::PostOpening { account_id, currency, .. }
            | Self::PostValuation { account_id, currency, .. }
            | Self::PostRefund { account_id, currency, .. }
            | Self::PostReimbursement { account_id, currency, .. }
            | Self::PostCrossBookTransfer { account_id, currency, .. }
            | Self::RecordInvestmentIncome { account_id, currency, .. }
            | Self::RecordInvestmentFee { account_id, currency, .. } => check(account_id, currency)?,
            Self::PostTransfer {
                from_account_id, to_account_id, currency, to_currency, fee_minor, fee_currency, ..
            } => {
                check(from_account_id, currency)?;
                let incoming = to_currency.trim();
                check(to_account_id, if incoming.is_empty() { currency } else { incoming })?;
                if *fee_minor > 0 && !fee_currency.trim().is_empty() {
                    check(from_account_id, fee_currency.trim())?;
                }
            }
            Self::CreatePlan { account_id, to_account_id, currency, kind, .. } => {
                check(account_id, currency)?;
                if kind == "transfer" {
                    check(to_account_id, currency)?;
                }
            }
            Self::MaterializeOccurrences { plan_id, items, .. } => {
                if items.iter().any(|item| item.action == "post") {
                    check_plan_currencies(book, &plan_map(book, plan_id)?)?;
                }
            }
            Self::SettleLoan { plan_id, .. } => {
                check_plan_currencies(book, &plan_map(book, plan_id)?)?;
            }
            Self::ImportBatch { rows, .. } => {
                // New accounts are created by the import itself. Existing
                // targets must accept both sides before a chunk is applied.
                for row in rows {
                    if account_map(book, &row.account_id).is_ok() {
                        check(&row.account_id, &row.currency)?;
                    }
                    if !row.to_account_id.is_empty() && account_map(book, &row.to_account_id).is_ok() {
                        let code = row.to_currency.trim();
                        check(&row.to_account_id, if code.is_empty() { &row.currency } else { code })?;
                    }
                }
            }
            Self::CreateLoan { account_id, from_account_id, currency, .. }
            | Self::CreateInstallment { account_id, from_account_id, currency, .. }
            | Self::CreateSavingPlan { saving_account_id: account_id, from_account_id, currency, .. } => {
                check(account_id, currency)?;
                check(from_account_id, currency)?;
            }
            Self::RecordTrade {
                account_id,
                instrument_id,
                settlement,
                cash_account_id,
                cash_currency,
                ..
            } => {
                if settlement.is_none() {
                    let instrument = instrument_map(book, instrument_id)?;
                    let inst_currency = if map_string(&instrument, "instrument_type").as_deref()
                        == Some("crypto")
                    {
                        book_base_currency(book)
                    } else {
                        map_string(&instrument, "currency")
                            .filter(|currency| !currency.trim().is_empty())
                            .unwrap_or_else(|| BASE_CURRENCY.into())
                    };
                    let cash_acct = cash_account_id
                        .as_deref()
                        .filter(|value| !value.trim().is_empty())
                        .unwrap_or(account_id.as_str());
                    let cash_curr = cash_currency
                        .as_deref()
                        .filter(|value| !value.trim().is_empty())
                        .unwrap_or(inst_currency.as_str());
                    check(cash_acct, cash_curr)?;
                }
            }
            Self::RecordCorporateAction { account_id, instrument_id, .. }
            | Self::RecordOptionAction { account_id, instrument_id, .. }
            | Self::RecordBondAction { account_id, instrument_id, .. } => {
                let instrument = instrument_map(book, instrument_id)?;
                let currency = map_string(&instrument, "currency").unwrap_or_else(|| BASE_CURRENCY.into());
                check(account_id, &currency)?;
            }
            _ => {}
        }
        Ok(())
    }

    pub(super) fn kind(&self) -> &'static str {
        match self {
            Self::CreateAccount { .. } => "create_account",
            Self::PostOpening { .. } => "post_opening",
            Self::AdjustBalance { .. } => "adjust_balance",
            Self::PostExpense { .. } => "post_expense",
            Self::PostIncome { .. } => "post_income",
            Self::PostTransfer { .. } => "post_transfer",
            Self::PostRefund { .. } => "post_refund",
            Self::PostReimbursement { .. } => "post_reimbursement",
            Self::ReverseTransaction { .. } => "reverse_transaction",
            Self::UpdateTransaction { .. } => "update_transaction",
            Self::CreateCategory { .. } => "create_category",
            Self::AddCurrency { .. } => "add_currency",
            Self::UpdateCategory { .. } => "update_category",
            Self::BulkUpdateTransactions { .. } => "bulk_update_transactions",
            Self::BulkReverseTransactions { .. } => "bulk_reverse_transactions",
            Self::SetFxRate { .. } => "set_fx_rate",
            Self::CreateAccountGroup { .. } => "create_account_group",
            Self::UpdateAccount { .. } => "update_account",
            Self::PostValuation { .. } => "post_valuation",
            Self::PostCrossBookTransfer { .. } => "post_cross_book_transfer",
            Self::ImportBatch { .. } => "import_batch",
            Self::CreatePlan { .. } => "create_plan",
            Self::ConfigureCreditCard { .. } => "configure_credit_card",
            Self::CreateInstallment { .. } => "create_installment",
            Self::CreateLoan { .. } => "create_loan",
            Self::ReviseLoanRate { .. } => "revise_loan_rate",
            Self::SettleLoan { .. } => "settle_loan",
            Self::CreateSavingPlan { .. } => "create_saving_plan",
            Self::CreateBudget { .. } => "create_budget",
            Self::SetPlanPaused { .. } => "set_plan_paused",
            Self::MaterializeOccurrences { .. } => "materialize_occurrences",
            Self::CreateInstrument { .. } => "create_instrument",
            Self::RecordTrade { .. } => "record_trade",
            Self::TransferHolding { .. } => "transfer_holding",
            Self::SetManualPrice { .. } => "set_manual_price",
            Self::SetCryptoFiatRate { .. } => "set_crypto_fiat_rate",
            Self::SetPairPrice { .. } => "set_pair_price",
            Self::SyncPosition { .. } => "sync_position",
            Self::RecordInvestmentIncome { .. } => "record_investment_income",
            Self::RecordInvestmentFee { .. } => "record_investment_fee",
            Self::SetBenchmark { .. } => "set_benchmark",
            Self::SetAllocationTargets { .. } => "set_allocation_targets",
            Self::SetInstrumentClass { .. } => "set_instrument_class",
            Self::SetCostBasis { .. } => "set_cost_basis",
            Self::RecordCorporateAction { .. } => "record_corporate_action",
            Self::RecordOptionAction { .. } => "record_option_action",
            Self::RecordBondAction { .. } => "record_bond_action",
            Self::CreateGoal { .. } => "create_goal",
            Self::SetGoalStatus { .. } => "set_goal_status",
            Self::DeleteGoal { .. } => "delete_goal",
            Self::SaveFirePlan { .. } => "save_fire_plan",
        }
    }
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
