import type { Cc } from "../../functions/_lib/types.ts";

export { usdText as fmtUsd } from "@app-radar/shared/markets";

export const CC_ZH: Record<Cc | "all", string> = { all: "三国", us: "美国", jp: "日本", cn: "中国" };

/** 最近一周比三周前：两头都小的不算，免得几十块钱翻倍也写成大涨 */
export function trend(now: number, prev: number | null): { text: string; dir: 1 | 0 | -1 } | null {
  if (prev === null || Math.max(now, prev) < 2000) return null;
  const r = now / Math.max(prev, 1);
  if (r >= 3) return { text: `涨到${r >= 10 ? Math.round(r) : r.toFixed(1)}倍`, dir: 1 };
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

/** 近 30 天没几天在畅销榜上的，收入多半是补出来的，标出来 */
export const daysOf = (days: number) => (days < 8 ? `近30天上榜${days}天` : "");

/** App 名称去掉堆在后面的关键词：「水印相机-时间地点和工作水印,相机记录」→「水印相机」 */
export function shortName(name: string): string {
  const s = name.split(/\s*[-–—:：|｜·•]\s+|\s+[-–—|｜·•]\s*|[:：|｜]|[-–—](?=[\u3040-\u30ff\u4e00-\u9fff])|,|，/)[0]!.trim();
  return s.length >= 2 ? s : name;
}
