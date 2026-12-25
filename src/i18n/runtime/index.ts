// English text for messages that wealth-native builds in Rust. The UI calls
// `lt` only on app-generated diagnostics and labels, never on user-entered
// text, so a merchant named "餐饮" is not translated by accident.

import { language } from "..";
import { exact as captureExact, patterns as capturePatterns } from "./capture";
import { exact as importExact, patterns as importPatterns } from "./import";
import { exact as ledgerExact, patterns as ledgerPatterns } from "./ledger";
import { exact as syncExact, patterns as syncPatterns } from "./sync";

const exact: Record<string, string> = {
  ...ledgerExact,
  ...importExact,
  ...captureExact,
  ...syncExact,
};

const rules: [RegExp, string][] = [
  ...ledgerPatterns,
  ...capturePatterns,
  ...syncPatterns,
  ...importPatterns,
].map(([source, text]) => [new RegExp(source), text]);

/** Rules whose captured parts are messages themselves: parts joined by "；",
 * or the reason after "failed" or "skipped". */
const NESTED = /；|失败：|已跳过：/;

/** Translates a message or label produced by the native module; Chinese and
 * unknown text pass through, so a missing entry never hides the original. */
export function lt(text: string): string {
  if (!text || language() === "zh") return text;
  const whole = exact[text];
  if (whole !== undefined) return whole;
  for (const [rule, english] of rules) {
    const match = rule.exec(text);
    if (!match) continue;
    let result = text.replace(rule, english);
    // Some templates interpolate a label ("计划引用的{label}不存在"), so the
    // captured Chinese label is translated too when the dictionary knows it.
    for (const part of match.slice(1)) {
      const translated = NESTED.test(rule.source) ? lt(part) : exact[part];
      if (translated !== undefined) result = result.split(part).join(translated);
    }
    return result;
  }
  return text;
}

/** An error's text without the engine's `Error: ` prefix, in the UI language. */
export function errorText(reason: unknown): string {
  return lt(String(reason).replace(/^Error: /, ""));
}
