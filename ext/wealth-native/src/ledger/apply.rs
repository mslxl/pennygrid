//! Applying a verified command to the Book: each one to the area it is for.

use super::*;

impl CommandPayload {
    /// Writes what the command says. The match stays whole, so the compiler
    /// names a command that no area takes.
    pub(super) fn apply(&self, book: &LoroMap, command: &CommandEnvelope) -> Result<(), String> {
        match self {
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
            } => create_account(
                book,
                &format!("acc-{}", command.command_id),
                NewAccount {
                    name,
                    kind,
                    currency,
                    group_id,
                    institution,
                    website,
                    currency_settings: currency_settings.as_ref(),
                    subtype,
                    tax_treatment,
                    display_crypto,
                },
            )?,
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
                let first = account_bucket_balances(book, account_id).is_empty();
                let (category, default) = if first { ("cat-opening", "期初余额") } else { ("cat-balance-adjust", "余额校正") };
                post_adjustment(
                    book,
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
                book,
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
                book,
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
                book,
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
                extras.validate(book, "transfer", currency)?;
                if extras.discount_minor > 0 && extras.discount_minor >= *amount_minor {
                    return Err("the discount must be less than the amount".into());
                }
                post_transfer(
                    book,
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
                post_transfer_fee(book, &tx_id, from_account_id, *fee_minor, fee_currency)?;
                post_transfer_discount(book, &tx_id, *amount_minor, currency, extras.discount_minor)?;
                extras.write(&transaction_map(book, &tx_id)?)?;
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
                book,
                &command.command_id,
                &command.issued_at,
                "refund",
                account_id,
                expense_id,
                *amount_minor,
                currency,
                0,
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
                book,
                &command.command_id,
                &command.issued_at,
                "reimbursement",
                account_id,
                expense_id,
                *amount_minor,
                currency,
                0,
                occurred_on,
                description,
            )?,
            CommandPayload::CloseReimbursements { transaction_ids } => close_reimbursements(book, transaction_ids)?,
            CommandPayload::ReimburseExpenses {
                account_id,
                currency,
                occurred_on,
                occurred_time,
                items,
                close_rest,
            } => reimburse_expenses(
                book,
                &command.command_id,
                &command.issued_at,
                account_id,
                currency,
                occurred_on,
                occurred_time,
                items,
                *close_rest,
            )?,
            CommandPayload::ReverseTransaction {
                transaction_id,
                occurred_on,
                description,
            } => reverse_transaction(
                book,
                &format!("tx-{}", command.command_id),
                &command.issued_at,
                transaction_id,
                occurred_on,
                description,
            )?,
            CommandPayload::UpdateTransaction {
                transaction_id,
                reimbursable,
                exclude_from_income_expense,
                exclude_from_budget,
                amount_minor,
                category_id,
                occurred_on,
                description,
                payee,
                event_id,
                ..
            } => {
                if let Some(reimbursable) = reimbursable {
                    set_reimbursable(book, transaction_id, *reimbursable)?;
                }
                let excludes = exclude_from_income_expense.is_some() || exclude_from_budget.is_some();
                if excludes {
                    set_exclusions(book, transaction_id, *exclude_from_income_expense, *exclude_from_budget)?;
                }
                if amount_minor.is_some()
                    || category_id.is_some()
                    || occurred_on.is_some()
                    || description.is_some()
                    || payee.is_some()
                    || event_id.is_some()
                    || (reimbursable.is_none() && !excludes)
                {
                    update_transaction(
                        book,
                        transaction_id,
                        *amount_minor,
                        category_id.as_deref(),
                        occurred_on.as_deref(),
                        description.as_deref(),
                        payee.as_deref(),
                        event_id.as_deref(),
                    )?
                }
            }
            CommandPayload::CreateCategory {
                name,
                kind,
                parent_id,
                icon,
                color,
            } => create_category(book, &command.command_id, name, kind, parent_id, icon, color)?,
            CommandPayload::AddCurrency { code } => add_currency(book, code)?,
            CommandPayload::UpdateCategory {
                category_id,
                name,
                icon,
                color,
                archived,
            } => update_category(
                book,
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
                payee,
                event_id,
            } => bulk_update_transactions(
                book,
                transaction_ids,
                category_id.as_deref(),
                occurred_on.as_deref(),
                description.as_deref(),
                payee.as_deref(),
                event_id.as_deref(),
            )?,
            CommandPayload::RenamePayee { from, to } => rename_payee(book, from, to)?,
            CommandPayload::CreateEvent { name, start_on, end_on } => {
                create_event(book, &command.command_id, name, start_on, end_on)?
            }
            CommandPayload::UpdateEvent { event_id, name, start_on, end_on, archived } => {
                update_event(book, event_id, name, start_on, end_on, *archived)?
            }
            CommandPayload::CreatePortfolio { name, account_ids } => {
                create_portfolio(book, &command.command_id, name, account_ids)?
            }
            CommandPayload::UpdatePortfolio { portfolio_id, name, account_ids } => {
                update_portfolio(book, portfolio_id, name, account_ids)?
            }
            CommandPayload::DeletePortfolio { portfolio_id } => delete_portfolio(book, portfolio_id)?,
            CommandPayload::BulkReverseTransactions {
                transaction_ids,
                occurred_on,
                description,
            } => bulk_reverse_transactions(
                book,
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
                book,
                &command.issued_at,
                from_currency,
                to_currency,
                *rate_scaled,
                occurred_on,
            )?,
            CommandPayload::CreateAccountGroup { name } => create_account_group(book, &command.command_id, name)?,
            CommandPayload::UpdateAccount {
                account_id,
                group_id,
                hidden,
                outside_net_worth,
                archived,
                tax_treatment,
                display_crypto,
                currency_settings,
            } => {
                let account = account_map(book, account_id)?;
                if let Some(treatment) = tax_treatment {
                    check_tax_treatment(
                        &map_string(&account, "subtype").unwrap_or_default(),
                        treatment,
                    )?;
                }
                update_account(book, account_id, group_id.as_deref(), *hidden, *archived)?;
                if let Some(outside) = outside_net_worth {
                    set_outside_net_worth(book, account_id, *outside)?;
                }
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
                    write_account_currencies(book, account_id, settings)?;
                }
            }
            CommandPayload::PostValuation {
                account_id,
                amount_minor,
                currency,
                occurred_on,
                description,
            } => post_valuation(
                book,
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
                book,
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
                book,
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
                payee,
            } => create_plan(
                book,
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
                    payee,
                },
            )?,
            CommandPayload::ConfigureCreditCard {
                account_id,
                statement_day,
                due_day,
                grace_days,
            } => configure_credit_card(book, account_id, *statement_day, *due_day, *grace_days)?,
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
                book,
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
                book,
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
            } => revise_loan_rate(book, plan_id, *from_period, *annual_rate_bps)?,
            CommandPayload::SettleLoan {
                plan_id,
                occurred_on,
                fee_minor,
                description,
            } => settle_loan(book, plan_id, occurred_on, *fee_minor, description)?,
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
                book,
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
                book,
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
                book,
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
            } => set_goal_status(book, goal_id, status, occurred_on)?,
            CommandPayload::DeleteGoal { goal_id } => delete_goal(book, goal_id)?,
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
                book,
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
            } => set_plan_paused(book, plan_id, *paused, on, *catch_up)?,
            CommandPayload::MaterializeOccurrences {
                plan_id,
                plan_rev,
                items,
            } => materialize_occurrences(book, &command.device_id, plan_id, *plan_rev, items)?,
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
                    book,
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
                extras.validate(book, if purchase { "purchase" } else { "trade" }, "")?;
                record_trade(
                book,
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
                extras.write(&transaction_map(book, &format!("tx-{}", command.command_id))?)?;
            }
            CommandPayload::TransferHolding {
                from_account_id,
                to_account_id,
                instrument_id,
                quantity_scaled,
                fee_quantity_scaled,
                cost_minor,
                occurred_on,
                description,
                extras,
            } => {
                extras.validate(book, "holding", "")?;
                transfer_holding(
                    book,
                    &command.command_id,
                    &command.issued_at,
                    from_account_id,
                    to_account_id,
                    instrument_id,
                    *quantity_scaled,
                    *fee_quantity_scaled,
                    *cost_minor,
                    occurred_on,
                    description,
                )?;
                extras.write(&transaction_map(book, &format!("tx-{}", command.command_id))?)?;
            }
            CommandPayload::SetManualPrice {
                instrument_id,
                price_scaled,
                currency,
                occurred_on,
            } => set_manual_price(book, instrument_id, *price_scaled, currency, occurred_on)?,
            CommandPayload::SetCryptoFiatRate {
                ticker,
                currency,
                rate_scaled,
                occurred_on,
            } => set_crypto_fiat_rate(book, ticker, currency, *rate_scaled, occurred_on)?,
            CommandPayload::SetPairPrice {
                base_ticker,
                quote_ticker,
                price_scaled,
                occurred_on,
            } => set_pair_price(book, base_ticker, quote_ticker, *price_scaled, occurred_on)?,
            CommandPayload::SyncPosition {
                account_id,
                instrument_id,
                target_quantity_scaled,
                cost_price_scaled,
                occurred_on,
                description,
            } => sync_position(
                book,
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
                quantity_scaled,
                tax_minor,
                price_scaled,
                currency,
                occurred_on,
                description,
                extras,
            } => {
                extras.validate(book, "holding", "")?;
                record_investment_income(
                    book,
                    &command.command_id,
                    &command.issued_at,
                    account_id,
                    instrument_id,
                    kind,
                    *gross_minor,
                    *tax_minor,
                    *price_scaled,
                    *quantity_scaled,
                    currency,
                    occurred_on,
                    description,
                )?;
                extras.write(&transaction_map(book, &format!("tx-{}", command.command_id))?)?;
            }
            CommandPayload::RecordInvestmentFee {
                account_id,
                amount_minor,
                currency,
                instrument_id,
                quantity_scaled,
                category_id,
                occurred_on,
                description,
                extras,
            } => {
                extras.validate(book, "holding", "")?;
                record_investment_fee(
                    book,
                    &command.command_id,
                    &command.issued_at,
                    account_id,
                    *amount_minor,
                    currency,
                    (!instrument_id.is_empty()).then_some((instrument_id.as_str(), *quantity_scaled)),
                    category_id,
                    occurred_on,
                    description,
                )?;
                extras.write(&transaction_map(book, &format!("tx-{}", command.command_id))?)?;
            }
            CommandPayload::SetBenchmark { instrument_id } => set_benchmark(book, instrument_id)?,
            CommandPayload::SetAllocationTargets {
                dimension,
                tolerance_bps,
                targets,
            } => set_allocation_targets(book, dimension, *tolerance_bps, targets)?,
            CommandPayload::SetInstrumentClass {
                instrument_id,
                sector,
                region,
            } => set_instrument_class(book, instrument_id, sector, region)?,
            CommandPayload::SetCostBasis {
                account_id,
                method,
                confirm,
            } => set_cost_basis(book, account_id, method, *confirm)?,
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
                book,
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
                book,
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
                book,
                &command.command_id,
                &command.issued_at,
                account_id,
                instrument_id,
                kind,
                occurred_on,
                description,
            )?,
        }
        self.apply_occurred_time(book, command)
    }

    /// The time of day of an entry, which is kept apart from its date.
    fn apply_occurred_time(&self, book: &LoroMap, command: &CommandEnvelope) -> Result<(), String> {
        match self {
            CommandPayload::PostExpense { occurred_time, .. }
            | CommandPayload::PostIncome { occurred_time, .. }
            | CommandPayload::PostTransfer { occurred_time, .. }
            | CommandPayload::PostRefund { occurred_time, .. }
            | CommandPayload::PostReimbursement { occurred_time, .. } => {
                if !occurred_time.trim().is_empty() {
                    set_occurred_time(book, &format!("tx-{}", command.command_id), occurred_time)?;
                }
            }
            CommandPayload::UpdateTransaction {
                transaction_id,
                occurred_time: Some(occurred_time),
                ..
            } => set_occurred_time(book, transaction_id, occurred_time)?,
            _ => {}
        }
        Ok(())
    }
}
