// The subtype chooses the label and icon. The ledger kind determines how the
// balance counts.
import type { ImageAsset } from "nsh";
import { t } from "nsh/i18n";
import { Wealth } from "wealth-native";
import cashIcon from "../assets/account-types/asset_icon_cash.png";
import wechatIcon from "../assets/account-types/asset_icon_weixin.png";
import lingqiantongIcon from "../assets/account-types/asset_icon_lqt.png";
import alipayIcon from "../assets/account-types/asset_icon_alipay2.png";
import yuebaoIcon from "../assets/account-types/asset_icon_yeb.png";
import yulibaoIcon from "../assets/account-types/asset_icon_ylb.png";
import xiaohebaoIcon from "../assets/account-types/asset_icon_xhb.png";
import unionpayIcon from "../assets/account-types/asset_icon_ysf2.png";
import bankIcon from "../assets/account-types/asset_icon_card.png";
import qqwalletIcon from "../assets/account-types/asset_icon_qq.png";
import jdfinanceIcon from "../assets/account-types/asset_icon_jd2.png";
import ecnyIcon from "../assets/account-types/asset_icon_digital_rmb.png";
import huaweiwalletIcon from "../assets/account-types/asset_hw.png";
import duoduoIcon from "../assets/account-types/asset_pdd2.png";
import paypalIcon from "../assets/account-types/ic_bank_paypal.png";
import fundsOtherIcon from "../assets/account-types/asset_icon_other2.png";
import creditIcon from "../assets/account-types/asset_icon_credit.png";
import huabeiIcon from "../assets/account-types/asset_icon_huabei.png";
import jiebeiIcon from "../assets/account-types/platform_ic_jiebai.png";
import meituanIcon from "../assets/account-types/asset_icon_mt.png";
import douyinIcon from "../assets/account-types/asset_dyyf.png";
import fenfuIcon from "../assets/account-types/asset_icon_fenfu.png";
import creditOtherIcon from "../assets/account-types/asset_icon_creditother.png";
import phoneIcon from "../assets/account-types/asset_huafei.png";
import utilitiesIcon from "../assets/account-types/asset_shuidian.png";
import mealIcon from "../assets/account-types/asset_icon_fanka2.png";
import depositIcon from "../assets/account-types/asset_icon_yajin.png";
import transitIcon from "../assets/account-types/asset_icon_gongjiaoka.png";
import memberIcon from "../assets/account-types/asset_icon_vip.png";
import fuelIcon from "../assets/account-types/ic_asset_jiayouka.png";
import sinopecIcon from "../assets/account-types/ic_asset_shihua.png";
import appleIcon from "../assets/account-types/asset_icon_apple.png";
import investmentIcon from "../assets/account-types/asset_icon_gupiao.png";
import fundIcon from "../assets/account-types/asset_icon_jijin.png";
import goldIcon from "../assets/account-types/asset_icon_huangjin.png";
import forexIcon from "../assets/account-types/asset_icon_waihui.png";
import futuresIcon from "../assets/account-types/asset_icon_qihuo.png";
import bondIcon from "../assets/account-types/asset_bond.png";
import savingIcon from "../assets/account-types/asset_fixedincome.png";
import cryptoIcon from "../assets/account-types/btc.png";
import investOtherIcon from "../assets/account-types/asset_icon_licaiother.png";
import housingFundIcon from "../assets/account-types/asset_icon_gongjijin2.png";
import pensionIcon from "../assets/account-types/asset_retire_social.png";
import personalPensionIcon from "../assets/account-types/asset_retire_individual.png";
import medicalIcon from "../assets/account-types/asset_icon_yibao.png";
import unemploymentIcon from "../assets/account-types/asset_unemployment.png";
import injuryIcon from "../assets/account-types/asset_workinjury.png";
import maternityIcon from "../assets/account-types/asset_maternity.png";
import annuityIcon from "../assets/account-types/asset_enterprise_annuity.png";
import receivableIcon from "../assets/account-types/asset_icon_jiechu.png";
import payableIcon from "../assets/account-types/asset_icon_jieru.png";

export interface AccountType {
  id: string;
  kind: string;
  icon: ImageAsset | { name: string; color: string };
  /** Bank and credit cards have an institution selection step. */
  institution?: boolean;
}

/** Section by section, the most used first and 其他 last in each. */
export const ACCOUNT_TYPE_SECTIONS: { id: string; types: AccountType[] }[] = [
  {
    id: "funds",
    types: [
      { id: "cash", kind: "cash", icon: cashIcon },
      { id: "wechat", kind: "wallet", icon: wechatIcon },
      { id: "lingqiantong", kind: "saving", icon: lingqiantongIcon },
      { id: "alipay", kind: "wallet", icon: alipayIcon },
      { id: "yuebao", kind: "saving", icon: yuebaoIcon },
      { id: "yulibao", kind: "saving", icon: yulibaoIcon },
      { id: "xiaohebao", kind: "saving", icon: xiaohebaoIcon },
      { id: "unionpay", kind: "wallet", icon: unionpayIcon },
      { id: "bank", kind: "bank", icon: bankIcon, institution: true },
      { id: "qqwallet", kind: "wallet", icon: qqwalletIcon },
      { id: "jdfinance", kind: "wallet", icon: jdfinanceIcon },
      { id: "ecny", kind: "wallet", icon: ecnyIcon },
      { id: "huaweiwallet", kind: "wallet", icon: huaweiwalletIcon },
      { id: "duoduo", kind: "wallet", icon: duoduoIcon },
      { id: "paypal", kind: "wallet", icon: paypalIcon },
      { id: "funds-other", kind: "cash", icon: fundsOtherIcon },
    ],
  },
  {
    id: "credit",
    types: [
      { id: "credit", kind: "credit", icon: creditIcon, institution: true },
      { id: "huabei", kind: "credit", icon: huabeiIcon },
      { id: "jiebei", kind: "credit", icon: jiebeiIcon },
      { id: "baitiao", kind: "credit", icon: jdfinanceIcon },
      { id: "meituan", kind: "credit", icon: meituanIcon },
      { id: "douyin", kind: "credit", icon: douyinIcon },
      { id: "fenfu", kind: "credit", icon: fenfuIcon },
      { id: "credit-other", kind: "credit", icon: creditOtherIcon },
    ],
  },
  {
    id: "prepaid",
    types: [
      { id: "phone", kind: "prepaid", icon: phoneIcon },
      { id: "utilities", kind: "prepaid", icon: utilitiesIcon },
      { id: "meal", kind: "prepaid", icon: mealIcon },
      { id: "deposit", kind: "prepaid", icon: depositIcon },
      { id: "transit", kind: "prepaid", icon: transitIcon },
      { id: "member", kind: "prepaid", icon: memberIcon },
      { id: "fuel", kind: "prepaid", icon: fuelIcon },
      { id: "sinopec", kind: "prepaid", icon: sinopecIcon },
      { id: "apple", kind: "prepaid", icon: appleIcon },
      { id: "prepaid-other", kind: "prepaid", icon: bankIcon },
    ],
  },
  {
    id: "invest",
    types: [
      { id: "investment", kind: "investment", icon: investmentIcon },
      { id: "fund", kind: "investment", icon: fundIcon },
      { id: "gold", kind: "investment", icon: goldIcon },
      { id: "forex", kind: "investment", icon: forexIcon },
      { id: "futures", kind: "investment", icon: futuresIcon },
      { id: "bond", kind: "investment", icon: bondIcon },
      { id: "saving", kind: "saving", icon: savingIcon },
      { id: "crypto", kind: "investment", icon: cryptoIcon },
      { id: "invest-other", kind: "investment", icon: investOtherIcon },
    ],
  },
  {
    id: "social",
    types: [
      { id: "housing-fund", kind: "social", icon: housingFundIcon },
      { id: "pension", kind: "social", icon: pensionIcon },
      { id: "personal-pension", kind: "social", icon: personalPensionIcon },
      { id: "medical", kind: "social", icon: medicalIcon },
      { id: "unemployment", kind: "social", icon: unemploymentIcon },
      { id: "injury", kind: "social", icon: injuryIcon },
      { id: "maternity", kind: "social", icon: maternityIcon },
      { id: "annuity", kind: "social", icon: annuityIcon },
      { id: "social-other", kind: "social", icon: { name: "other", color: "#5B6EE1" } },
    ],
  },
  {
    id: "debt",
    types: [
      { id: "mortgage", kind: "loan", icon: { name: "home", color: "#C0392B" } },
      { id: "carloan", kind: "loan", icon: { name: "vehicle", color: "#C0392B" } },
      { id: "loan", kind: "loan", icon: { name: "loan", color: "#C0392B" } },
      { id: "payable", kind: "payable", icon: payableIcon },
      { id: "receivable", kind: "receivable", icon: receivableIcon },
      { id: "debt-other", kind: "payable", icon: { name: "other", color: "#B3412F" } },
    ],
  },
  {
    id: "things",
    types: [
      { id: "property", kind: "property", icon: { name: "property", color: "#E07B4F" } },
      { id: "vehicle", kind: "vehicle", icon: { name: "vehicle", color: "#4C8DF0" } },
      { id: "collectible", kind: "collectible", icon: { name: "collectible", color: "#2E9E6A" } },
      { id: "other", kind: "other", icon: { name: "other", color: "#7C5CE0" } },
    ],
  },
];

const ALL = ACCOUNT_TYPE_SECTIONS.flatMap((section) => section.types);

export function accountType(id: string): AccountType | undefined {
  return ALL.find((item) => item.id === id);
}

export function typeName(id: string): string {
  return t(`accounts.type.${id}`);
}

/** The type's name to show under an account, or "" when the account is simply named after its type. */
export function typeNote(account: { name: string; subtype: string }): string {
  const name = typeName(account.subtype);
  return name === account.name.trim() ? "" : name;
}

/** Debts: their balance is what is owed, always at or below zero. */
export const DEBT_KINDS = ["credit", "loan", "payable"];

export function canHoldCurrencies(kind: string, subtype: string): boolean {
  return Wealth.supportsMultiCurrency(kind, subtype);
}
