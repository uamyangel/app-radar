import { THIN_DAYS } from "@app-radar/shared/markets";
import type { Cc } from "../../functions/_lib/types.ts";

export { shortName, usdText as fmtUsd } from "@app-radar/shared/markets";

export const CC_ZH: Record<Cc | "all", string> = { all: "三国", us: "美国", jp: "日本", cn: "中国" };

/** 现在比三周前。两头都小的不算，免得几十块钱翻倍也写成大涨；底数小的倍数没有意义，十倍以上不写具体几倍 */
export function trend(now: number, prev: number | null): { text: string; dir: 1 | 0 | -1 } | null {
  if (prev === null || now <= 0 || Math.max(now, prev) < 2000) return null;
  const r = now / Math.max(prev, 1);
  if (r >= 3) return { text: r >= 10 ? "涨到10倍以上" : `涨到${r.toFixed(1)}倍`, dir: 1 };
  const p = Math.round((r - 1) * 100);
  if (Math.abs(p) < 8) return { text: "持平", dir: 0 };
  return { text: `${p > 0 ? "涨" : "跌"}${Math.abs(p)}%`, dir: p > 0 ? 1 : -1 };
}

/** 上架多久：一个月内写天，一年内写月，再久写年 */
export function ageOf(released: string | null, asOf: string): string {
  if (!released) return "";
  const d = Math.max(0, Math.round((Date.parse(asOf) - Date.parse(released)) / 86_400_000));
  if (d < 45) return `上架${d}天`;
  if (d <= 366) return `上架${Math.round(d / 30.4)}个月`;
  const y = d / 365.25;
  return `上架${y < 3 ? +y.toFixed(1) : Math.round(y)}年`;
}

/** 上榜天数太少的，收入多半是补出来的 */
export const thin = (days: number) => days < THIN_DAYS;

/** 最后在榜那天的第二天，写成「12-17」 */
export const dayAfter = (d: string) => new Date(Date.parse(d) + 86_400_000).toISOString().slice(5, 10);

/** 收入靠不靠得住，要说的才说：哪天起看不见；不在畅销榜、按付费榜估的；近 30 天没上榜几天 */
export function chartNote(s: { days: number; last: string; paid?: number | null } | null | undefined, asOf: string): string {
  if (!s) return "";
  const off = s.last < asOf ? `${dayAfter(s.last)}起不在榜` : s.paid ? `没进畅销榜，按付费榜第${s.paid}估` : "";
  return [off, s.days > 0 && thin(s.days) ? `近30天只上榜${s.days}天` : ""].filter(Boolean).join("，");
}
