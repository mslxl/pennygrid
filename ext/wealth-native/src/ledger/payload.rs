//! What each command carries, as it is signed.

use super::*;

/// One account an import needs before its rows can post.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub(super) struct ImportAccountCommand {
    pub(super) id: String,
    pub(super) name: String,
    pub(super) kind: String,
    pub(super) subtype: String,
    pub(super) currency: String,
    /// Currencies in the import in addition to the primary currency.
    pub(super) currencies: Vec<String>,
    /// The source accounts it takes, each with the coin it keeps (or empty).
    #[serde(default)]
    pub(super) sources: BTreeMap<String, String>,
    #[serde(default)]
    pub(super) outside_net_worth: bool,
}

/// One category an import needs before its rows can post.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub(super) struct ImportCategoryCommand {
    pub(super) id: String,
    pub(super) name: String,
    pub(super) kind: String,
    #[serde(default)]
    pub(super) parent_id: String,
}

/// The coin side of an import row.
#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(default)]
pub(super) struct ImportCoinTrade {
    pub(super) ticker: String,
    pub(super) quantity_scaled: i64,
    /// One coin in the book's currency.
    pub(super) price_scaled: i64,
    /// What changed hands, in the book's currency.
    pub(super) value_minor: i64,
    /// The coin given for it in a swap.
    pub(super) sold_ticker: String,
    pub(super) sold_quantity_scaled: i64,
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
#[derive(Debug, Clone, Default, Deserialize, Serialize)]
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
    #[serde(default)]
    pub(super) payee: String,
    /// `HH:MM`, or empty.
    #[serde(default)]
    pub(super) occurred_time: String,
    /// The price as the receipt shows it, when it was paid in another currency.
    #[serde(default)]
    pub(super) price_minor: i64,
    #[serde(default)]
    pub(super) price_currency: String,
    /// A transfer's fee, paid by the source account on top.
    #[serde(default)]
    pub(super) fee_minor: i64,
    #[serde(default)]
    pub(super) reimbursable: bool,
    /// For a reimbursement in another currency: how much of the expense it covers.
    #[serde(default)]
    pub(super) covers_minor: i64,
    /// Nothing more comes back for the expense of this recovery.
    #[serde(default)]
    pub(super) closes: bool,
    #[serde(default)]
    pub(super) coin: ImportCoinTrade,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub(super) enum CommandPayload {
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
    /// Money received for one or more expenses, in one account.
    ReimburseExpenses {
        account_id: String,
        currency: String,
        occurred_on: String,
        #[serde(default)]
        occurred_time: String,
        items: Vec<ReimbursedExpense>,
        /// Nothing more is expected for what stays open.
        #[serde(default)]
        close_rest: bool,
    },
    /// Expenses that were not approved: no more is expected for them.
    CloseReimbursements {
        transaction_ids: Vec<String>,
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
        exclude_from_income_expense: Option<bool>,
        #[serde(default)]
        exclude_from_budget: Option<bool>,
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
        #[serde(default)]
        payee: Option<String>,
        /// An event's id, or empty to take it out of its event.
        #[serde(default)]
        event_id: Option<String>,
    },
    /// Edits the same category, date, note, payee or event on several expense/income rows.
    /// Each row keeps its previous values in the document history.
    BulkUpdateTransactions {
        transaction_ids: Vec<String>,
        #[serde(default)]
        category_id: Option<String>,
        #[serde(default)]
        occurred_on: Option<String>,
        #[serde(default)]
        description: Option<String>,
        #[serde(default)]
        payee: Option<String>,
        /// An event's id, or empty to take it out of its event.
        #[serde(default)]
        event_id: Option<String>,
    },
    /// Renames a payee everywhere; a name already in use merges the two, an
    /// empty one removes the payee.
    RenamePayee {
        from: String,
        #[serde(default)]
        to: String,
    },
    CreateEvent {
        name: String,
        /// `YYYY-MM-DD`, or empty for no fixed day.
        #[serde(default)]
        start_on: String,
        #[serde(default)]
        end_on: String,
    },
    UpdateEvent {
        event_id: String,
        name: String,
        #[serde(default)]
        start_on: String,
        #[serde(default)]
        end_on: String,
        /// No longer offered; its entries keep it.
        #[serde(default)]
        archived: bool,
    },
    /// Names a set of investment accounts to look at together.
    CreatePortfolio {
        name: String,
        account_ids: Vec<String>,
    },
    UpdatePortfolio {
        portfolio_id: String,
        name: String,
        account_ids: Vec<String>,
    },
    DeletePortfolio {
        portfolio_id: String,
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
        outside_net_worth: Option<bool>,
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
        /// Who each entry pays, or who pays it; empty when not said.
        #[serde(default)]
        payee: String,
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
    /// One side may be the account of entries that name none: units that come
    /// from or go to a place the book does not keep.
    TransferHolding {
        from_account_id: String,
        to_account_id: String,
        instrument_id: String,
        /// Units leaving `from_account_id`, scaled by 1e8.
        quantity_scaled: i64,
        /// Optional network/transfer fee in units of the same asset, scaled by 1e8.
        #[serde(default)]
        fee_quantity_scaled: i64,
        /// What the units cost, when they come from no account.
        #[serde(default)]
        cost_minor: i64,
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
        /// `dividend`, `reinvest`, `interest`, or `reward` for interest and
        /// gifts that come as units of the instrument.
        kind: String,
        gross_minor: i64,
        /// The units received, when they are known and not worked out from a price.
        #[serde(default)]
        quantity_scaled: i64,
        #[serde(default)]
        tax_minor: i64,
        /// Reinvestment price per unit; ignored for the other kinds.
        #[serde(default)]
        price_scaled: i64,
        currency: String,
        occurred_on: String,
        #[serde(default)]
        description: String,
        #[serde(flatten)]
        extras: EntryExtras,
    },
    /// A fee or commission charged against the investment cash bucket, or any
    /// expense paid in units of a holding, which are then sold at
    /// `amount_minor`. Fees are expenses, not cost basis.
    RecordInvestmentFee {
        account_id: String,
        amount_minor: i64,
        currency: String,
        #[serde(default)]
        instrument_id: String,
        /// The units paid with, scaled by 1e8.
        #[serde(default)]
        quantity_scaled: i64,
        /// What it was for; empty: an investment fee.
        #[serde(default)]
        category_id: String,
        occurred_on: String,
        #[serde(default)]
        description: String,
        #[serde(flatten)]
        extras: EntryExtras,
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

/// What was received for one expense.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub(super) struct ReimbursedExpense {
    pub(super) expense_id: String,
    pub(super) amount_minor: i64,
    /// The part of the expense this covers, in the expense's currency; only
    /// for money received in another one.
    #[serde(default)]
    pub(super) covers_minor: i64,
    #[serde(default)]
    pub(super) description: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub(super) struct OccurrenceAction {
    pub(super) scheduled_on: String,
    /// `post` or `skip`.
    pub(super) action: String,
}

impl CommandPayload {
    pub(super) fn check_account_currencies(&self, book: &LoroMap) -> Result<(), String> {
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
            | Self::ReimburseExpenses { account_id, currency, .. }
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
                    let incoming = row.to_currency.trim();
                    let incoming = if incoming.is_empty() { &row.currency } else { incoming };
                    // Money is on one side of a coin trade only.
                    let sides: &[(&str, &str)] = match row.kind.as_str() {
                        "coin_buy" => &[(&row.account_id, &row.currency)],
                        "coin_sell" => &[(&row.to_account_id, &row.currency)],
                        "coin_swap" | "coin_move" | "coin_set" => &[],
                        _ => &[(&row.account_id, &row.currency), (&row.to_account_id, incoming)],
                    };
                    for (account, code) in sides {
                        if account_map(book, account).is_ok() {
                            check(account, code)?;
                        }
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
            Self::ReimburseExpenses { .. } => "reimburse_expenses",
            Self::CloseReimbursements { .. } => "close_reimbursements",
            Self::ReverseTransaction { .. } => "reverse_transaction",
            Self::UpdateTransaction { .. } => "update_transaction",
            Self::CreateCategory { .. } => "create_category",
            Self::AddCurrency { .. } => "add_currency",
            Self::UpdateCategory { .. } => "update_category",
            Self::BulkUpdateTransactions { .. } => "bulk_update_transactions",
            Self::BulkReverseTransactions { .. } => "bulk_reverse_transactions",
            Self::RenamePayee { .. } => "rename_payee",
            Self::CreateEvent { .. } => "create_event",
            Self::UpdateEvent { .. } => "update_event",
            Self::CreatePortfolio { .. } => "create_portfolio",
            Self::UpdatePortfolio { .. } => "update_portfolio",
            Self::DeletePortfolio { .. } => "delete_portfolio",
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
