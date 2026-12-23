/** 内购价格表 → 周、月、年、买断各卖多少。商店页只给名称和价格，周期从名称里认；认不出的不猜 */
export type IapItem = { name: string; price: number; priceText: string };
export type Period = "week" | "month" | "quarter" | "half" | "year" | "lifetime";
export const PERIOD_ZH: Record<Period, string> = { week: "周", month: "月", quarter: "季", half: "半年", year: "年", lifetime: "买断" };

const RULES: [Period, RegExp][] = [
  ["lifetime", /life\s?-?time|永久|终身|終身|買い?切|买断|無期限|forever|permanent|one[- ]time purchase/i],
  ["half", /half[- ]?year|semi-?annual|半年/i],
  ["year", /year|annual|\b1[- ]?yr\b|年/i],
  ["quarter", /quarter|季/i],
  ["month", /month|月/i],
  ["week", /week|周|週|7\s*(日|天|days?)/i],
];
const MONTHS: Record<number, Period> = { 1: "month", 3: "quarter", 6: "half", 12: "year" };
/** 带着周、季、年字样但说的不是订阅周期的 */
const NOISE = /有效期\s*\d+\s*天|\d+[-\s]*(?:天|日間?|days?)\s*(?:の?お?(?:免费|無料|free)\s*(?:试用|trial)?|の?お?(?:试用|試し)|trial|轨迹|チェックイン)|yearbook|四季|年度[^会員vV]*报告/gi;
export function periodOf(raw: string): Period | null {
  const name = raw.replace(NOISE, " ");
  if (RULES[0]![1].test(name)) return "lifetime";
  // 写了几个月、几年的以数字为准：「12-Month Plan」是年费，「2年」「2 months」归不进任何一档
  const n = [...name.matchAll(/(\d+)\s*-?\s*(?:个月|個月|[かヶケカ箇]月|months?|月)/gi)].map((m) => +m[1]!);
  if (n.length) return MONTHS[Math.max(...n)] ?? null;
  const y = name.match(/(?<!\d)([2-9]|10)\s*-?\s*(?:年|years?|yrs?)/i);
  return y ? null : RULES.find(([, re]) => re.test(name))?.[0] ?? null;
}

/** 每个周期一个价：同一周期有好几档时取中间那档（最低价常是老用户挽留价，最高价常是试错价） */
export function ladder(iap: IapItem[] | null | undefined): Partial<Record<Period, { price: number; text: string }>> {
  const by = new Map<Period, IapItem[]>();
  for (const x of iap ?? []) { const p = x.price > 0 ? periodOf(x.name) : null; if (p) by.set(p, [...(by.get(p) ?? []), x]); }
  return Object.fromEntries([...by].map(([p, xs]) => { const s = xs.sort((a, b) => a.price - b.price); const m = s[Math.floor((s.length - 1) / 2)]!; return [p, { price: m.price, text: m.priceText }]; }));
}

/** 价格写法：人民币 ¥8，日元 1,100日元（两种都写 ¥ 会看混），美元 $9.99。整数不带 .00 */
export function money(price: number, currency: string | null): string {
  const n = price.toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(price) ? 0 : 2, maximumFractionDigits: 2 });
  return currency === "JPY" ? `${n}日元` : currency === "CNY" ? `¥${n}` : currency === "USD" ? `$${n}` : `${n} ${currency ?? ""}`.trim();
}
export const CURRENCY = { us: "USD", jp: "JPY", cn: "CNY" } as const;

/**
 * 一行写清怎么收费：下载价、周月季年买断；认不出周期的内购只写最低的一个。
 * 内购常常同时有订阅和加量包，漏了哪样都会看错它靠什么赚钱
 */
export function priceLine(x: { iap: IapItem[] | null | undefined; iapCc: keyof typeof CURRENCY | null; price: number | null; currency: string | null }): string {
  const cur = x.iapCc ? CURRENCY[x.iapCc] : x.currency, l = ladder(x.iap), parts: string[] = [];
  if (x.price) parts.push(`下载${money(x.price, x.currency)}`);
  for (const p of ["week", "month", "quarter", "half", "year", "lifetime"] as Period[]) if (l[p]) parts.push(`${PERIOD_ZH[p]}${money(l[p]!.price, cur)}`);
  const other = (x.iap ?? []).filter((i) => i.price > 0 && !periodOf(i.name)).map((i) => i.price);
  if (other.length) parts.push(`${parts.length ? "另有" : ""}内购${money(Math.min(...other), cur)}${other.length > 1 ? "起" : ""}`);
  return parts.join("，");
}
