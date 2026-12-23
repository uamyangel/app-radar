import { useMemo, useState } from "react";
import type { MarketRow } from "../../functions/_lib/types.ts";
import { fmtUsd } from "../lib/money.ts";
import { navigate } from "../lib/router.ts";
import { iconAt, placeLabels, spread, usdTicks, useWidth, type Scope } from "./bits.tsx";

const X_LO = 20_000;
/** 图上最多放这么多赛道；纵轴从最后一个的收入起，剩下的在列表里 */
const SHOW = 90, FLOOR = 2000;

/**
 * 赛道地图：横轴是赛道一个月一共多少钱，纵轴是第二名新人一个月赚多少，都是对数轴。
 * 点用这个赛道赚得最多的新人的图标，越大说明在赚钱的新人越多。右上角又大又进得去。
 */
export function MoneyMap({ rows, scope, onHover }: { rows: MarketRow[]; scope: Scope; onHover?: (id: number | null) => void }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [sel, setSel] = useState<number | null>(null);
  const narrow = w < 640;
  const h = narrow ? 420 : 520;
  const m = { l: narrow ? 40 : 52, r: 14, t: 14, b: 40 };

  const pts = useMemo(() => {
    if (!w) return [];
    const xs = rows.map((r) => ({ r, s: scope === "all" ? r.total : r.by[scope] })).filter((x) => x.s && (x.s.newTop[1] ?? 0) >= FLOOR)
      .sort((a, b) => b.s!.newTop[1]! - a.s!.newTop[1]!).slice(0, narrow ? 50 : SHOW);
    if (!xs.length) return [];
    const Y_LO = xs.at(-1)!.s!.newTop[1]! / 1.25;
    const xHi = Math.max(...xs.map((x) => x.s!.usd), 1e6) * 1.35, yHi = Math.max(...xs.map((x) => x.s!.newTop[1]!), 1e5) * 1.35;
    const sx = (v: number) => m.l + ((Math.log(Math.max(v, X_LO)) - Math.log(X_LO)) / (Math.log(xHi) - Math.log(X_LO))) * (w - m.l - m.r);
    const sy = (v: number) => h - m.b - ((Math.log(v) - Math.log(Y_LO)) / (Math.log(yHi) - Math.log(Y_LO))) * (h - m.t - m.b);
    const out = xs.map(({ r, s }, i) => {
      const fresh = scope === "all" ? r.fresh : [...r.fresh].sort((a, b) => (b.usd[scope] ?? 0) - (a.usd[scope] ?? 0));
      const big = i < (narrow ? 24 : 60) || r.rival || r.mark?.mark === "follow";
      const size = big ? (s!.newEarn >= 10 ? 38 : s!.newEarn >= 4 ? 30 : 23) * (narrow ? 0.85 : 1) : 7;
      return { r, s: s!, x: sx(s!.usd), y: sy(s!.newTop[1]!), size, big, icon: fresh[0]?.icon ?? null, dim: r.kind !== "consumer" };
    });
    spread(out.filter((p) => p.big), { x0: m.l, x1: w - 2, y0: m.t + 14, y1: h - m.b });
    return Object.assign(out, { sx, sy, xHi, yHi, Y_LO });
  }, [rows, scope, w]) as unknown as (Array<{ r: MarketRow; s: MarketRow["total"]; x: number; y: number; size: number; big: boolean; icon: string | null; dim: boolean }> & { sx: (v: number) => number; sy: (v: number) => number; xHi: number; yHi: number; Y_LO: number });

  const labels = useMemo(() => {
    const big = pts.filter((p) => p.big);
    const boxes = big.map((p) => ({ x0: p.x - p.size / 2, x1: p.x + p.size / 2, y0: p.y - p.size / 2, y1: p.y + p.size / 2 }));
    const order = [...big].sort((a, b) => Number(b.r.rival) - Number(a.r.rival) || Number(!!b.r.mark) - Number(!!a.r.mark));
    return placeLabels(order.map((p) => ({ key: p.r.id, x: p.x, y: p.y, r: p.size / 2, text: p.r.name })), boxes, { x0: m.l, x1: w - 4, y0: 4, y1: h - m.b }, narrow ? 11 : 12.5, narrow ? 12 : 40);
  }, [pts, w]);

  const cur = pts.find((p) => p.r.id === sel);
  const pick = (id: number | null) => { setSel(id); onHover?.(id); };
  const cc = scope === "all" ? "" : `?cc=${scope}`;
  return (
    <div ref={ref} className="relative select-none" onPointerLeave={(e) => { if (e.pointerType === "mouse") pick(null); }}>
      {w > 0 && pts.sx && (
        <svg width={w} height={h} role="img" aria-label="赛道地图：横轴是赛道月收入，纵轴是第二名新人的月收入，同样的数在下面的列表里" onClick={() => pick(null)}>
          {usdTicks(X_LO, pts.xHi).map((t) => (
            <g key={`x${t.v}`}><line x1={pts.sx(t.v)} x2={pts.sx(t.v)} y1={m.t} y2={h - m.b} stroke="var(--line)" /><text x={pts.sx(t.v)} y={h - m.b + 16} textAnchor="middle" fontSize={11} fill="var(--ink-3)">{t.text}</text></g>
          ))}
          {usdTicks(pts.Y_LO, pts.yHi).map((t) => (
            <g key={`y${t.v}`}><line x1={m.l} x2={w - m.r} y1={pts.sy(t.v)} y2={pts.sy(t.v)} stroke="var(--line)" /><text x={m.l - 6} y={pts.sy(t.v) + 4} textAnchor="end" fontSize={11} fill="var(--ink-3)">{t.text}</text></g>
          ))}
          <text x={w - m.r} y={h - 6} textAnchor="end" fontSize={12} fill="var(--ink-2)">整个赛道一个月</text>
          <text x={m.l + 6} y={m.t + 10} fontSize={12} fill="var(--ink-2)">第二名新人一个月</text>
          {[...pts].reverse().map((p) => {
            const on = sel === p.r.id, half = p.size / 2, clip = `c${p.r.id}`;
            return (
              <g key={p.r.id} opacity={sel !== null && !on ? 0.35 : p.dim ? 0.4 : 1} style={{ cursor: "pointer", transition: "opacity 120ms" }}
                onPointerEnter={(e) => { if (e.pointerType === "mouse") pick(p.r.id); }}
                onClick={(e) => { e.stopPropagation(); if ((e.nativeEvent as PointerEvent).pointerType === "mouse" || on) navigate(`/m/${p.r.id}${cc}`); else pick(p.r.id); }}>
                <circle cx={p.x} cy={p.y} r={Math.max(12, half)} fill="transparent" />
                {p.big && p.icon ? (
                  <>
                    <clipPath id={clip}><rect x={p.x - half} y={p.y - half} width={p.size} height={p.size} rx={p.size * 0.23} /></clipPath>
                    <rect x={p.x - half - 1.5} y={p.y - half - 1.5} width={p.size + 3} height={p.size + 3} rx={p.size * 0.26} fill="var(--surface-2)" stroke={p.r.rival || p.r.mark?.mark === "follow" ? "var(--ink)" : "var(--line)"} strokeWidth={p.r.rival || p.r.mark?.mark === "follow" ? 2 : 1} />
                    <image href={iconAt(p.icon, 40)} x={p.x - half} y={p.y - half} width={p.size} height={p.size} clipPath={`url(#${clip})`} preserveAspectRatio="xMidYMid slice" />
                  </>
                ) : <circle cx={p.x} cy={p.y} r={on ? 5 : 3.5} fill={on ? "var(--ink)" : "var(--mute)"} />}
              </g>
            );
          })}
          <g pointerEvents="none">
            {pts.map((p) => { const l = labels.get(p.r.id); return l && <text key={p.r.id} x={l.x} y={l.y + 4} textAnchor={l.anchor} fontSize={narrow ? 11 : 12.5} fontWeight={p.r.rival || p.r.mark?.mark === "follow" ? 700 : 500} fill="var(--ink)" opacity={sel !== null && sel !== p.r.id ? 0.25 : p.dim ? 0.5 : 1} stroke="var(--surface)" strokeWidth={3} paintOrder="stroke">{p.r.name}</text>; })}
          </g>
        </svg>
      )}
      {cur && (
        <div className="pointer-events-none absolute z-10 w-64 rounded-xl border border-line bg-surface p-3 text-sm shadow-lg"
          style={{ left: Math.min(Math.max(4, cur.x + (cur.x > w / 2 ? -276 : 20)), w - 260), top: Math.min(Math.max(4, cur.y - 60), h - 170) }}>
          <div className="font-semibold">{cur.r.name}</div>
          <dl className="tabular mt-1.5 grid grid-cols-[1fr_auto] gap-y-0.5 text-ink-2">
            <dt>第二名新人</dt><dd className="text-ink">{fmtUsd(cur.s.newTop[1]!)}</dd>
            <dt>新人一共</dt><dd className="text-ink">{fmtUsd(cur.s.newUsd)}</dd>
            <dt>整个赛道</dt><dd className="text-ink">{fmtUsd(cur.s.usd)}</dd>
            <dt>在赚钱的新人</dt><dd className="text-ink">{cur.s.newEarn}个</dd>
          </dl>
          {narrow && <div className="mt-2 text-ink-3">再点一下打开</div>}
        </div>
      )}
    </div>
  );
}
