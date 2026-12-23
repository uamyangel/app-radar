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

/** 补差价：从一档换到另一档的价，不是谁都能买的标价（「年卡升级终身会员 ¥99」，终身其实是 ¥888） */
const TOPUP = /补差|差价|差額|(?:月|年|周|季|订阅|訂閱|用户|会员|pro|vip)[^升]{0,4}(?:升级|升級)(?:至|到|为)?[^包]*(?:终身|永久|会员|svip|ultra)|upgrade on renewal|from .+ to /i;
/** 升级价、老用户价、挽留价：同一档里有正常标价时不看它 */
const SPECIAL = /升级|升級|upgrade|アップグレード|优惠|特惠|折扣|限时|老用户|挽留|回归|discount|offer|special|promo|legacy|割引|特別/i;
const listed = (iap: IapItem[] | null | undefined) => (iap ?? []).filter((x) => x.price > 0 && !TOPUP.test(x.name));

/** 每个周期一个价：先去掉补差价和特价，剩下好几档时取中间那档（最低价常是老用户挽留价，最高价常是试错价） */
export function ladder(iap: IapItem[] | null | undefined): Partial<Record<Period, { price: number; text: string }>> {
  const by = new Map<Period, IapItem[]>();
  for (const x of listed(iap)) { const p = periodOf(x.name); if (p) by.set(p, [...(by.get(p) ?? []), x]); }
  return Object.fromEntries([...by].map(([p, all]) => {
    const plain = all.filter((x) => !SPECIAL.test(x.name)), s = (plain.length ? plain : all).sort((a, b) => a.price - b.price), m = s[Math.floor((s.length - 1) / 2)]!;
    return [p, { price: m.price, text: m.priceText }];
  }));
}

/** 同一个周期卖好几档的（29.99 和 39.99 各一档），最低和最高都写出来：只写一个，抄定价的人会抄错；只写最低的「起」，会藏住真正收钱的那几档 */
function range(iap: IapItem[] | null | undefined, p: Period): [number, number] | null {
  const all = listed(iap).filter((x) => periodOf(x.name) === p), plain = all.filter((x) => !SPECIAL.test(x.name)), xs = (plain.length ? plain : all).map((x) => x.price);
  return xs.length ? [Math.min(...xs), Math.max(...xs)] : null;
}

/** 价格写法：人民币 ¥8，日元 1,100日元（两种都写 ¥ 会看混），美元 $9.99。整数不带 .00 */
export function money(price: number, currency: string | null): string {
  const n = price.toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(price) ? 0 : 2, maximumFractionDigits: 2 });
  return currency === "JPY" ? `${n}日元` : currency === "CNY" ? `¥${n}` : currency === "USD" ? `$${n}` : `${n} ${currency ?? ""}`.trim();
}
/** 两个价连着写：$29.99–39.99，1,100–2,200日元 */
const span = (lo: number, hi: number, currency: string | null) => { const a = money(lo, currency), b = money(hi, currency); return currency === "CNY" || currency === "USD" ? `${a}–${b.slice(1)}` : currency === "JPY" ? `${a.replace("日元", "")}–${b}` : `${a}–${b}`; };
export const CURRENCY = { us: "USD", jp: "JPY", cn: "CNY" } as const;

/** 某个周期的标价，好几档的写区间 */
export function periodText(iap: IapItem[] | null | undefined, p: Period, currency: string | null): string { const r = range(iap, p); return !r ? "" : r[0] === r[1] ? money(r[0], currency) : span(r[0], r[1], currency); }

/**
 * 一行写清怎么收费：下载价、周月季年买断；认不出周期的内购写最低到最高。
 * 内购常常同时有订阅和加量包，漏了哪样都会看错它靠什么赚钱
 */
export function priceLine(x: { iap: IapItem[] | null | undefined; iapCc: keyof typeof CURRENCY | null; price: number | null; currency: string | null }): string {
  const cur = x.iapCc ? CURRENCY[x.iapCc] : x.currency, parts: string[] = [];
  if (x.price) parts.push(`下载${money(x.price, x.currency)}`);
  for (const p of ["week", "month", "quarter", "half", "year", "lifetime"] as Period[]) { const r = range(x.iap, p); if (r) parts.push(`${PERIOD_ZH[p]}${r[0] === r[1] ? money(r[0], cur) : span(r[0], r[1], cur)}`); }
  // 和上面某一档同价的，是同一样东西的另一个名字
  const known = new Set(listed(x.iap).filter((i) => periodOf(i.name)).map((i) => i.price)), other = [...new Set(listed(x.iap).filter((i) => !periodOf(i.name) && !known.has(i.price)).map((i) => i.price))];
  if (other.length) parts.push(`${parts.length ? "另有" : ""}内购${other.length > 1 ? span(Math.min(...other), Math.max(...other), cur) : money(other[0]!, cur)}`);
  return parts.join("，");
}

/** 一国的商店页：iap 是 null 表示还没抓过，空数组表示抓过、没有内购 */
export type StorePrice = { iap: IapItem[] | null; price: number | null; currency: string | null };
type PriceCc = keyof typeof CURRENCY;
const PRICE_ZH: Record<PriceCc, string> = { us: "美国", jp: "日本", cn: "中国" };
/**
 * 在 cc 怎么收费。同一个 App 各国定价不同，选了哪国就写哪国的；那一国还没抓到，借 order 里先有的一国的，写明是哪国的价。
 * 三国合看（cc 是 all）取 order 的第一国，也就是它赚得最多的那国
 */
export function priceIn(by: Partial<Record<PriceCc, StorePrice>>, cc: PriceCc | "all", order: PriceCc[]): { iap: IapItem[] | null; iapCc: PriceCc | null; text: string } {
  const home = cc === "all" ? order.find((c) => by[c]) : cc, own = home ? by[home] : undefined;
  const from = own?.iap ? home : order.find((c) => by[c]?.iap?.length), iap = from ? by[from]!.iap : null;
  const load = priceLine({ iap: null, iapCc: null, price: own?.price ?? null, currency: own?.currency ?? null });
  const inside = priceLine({ iap, iapCc: from ?? null, price: null, currency: null });
  return { iap, iapCc: iap?.length ? from! : null, text: [load, inside && (cc !== "all" && from !== cc ? `${PRICE_ZH[from!]}价${inside}` : load && !/^(周|月|季|半年|年|买断)/.test(inside) ? `另有${inside}` : inside)].filter(Boolean).join("，") };
}
