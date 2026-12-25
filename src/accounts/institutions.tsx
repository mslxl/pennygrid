import { Text, View } from "nsh";
import { t } from "nsh/i18n";
import { AccountBadge, findBank, searchBanks } from "../ui/pickers";
import { Chip } from "../ui/ui";

const brokers = ["IBKR", "Charles Schwab", "Charles Schwab Global Account", "Alpaca", "富途牛牛", "Fidelity Investments", "Robinhood", "Firstrade", "E*TRADE"];
const groups: Record<string, string[]> = {
  brokers,
  exchanges: ["Binance", "Coinbase", "OKX", "Kraken", "Bybit"],
  wallets: ["MetaMask", "imToken", "Bitget Wallet", "SafePal", "Ledger", "Trezor", "Trust Wallet", "Phantom"],
  funds: ["支付宝", "天天基金", "腾讯理财通", "京东金融"],
  pensions: ["401(k)", "IRA", "Roth IRA", "ISA", "个人养老金"],
  futures: ["IBKR", "中信期货", "国泰君安期货", "永安期货"],
  insurance: ["AIA", "中国人寿", "平安人寿", "太平洋人寿"],
};
const sections: Record<string, string[]> = {
  investment: ["brokers"],
  crypto: ["exchanges", "wallets"],
  fund: ["funds", "banks", "brokers"],
  retirement: ["pensions", "brokers", "banks"],
  saving: ["banks", "brokers"],
  gold: ["banks", "funds", "brokers"],
  futures: ["futures"],
  "invest-other": ["insurance", "banks", "funds"],
};

export interface AccountCurrencyDefault {
  primary: string;
  currencies?: string[];
}

export type MultiCurrencyAvailability = "none" | "optional" | "default";
export type AccountSyncKind = "manual" | "alpaca" | "ibkr-flex";

export interface InstitutionCapability {
  primary: string;
  currencies?: string[];
  multiCurrency: MultiCurrencyAvailability;
  assetTypes?: string[];
  /** What the assets it trades are quoted in, when that is more than the
   * currencies the account holds. */
  assetCurrencies?: string[];
  accountSync: AccountSyncKind;
  publicCatalog?: string;
}

const INVESTMENT_ASSETS = ["stock", "etf", "option", "bond", "fund"];

/**
 * Product capabilities are kept in one table so account creation, asset
 * picking, currency settings and account-sync status use the same rules.
 * `optional` means the product can hold separate currencies after the user
 * enables that feature. It does not make a newly created account multi-currency.
 */
const INSTITUTION_CAPABILITIES: Record<string, InstitutionCapability> = {
  IBKR: {
    primary: "USD",
    currencies: ["USD", "EUR", "GBP", "HKD", "JPY", "AUD", "CAD", "SGD", "CHF", "CNY"],
    multiCurrency: "default",
    assetTypes: [...INVESTMENT_ASSETS],
    accountSync: "ibkr-flex",
  },
  "Charles Schwab": {
    primary: "USD",
    multiCurrency: "none",
    assetTypes: [...INVESTMENT_ASSETS],
    accountSync: "manual",
  },
  "Charles Schwab Global Account": {
    primary: "USD",
    currencies: ["USD", "AUD", "CAD", "EUR", "GBP", "HKD", "JPY", "NOK"],
    multiCurrency: "default",
    assetTypes: [...INVESTMENT_ASSETS],
    accountSync: "manual",
  },
  Alpaca: {
    primary: "USD",
    multiCurrency: "none",
    assetTypes: [...INVESTMENT_ASSETS, "crypto"],
    accountSync: "alpaca",
  },
  "富途牛牛": {
    primary: "HKD",
    currencies: ["HKD", "USD", "CNY"],
    multiCurrency: "default",
    assetTypes: [...INVESTMENT_ASSETS],
    accountSync: "manual",
  },
  "Fidelity Investments": {
    primary: "USD",
    multiCurrency: "none",
    assetTypes: [...INVESTMENT_ASSETS],
    accountSync: "manual",
  },
  Robinhood: {
    primary: "USD",
    multiCurrency: "none",
    assetTypes: ["stock", "etf", "option", "crypto"],
    accountSync: "manual",
  },
  Firstrade: {
    primary: "USD",
    multiCurrency: "none",
    assetTypes: [...INVESTMENT_ASSETS],
    accountSync: "manual",
  },
  "E*TRADE": {
    primary: "USD",
    multiCurrency: "none",
    assetTypes: [...INVESTMENT_ASSETS],
    accountSync: "manual",
  },
  "401(k)": { primary: "USD", multiCurrency: "none", assetTypes: ["stock", "etf", "fund", "bond"], accountSync: "manual" },
  IRA: { primary: "USD", multiCurrency: "none", assetTypes: ["stock", "etf", "fund", "bond"], accountSync: "manual" },
  "Roth IRA": { primary: "USD", multiCurrency: "none", assetTypes: ["stock", "etf", "fund", "bond"], accountSync: "manual" },
  ISA: { primary: "GBP", assetCurrencies: ["GBP", "USD", "EUR"], multiCurrency: "none", assetTypes: ["stock", "etf", "fund", "bond"], accountSync: "manual" },
  AIA: { primary: "HKD", multiCurrency: "none", assetTypes: ["fund", "bond"], accountSync: "manual" },
  "个人养老金": { primary: "CNY", multiCurrency: "none", assetTypes: ["fund", "bond"], accountSync: "manual" },
  "支付宝": { primary: "CNY", multiCurrency: "none", assetTypes: ["fund", "etf", "metal_g"], accountSync: "manual" },
  "天天基金": { primary: "CNY", multiCurrency: "none", assetTypes: ["fund", "etf", "metal_g"], accountSync: "manual" },
  "腾讯理财通": { primary: "CNY", multiCurrency: "none", assetTypes: ["fund", "etf", "metal_g"], accountSync: "manual" },
  "京东金融": { primary: "CNY", multiCurrency: "none", assetTypes: ["fund", "etf", "metal_g"], accountSync: "manual" },
  "中信期货": { primary: "CNY", multiCurrency: "none", assetTypes: ["metal_oz", "metal_g", "option", "stock"], accountSync: "manual" },
  "国泰君安期货": { primary: "CNY", multiCurrency: "none", assetTypes: ["metal_oz", "metal_g", "option", "stock"], accountSync: "manual" },
  "永安期货": { primary: "CNY", multiCurrency: "none", assetTypes: ["metal_oz", "metal_g", "option", "stock"], accountSync: "manual" },
  "中国人寿": { primary: "CNY", multiCurrency: "none", assetTypes: ["fund", "bond"], accountSync: "manual" },
  "平安人寿": { primary: "CNY", multiCurrency: "none", assetTypes: ["fund", "bond"], accountSync: "manual" },
  "太平洋人寿": { primary: "CNY", multiCurrency: "none", assetTypes: ["fund", "bond"], accountSync: "manual" },
};

export function institutionCapability(institution: string): InstitutionCapability | null {
  return INSTITUTION_CAPABILITIES[institution.trim()] ?? null;
}

function fallbackCapability(subtype: string, baseCurrency: string): InstitutionCapability {
  if (subtype === "crypto") {
    return { primary: baseCurrency, multiCurrency: "default", assetTypes: ["crypto"], accountSync: "manual" };
  }
  if (subtype === "fund") {
    return { primary: baseCurrency, multiCurrency: "none", assetTypes: ["fund", "etf", "metal_g"], accountSync: "manual" };
  }
  if (subtype === "gold") {
    return { primary: baseCurrency, multiCurrency: "none", assetTypes: ["metal_g", "metal_oz"], accountSync: "manual" };
  }
  if (subtype === "saving") {
    return { primary: baseCurrency, multiCurrency: "none", assetTypes: ["bond", "fund"], accountSync: "manual" };
  }
  if (subtype === "retirement") {
    return { primary: baseCurrency, multiCurrency: "none", assetTypes: ["stock", "etf", "fund", "bond"], accountSync: "manual" };
  }
  if (subtype === "futures") {
    return { primary: baseCurrency, multiCurrency: "none", assetTypes: ["metal_oz", "metal_g", "option", "stock"], accountSync: "manual" };
  }
  return { primary: baseCurrency, multiCurrency: "none", assetTypes: ["stock", "etf", "fund", "bond"], accountSync: "manual" };
}

export function allowedAssetTypes(subtype: string, institution = ""): string[] {
  const capability = subtype === "investment" ? institutionCapability(institution) : null;
  return [...(capability?.assetTypes ?? fallbackCapability(subtype, "USD").assetTypes ?? [])];
}

/** Whether the institution trades assets quoted in `currency`: a US broker has
 * no mainland or Hong Kong listings. Anything goes at one the app does not know. */
export function institutionTrades(
  institution: string,
  asset: { instrumentType: string; currency: string },
): boolean {
  const capability = institutionCapability(institution);
  if (!capability || asset.instrumentType === "crypto" || !asset.currency) return true;
  // Mainland funds are sold only by mainland institutions, whatever else holds CNY.
  if (asset.instrumentType === "fund" && asset.currency === "CNY") return capability.primary === "CNY";
  return (capability.assetCurrencies ?? capability.currencies ?? [capability.primary]).includes(asset.currency);
}

/** Default currency setup for a newly created account based on subtype and institution. */
export function defaultAccountCurrency(
  subtype: string,
  institution: string,
  baseCurrency: string,
): AccountCurrencyDefault {
  const capability = subtype === "investment"
    ? institutionCapability(institution) ?? fallbackCapability(subtype, baseCurrency)
    : fallbackCapability(subtype, baseCurrency);
  if (!capability.currencies || capability.multiCurrency === "none") {
    return { primary: capability.primary };
  }
  return { primary: capability.primary, currencies: capability.currencies };
}

/** Whether an investment product may keep separate cash balances. */
export function institutionSupportsMultiCurrency(institution: string): boolean {
  return institutionCapability(institution)?.multiCurrency !== "none";
}

export function institutionDefaultsMultiCurrency(institution: string): boolean {
  return institutionCapability(institution)?.multiCurrency === "default";
}

export function institutionAccountSyncKind(institution: string): AccountSyncKind {
  return institutionCapability(institution)?.accountSync ?? "manual";
}

const MIC_CURRENCIES: Record<string, string> = {
  XNAS: "USD",
  XNYS: "USD",
  ARCX: "USD",
  BATS: "USD",
  IEXG: "USD",
  XASE: "USD",
  OTCM: "USD",
  OPRA: "USD",
  XHKG: "HKD",
  XSHG: "CNY",
  XSHE: "CNY",
  BJSE: "CNY",
  XLON: "GBP",
  XTKS: "JPY",
  XETR: "EUR",
  XPAR: "EUR",
  XAMS: "EUR",
  XMIL: "EUR",
  XTSE: "CAD",
  XASX: "AUD",
  XSES: "SGD",
};

/** Infers an instrument's quote currency from exchange MIC or asset type. */
export function inferInstrumentCurrency(
  mic: string,
  instrumentType: string,
  fallback: string,
): string {
  const byMic = MIC_CURRENCIES[mic.trim().toUpperCase()];
  if (byMic) return byMic;
  if (instrumentType === "metal_oz") return "USD";
  return fallback;
}

const INSTITUTION_ALIASES: Record<string, string[]> = {
  Binance: ["币安"],
  OKX: ["欧易", "OKEx"],
  Coinbase: ["CB"],
  Kraken: ["海妖"],
  Bybit: ["拜比特"],
  Alpaca: ["羊驼"],
  Ledger: ["硬件钱包"],
  Trezor: ["硬件钱包"],
  "Trust Wallet": ["Trust"],
  Phantom: ["幽灵钱包", "Solana"],
  "天天基金": ["东方财富", "Tiantian"],
  "Charles Schwab Global Account": ["嘉信全球账户", "Schwab Global", "Schwab Global Account"],
  "支付宝": ["Alipay", "蚂蚁财富"],
  "腾讯理财通": ["微信理财通", "理财通"],
  "京东金融": ["JD"],
};

export function InvestmentInstitutions(props: {
  subtype: string;
  query: string;
  onPick: (name: string, group: string) => void;
}) {
  const matches = () => {
    const query = props.query.trim().toLowerCase();
    return (sections[props.subtype] ?? []).map(group => {
      const names = group === "banks"
        ? searchBanks(query, query ? 24 : 6).map(bank => bank.name)
        : groups[group].filter(name => {
            const bank = findBank(name);
            return [name, bank?.name ?? "", ...(bank?.aliases ?? []), ...(INSTITUTION_ALIASES[name] ?? [])]
              .some(alias => alias.toLowerCase().includes(query));
          });
      return { group, names };
    }).filter(section => section.names.length > 0);
  };
  return (
    <View class="gap-3">
      <Each of={matches()} key={item => item.group}>
        {item => (
          <View>
            <Text class="text-xs font-medium text-muted-foreground">{t(`portfolio.${item().group}`)}</Text>
            <Each of={item().names} key={name => name}>
              {name => (
                <View role="button" testID={`institution-${name()}`} onPress={() => props.onPick(name(), item().group)}
                  class="flex-row items-center gap-3 border-b border-border py-2.5 active:bg-muted">
                  <AccountBadge size="sm" account={{ kind: "investment", subtype: props.subtype, institution: name(), website: "" }} />
                  <Text class="flex-1 text-sm text-foreground">{name()}</Text>
                  <Text class="text-muted-foreground">›</Text>
                </View>
              )}
            </Each>
          </View>
        )}
      </Each>
      <If when={props.query.trim() && !matches().some(section => section.names.includes(props.query.trim()))}>
        <View role="button" testID="account-bank-custom" onPress={() => props.onPick(props.query.trim(), "")} class="py-2">
          <Text class="text-sm text-primary">{t("portfolio.custom", { name: props.query.trim() })}</Text>
        </View>
      </If>
    </View>
  );
}

export function TaxTreatment(props: { value: string; onChange: (next: string) => void }) {
  return (
    <View class="gap-2">
      <Text class="text-sm font-medium text-foreground">{t("portfolio.tax")}</Text>
      <View class="flex-row flex-wrap gap-2">
        <Each of={["taxable", "deferred", "exempt"]} key={id => id}>
          {id => <Chip testID={`tax-${id()}`} selected={props.value === id()} label={t(`portfolio.${id()}`)} onPress={() => props.onChange(id())} />}
        </Each>
      </View>
    </View>
  );
}
