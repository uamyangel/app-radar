import { CURRENCY, ladder, PERIOD_ZH, periodText, type Period, type StorePrice } from "@app-radar/shared/price";
import { baits } from "@app-radar/shared/markets";
import { useState } from "react";
import type { Cc, MarketPlayer as Player } from "../../functions/_lib/types.ts";
import { navigate } from "../lib/router.ts";
import { iconAt, useWidth } from "./bits.tsx";

/** 换成美元只为了放在一条线上比，悬停看原价。汇率取 2026-12 */
const PER_USD: Record<Cc, number> = { us: 1, jp: 161, cn: 6.7 };
type MarketPlayer = Omit<Player, "price"> & { iap: StorePrice["iap"]; iapCc: Cc | null };
const PERIODS: Period[] = ["week", "month", "year", "lifetime"];

/** 每种周期一行，每个图标是一个 App 的价格。横着的位置就是价格，挤不下就往下叠一层，不往旁边挪 */
export function PriceStrip({ players: all0 }: { players: MarketPlayer[] }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  // 传进来的按收入从高到低：都画上就叠成高墙，看不出价格集中在哪
  const players = all0.slice(0, w < 640 ? 12 : 22);
  const [sel, setSel] = useState<string | null>(null);
  const rows = PERIODS.map((p) => ({ p, xs: players.flatMap((a) => { const v = a.iapCc ? ladder(a.iap)[p] : undefined; return v ? [{ a, usd: v.price / PER_USD[a.iapCc!], text: periodText(a.iap, p, CURRENCY[a.iapCc!]) }] : []; }) })).filter((r) => r.xs.length >= 3);
  if (rows.reduce((n, r) => n + r.xs.length, 0) < 5) return null;
  const all = rows.flatMap((r) => r.xs.map((x) => x.usd)), lo = Math.min(...all) * 0.8, hi = Math.max(...all) * 1.25;
  const l = 44;
  const sx = (v: number) => l + 14 + ((Math.log(v) - Math.log(lo)) / (Math.log(hi) - Math.log(lo))) * (w - l - 40);
  const S = 24, fresh = (a: MarketPlayer) => a.indie && !baits(a.reviews);
  const at = new Map<string, { x: number; y: number }>(), tops: number[] = [];
  let h = 0;
  for (const r of rows) {
    const lanes: number[] = [];
    tops.push(h);
    // 新人先放，占住上面几层
    for (const x of [...r.xs].sort((p, q) => Number(fresh(q.a)) - Number(fresh(p.a)) || p.usd - q.usd)) {
      const cx = sx(x.usd), taken = [...at.entries()].filter(([k]) => k.startsWith(r.p)).map(([, v]) => v);
      let lane = 0;
      while (taken.some((t) => t.y === h + 10 + S / 2 + lane * (S + 6) && Math.abs(t.x - cx) < S + 6)) lane++;
      lanes[lane] = 1;
      at.set(`${r.p}${x.a.id}`, { x: cx, y: h + 10 + S / 2 + lane * (S + 6) });
    }
    h += 14 + lanes.length * (S + 6);
  }
  h += 24;
  const ticks = [0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500].filter((t) => t > lo && t < hi);
  const tip = rows.flatMap((r, i) => r.xs.map((x) => ({ ...x, k: `${r.p}${x.a.id}`, i }))).find((x) => x.k === sel);
  return (
    <div ref={ref} className="relative" style={{ minHeight: h }} onPointerLeave={() => setSel(null)}>
      {w > 0 && (
        <svg width={w} height={h} role="img" aria-label="各家的周、月、年、买断价格">
          {ticks.map((t) => <g key={t}><line x1={sx(t)} x2={sx(t)} y1={0} y2={h - 22} stroke="var(--line)" /><text x={sx(t)} y={h - 6} textAnchor="middle" fontSize={11} fill="var(--ink-3)">${t}</text></g>)}
          {rows.map((r, i) => (
            <g key={r.p}>
              <text x={0} y={tops[i]! + 10 + S / 2 + 5} fontSize={14} fill="var(--ink-2)">{PERIOD_ZH[r.p]}</text>
              {[...r.xs].sort((a, b) => Number(a.a.indie) - Number(b.a.indie)).map((x) => {
                const s = S, k = `${r.p}${x.a.id}`, { x: cx, y: cy } = at.get(k)!;
                return (
                  <g key={k} opacity={sel && sel !== k ? 0.3 : 1} style={{ cursor: "pointer" }} onPointerEnter={() => setSel(k)} onClick={() => navigate(`/app/${x.a.id}?country=${x.a.iapCc ?? x.a.cc}`)}>
                    <rect x={cx - s / 2 - 2} y={cy - s / 2 - 2} width={s + 4} height={s + 4} rx={7} fill="var(--surface)" strokeWidth={fresh(x.a) ? 2 : 1} stroke={fresh(x.a) ? "var(--new)" : "var(--line)"} />
                    {x.a.icon && <><clipPath id={`p${k}`}><rect x={cx - s / 2} y={cy - s / 2} width={s} height={s} rx={5.5} /></clipPath><image href={iconAt(x.a.icon, 24)} x={cx - s / 2} y={cy - s / 2} width={s} height={s} clipPath={`url(#p${k})`} /></>}
                  </g>
                );
              })}
            </g>
          ))}
        </svg>
      )}
      {tip && <div className="tabular pointer-events-none absolute z-10 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-sm shadow-lg" style={{ left: Math.min(Math.max(0, sx(tip.usd) - 60), Math.max(0, w - 200)), top: at.get(tip.k)!.y + S / 2 + 6 }}>{tip.a.name}，{PERIOD_ZH[rows[tip.i]!.p]}{tip.text}</div>}
    </div>
  );
}
