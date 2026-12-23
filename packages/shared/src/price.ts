/** 内购价格表 → 周、月、年、买断各卖多少。商店页只给名称和价格，周期从名称里认；认不出的不猜 */
export type IapItem = { name: string; price: number; priceText: string };
export type Period = "week" | "month" | "quarter" | "year" | "lifetime";
export const PERIOD_ZH: Record<Period, string> = { week: "周", month: "月", quarter: "季", year: "年", lifetime: "买断" };

const RULES: [Period, RegExp][] = [
  ["lifetime", /life\s?-?time|永久|终身|終身|買い?切|买断|無期限|forever|permanent|one[- ]time purchase/i],
  ["year", /year|annual|\b1[- ]?yr\b|12\s*(个月|か月|ヶ月|months)|年/i],
  ["quarter", /quarter|季|\b3[- ]?months?\b|3\s*(个月|か月|ヶ月|月)/i],
  ["month", /month|月/i],
  ["week", /week|周|週|7\s*(日|天|days?)/i],
];
export const periodOf = (name: string): Period | null => RULES.find(([, re]) => re.test(name))?.[0] ?? null;

/** 每个周期一个价：同一周期有好几档时取中间那档（最低价常是老用户挽留价，最高价常是试错价） */
export function ladder(iap: IapItem[] | null | undefined): Partial<Record<Period, { price: number; text: string }>> {
  const by = new Map<Period, IapItem[]>();
  for (const x of iap ?? []) { const p = x.price > 0 ? periodOf(x.name) : null; if (p) by.set(p, [...(by.get(p) ?? []), x]); }
  return Object.fromEntries([...by].map(([p, xs]) => { const s = xs.sort((a, b) => a.price - b.price); const m = s[Math.floor((s.length - 1) / 2)]!; return [p, { price: m.price, text: m.priceText }]; }));
}
