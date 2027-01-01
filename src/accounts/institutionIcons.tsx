// Built-in icons for investment institutions (exchanges, wallets, brokers,
// fund platforms, retirement plans, futures, and insurers) that are not in
// `banks.ts`. Reuses bundled PNGs where available and draws crisp offline
// vector brand marks on a 24×24 Canvas grid for the rest.

import { Canvas, Image, Path2D, Text, View } from "nsh";
import type { ImageAsset } from "nsh";
import alipayIcon from "../../assets/account-types/asset_icon_alipay2.png";
import jdfinanceIcon from "../../assets/account-types/asset_icon_jd2.png";
import lqtIcon from "../../assets/account-types/asset_icon_lqt.png";
import personalPensionIcon from "../../assets/account-types/asset_retire_individual.png";
import pinganIcon from "../../assets/banks/bank_pingan.png";
import zhongxinIcon from "../../assets/banks/bank_zhongxin.png";

interface VectorBrand {
  bg: string;
  /** Filled paths rendered in order on a 24×24 coordinate space. */
  fills?: { path: string; color: string }[];
  /** Stroked paths rendered in order on a 24×24 coordinate space. */
  strokes?: { path: string; color: string; width?: number }[];
  /** Short centered label rendered when typography is the clearest mark (e.g. IRA, ISA). */
  label?: { text: string; color: string; compact?: boolean };
}

type InstitutionIconSpec = { kind: "image"; asset: ImageAsset } | { kind: "vector"; brand: VectorBrand };

const PNG_ICONS: Record<string, ImageAsset> = {
  "支付宝": alipayIcon,
  alipay: alipayIcon,
  "腾讯理财通": lqtIcon,
  "理财通": lqtIcon,
  "京东金融": jdfinanceIcon,
  "平安人寿": pinganIcon,
  "中信期货": zhongxinIcon,
  "个人养老金": personalPensionIcon,
};

const VECTOR_BRANDS: Record<string, VectorBrand> = {
  // Crypto exchanges
  binance: {
    bg: "#F0B90B",
    fills: [
      {
        // Iconic Binance central diamond + top/bottom chevrons + side diamonds
        color: "#181A20",
        path: [
          "M12 4.2 L16.4 8.6 L14.7 10.3 L12 7.6 L9.3 10.3 L7.6 8.6 Z",
          "M12 9.8 L14.2 12 L12 14.2 L9.8 12 Z",
          "M12 19.8 L16.4 15.4 L14.7 13.7 L12 16.4 L9.3 13.7 L7.6 15.4 Z",
          "M5.9 10.3 L7.6 12 L5.9 13.7 L4.2 12 Z",
          "M18.1 10.3 L19.8 12 L18.1 13.7 L16.4 12 Z",
        ].join(" "),
      },
    ],
  },
  okx: {
    bg: "#111111",
    fills: [
      {
        // Iconic 5-square OKX grid
        color: "#FFFFFF",
        path: [
          "M5.5 5.5 h4 v4 h-4 Z",
          "M14.5 5.5 h4 v4 h-4 Z",
          "M10 10 h4 v4 h-4 Z",
          "M5.5 14.5 h4 v4 h-4 Z",
          "M14.5 14.5 h4 v4 h-4 Z",
        ].join(" "),
      },
    ],
  },
  coinbase: {
    bg: "#0052FF",
    strokes: [
      {
        // Clean open C ring
        color: "#FFFFFF",
        width: 3.1,
        path: "M16.4 8.2 A5.8 5.8 0 1 0 16.4 15.8",
      },
    ],
  },
  kraken: {
    bg: "#5741D9",
    fills: [
      {
        // Stylized Kraken arch with three tentacles
        color: "#FFFFFF",
        path: "M6.2 13.2 A5.8 5.8 0 0 1 17.8 13.2 V17.5 h-2.2 V13.5 a1.1 1.1 0 0 0 -2.2 0 V17.5 h-2.8 V13.5 a1.1 1.1 0 0 0 -2.2 0 V17.5 H6.2 Z",
      },
    ],
  },
  bybit: {
    bg: "#17181E",
    fills: [
      {
        color: "#FFFFFF",
        path: "M6.2 6.8 h4.8 a2.5 2.5 0 0 1 0 5 h-4.8 Z M6.2 12.2 h5.4 a2.5 2.5 0 0 1 0 5 h-5.4 Z",
      },
      {
        // Signature Bybit gold vertical accent bar
        color: "#F7A600",
        path: "M15.8 6.8 h2.5 v10.4 h-2.5 Z",
      },
    ],
  },

  deribit: {
    bg: "#0052FF",
    strokes: [
      {
        // A D crossed like a bitcoin sign
        color: "#FFFFFF",
        width: 2,
        path: "M6.5 8.2 H13 A3.8 3.8 0 0 1 13 15.8 H6.5 M9 5.8 V18.2 M12.6 5.8 V8.2 M12.6 15.8 V18.2",
      },
    ],
  },
  hyperliquid: {
    bg: "#072723",
    fills: [
      {
        // Two uneven drops flowing into each other
        color: "#97FCE4",
        path: "M4.5 12 C4.5 9.4 5.8 7.8 7.3 7.8 C9.4 7.8 9.7 11.3 12 11.3 C14.2 11.3 14.2 6.4 16.9 6.4 C18.6 6.4 19.6 8.8 19.6 12 C19.6 15.2 18.6 17.6 16.9 17.6 C14.2 17.6 14.2 12.9 12 12.9 C9.7 12.9 9.4 16.2 7.3 16.2 C5.8 16.2 4.5 14.6 4.5 12 Z",
      },
    ],
  },
  dydx: {
    bg: "#1C1C28",
    fills: [
      { color: "#C8C7D8", path: "M6.8 6.2 H9.6 L12 9.7 L10.5 11.8 Z" },
      { color: "#6966FF", path: "M13.4 13.9 L14.8 11.9 L18 17.8 H15.9 Z" },
      { color: "#FFFFFF", path: "M15.4 6.2 H18 L9.2 17.8 H6.6 Z" },
    ],
  },
  lighter: {
    bg: "#0A0A12",
    fills: [{ color: "#FFFFFF", path: "M8.6 9 L11.5 5.8 V15.2 L8.6 18.2 Z M12.7 14.6 L15.6 11.6 V15.2 L12.7 18.2 Z" }],
  },
  derive: {
    bg: "#1B1512",
    fills: [
      // A horse's head, its neck cut off along the slant
      { color: "#FF6A45", path: "M7.6 8.6 L14.4 18.4 H8.6 L5 13 Z" },
      { color: "#FF9A33", path: "M8.9 6.6 C10.4 5.6 12.4 6.6 14 5 L19 12.6 V14.8 H16.6 L15.6 13.2 H13.4 Z" },
    ],
  },

  // Prediction and betting markets
  polymarket: {
    bg: "#1652F0",
    strokes: [{ color: "#FFFFFF", width: 1.7, path: "M7 8.8 L17 6 V18 L7 15.2 Z M7 8.8 L17 12 L7 15.2" }],
  },
  kalshi: {
    bg: "#00D091",
    fills: [{ color: "#04231A", path: "M7.2 6.4 H10.6 V10.9 L13.6 6.4 H17.5 L13.9 11.7 L17.6 17.6 H13.6 L10.6 12.7 V17.6 H7.2 Z" }],
  },
  betfair: {
    bg: "#FFB80C",
    fills: [
      // Up and down: to back and to lay
      { color: "#1E1E1E", path: "M8.3 9.4 L12 13.4 H10.2 V17.4 H6.4 V13.4 H4.6 Z M13.8 6.6 H17.6 V10.6 H19.4 L15.7 14.6 L12 10.6 H13.8 Z" },
    ],
  },

  // Futures exchange
  "ax exchange": {
    bg: "#0B1626",
    strokes: [{ color: "#FFFFFF", width: 2.2, path: "M7 7 L11.6 11.8 L7 16.6 M12.6 16.8 H17.6" }],
  },

  // Broker missing from banks.ts
  alpaca: {
    bg: "#FCD72B",
    strokes: [
      {
        // Stylized geometric A / alpaca ears silhouette
        color: "#181A20",
        width: 2.3,
        path: "M7.5 17.5 L12 6.5 L16.5 17.5 M9.3 13.8 H14.7",
      },
    ],
  },

  // Crypto hardware & self-custody wallets
  ledger: {
    bg: "#111111",
    strokes: [
      {
        // Iconic four-corner Ledger frame + center L
        color: "#FFFFFF",
        width: 1.9,
        path: "M5.5 9.2 V5.5 H9.2 M14.8 5.5 H18.5 V9.2 M5.5 14.8 V18.5 H9.2 M14.8 18.5 H18.5 V14.8 M10 8.8 V15.2 H14.5",
      },
    ],
  },
  trezor: {
    bg: "#00854D",
    strokes: [
      {
        // Padlock shield silhouette
        color: "#FFFFFF",
        width: 2,
        path: "M8.8 10 V7.8 A3.2 3.2 0 0 1 15.2 7.8 V10 M7 10 H17 V14.8 L12 18.2 L7 14.8 Z",
      },
    ],
  },
  "trust wallet": {
    bg: "#0500FF",
    strokes: [
      {
        // Iconic Trust shield outline
        color: "#FFFFFF",
        width: 2.2,
        path: "M12 4.8 L18.2 7.3 V12.1 C18.2 15.8 15.4 18.3 12 19.5 C8.6 18.3 5.8 15.8 5.8 12.1 V7.3 Z",
      },
    ],
  },
  phantom: {
    bg: "#AB9FF2",
    fills: [
      {
        // Friendly ghost silhouette
        color: "#FFFFFF",
        path: "M6.4 13.4 C6.4 8.6 9.1 5.6 12.6 5.6 C15.8 5.6 17.8 7.8 17.8 10.9 C17.8 14.8 14.8 18.4 10.6 18.4 C8.2 18.4 6.4 16.4 6.4 13.4 Z",
      },
      {
        color: "#2C2358",
        path: "M11.6 10.1 a1.1 1.4 0 1 0 0.01 0 Z M14.7 10.1 a1.1 1.4 0 1 0 0.01 0 Z",
      },
    ],
  },

  // CN Fund platform
  "天天基金": {
    bg: "#E84133",
    strokes: [
      {
        color: "#FFFFFF",
        width: 2.1,
        path: "M6 16.5 L10 12.2 L13 14.4 L18 8.2 M14.6 8.2 H18 V11.6",
      },
    ],
  },

  // Retirement schemes
  "401(k)": {
    bg: "#1E40AF",
    label: { text: "401", color: "#FFFFFF", compact: true },
  },
  ira: {
    bg: "#0F766E",
    label: { text: "IRA", color: "#FFFFFF", compact: true },
  },
  "roth ira": {
    bg: "#047857",
    label: { text: "Roth", color: "#FFFFFF", compact: true },
  },
  isa: {
    bg: "#4338CA",
    label: { text: "ISA", color: "#FFFFFF", compact: true },
  },

  // Futures & Insurance
  "国泰君安期货": {
    bg: "#0052A5",
    strokes: [
      {
        color: "#FFFFFF",
        width: 2.1,
        path: "M6 16 L10.2 11.2 L13.6 13.8 L18 7.8 M6 18.2 H18",
      },
    ],
  },
  "永安期货": {
    bg: "#C8102E",
    strokes: [
      {
        color: "#FFFFFF",
        width: 2.1,
        path: "M6.5 17.5 L12 6.5 L17.5 17.5 M9 13.5 H15",
      },
    ],
  },
  "中国人寿": {
    bg: "#008852",
    strokes: [
      {
        color: "#FFFFFF",
        width: 2.1,
        path: "M12 5.2 A6.8 6.8 0 1 1 5.8 14.8 M8.2 12.4 C9.6 9.5 13 8.8 16.4 9.6 C15 13.2 12.4 15.2 8.2 14.8",
      },
    ],
  },
  "太平洋人寿": {
    bg: "#004EA2",
    strokes: [
      {
        color: "#FFFFFF",
        width: 2.1,
        path: "M5.5 12.5 C8.5 7.2 15.5 7.2 18.5 12.5 C15.5 16.8 8.5 16.8 5.5 12.5 Z M9.5 12.5 H14.5",
      },
    ],
  },
};

const ALIAS_TO_KEY: Record<string, string> = {
  "币安": "binance",
  "欧易": "okx",
  okex: "okx",
  "比特币": "binance",
  "海妖": "kraken",
  "幽灵钱包": "phantom",
};

function resolveSpec(name: string): InstitutionIconSpec | null {
  const trimmed = name.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  const png = PNG_ICONS[trimmed] ?? PNG_ICONS[lower];
  if (png) return { kind: "image", asset: png };
  const key = ALIAS_TO_KEY[trimmed] ?? ALIAS_TO_KEY[lower] ?? lower;
  const brand = VECTOR_BRANDS[key];
  if (brand) return { kind: "vector", brand };
  return null;
}

/** Whether `name` has a built-in investment institution icon. */
export function hasInstitutionIcon(name: string): boolean {
  return resolveSpec(name) !== null;
}

const FALLBACK_COLORS = ["#2563EB", "#0F766E", "#7C3AED", "#D97706", "#DB2777", "#0284C7", "#4F46E5", "#059669"];

function colorForName(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0;
  }
  return FALLBACK_COLORS[Math.abs(hash) % FALLBACK_COLORS.length];
}

/** Renders a built-in icon for an investment institution, or a clean tinted
 * monogram badge if the institution is custom. */
export function InstitutionIconBadge(props: { name: string; size?: "sm" | "md" }) {
  const render = () => {
    const resolved = resolveSpec(props.name);
    const small = props.size === "sm";
    const boxClass = small ? "h-6 w-6" : "h-9 w-9";
    if (resolved?.kind === "image") {
      return (
        <View class={`shrink-0 overflow-hidden rounded-full ${boxClass}`}>
          <Image src={resolved.asset} class="h-full w-full" style={{ objectFit: "contain" }} />
        </View>
      );
    }
    if (resolved?.kind === "vector") {
      const { brand } = resolved;
      return (
        <View
          class={`shrink-0 items-center justify-center overflow-hidden rounded-full ${boxClass}`}
          style={{ backgroundColor: brand.bg }}
        >
          {brand.label ? (
            <Text
              class="font-bold"
              style={{
                color: brand.label.color,
                fontSize: small ? (brand.label.compact ? 8 : 10) : brand.label.compact ? 11 : 13,
              }}
            >
              {brand.label.text}
            </Text>
          ) : (
            <Canvas
              class="h-full w-full"
              draw={(cx, size) => {
                cx.scale(size.width / 24, size.height / 24);
                for (const item of brand.fills ?? []) {
                  cx.fillStyle = item.color;
                  cx.fill(new Path2D(item.path));
                }
                for (const item of brand.strokes ?? []) {
                  cx.strokeStyle = item.color;
                  cx.lineWidth = item.width ?? 2;
                  cx.lineCap = "round";
                  cx.lineJoin = "round";
                  cx.stroke(new Path2D(item.path));
                }
              }}
            />
          )}
        </View>
      );
    }
    const initial = props.name.trim().slice(0, 1).toUpperCase() || "?";
    return (
      <View
        class={`shrink-0 items-center justify-center rounded-full ${boxClass}`}
        style={{ backgroundColor: colorForName(props.name) }}
      >
        <Text class="font-semibold" style={{ color: "#FFFFFF", fontSize: small ? 11 : 14 }}>
          {initial}
        </Text>
      </View>
    );
  };
  return <>{render()}</>;
}
