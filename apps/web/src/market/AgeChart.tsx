import { useMemo, useState } from "react";
import { baits, type MarketApp } from "@app-radar/shared/markets";
import { ageOf, daysOf, fmtUsd, shortName } from "../lib/money.ts";
import { navigate } from "../lib/router.ts";
import { iconAt, placeLabels, spread, usdTicks, useWidth, type Scope } from "./bits.tsx";

const FLOOR = 500;
const ok = (a: MarketApp) => a.indie && !baits(a.reviews);
export const baitText = (r: { n: number; charged: number }) => `近4个月${r.n}条评论，${r.charged}条说被扣费或被骗`;
const TICKS: [number, string][] = [[1, "1个月"], [3, "3个月"], [12, "1年"], [36, "3年"], [120, "10年"]];

/** 横轴是上架多久（右边最新，对数），纵轴是一个月赚多少：一眼看出钱在老产品手里还是新人手里 */
export function AgeChart({ apps, scope, asOf }: { apps: MarketApp[]; scope: Scope; asOf: string }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [sel, setSel] = useState<number | null>(null);
  const narrow = w < 640, h = narrow ? 340 : 400;
  const m = { l: narrow ? 46 : 52, r: 18, t: 22, b: 34 };
  const g = useMemo(() => {
    const all = apps.map((a) => ({ a, usd: scope === "all" ? a.usdSum : a.usd[scope] ?? 0, months: Math.max(0.4, a.released ? (Date.parse(asOf) - Date.parse(a.released)) / 2_629_800_000 : 120) })).filter((x) => x.usd >= FLOOR).sort((p, q) => q.usd - p.usd);
    // 窄屏放不下几十个图标：新人、老产品各留收入靠前的，其余在下面的列表里
    const xs = narrow && all.length > 34 ? [...all.filter((x) => x.a.indie).slice(0, 20), ...all.filter((x) => !x.a.indie).slice(0, 14)] : all;
    if (!w || !xs.length) return null;
    const oldest = Math.max(40, ...xs.map((x) => x.months)) * 1.1, yHi = Math.max(...xs.map((x) => x.usd)) * 1.5;
    const LO = Math.max(FLOOR, Math.min(...xs.map((x) => x.usd)) / 1.6);
    const L = Math.log;
    const sx = (mo: number) => w - m.r - 10 - ((L(mo) - L(0.4)) / (L(oldest) - L(0.4))) * (w - m.l - m.r - 24);
    const sy = (v: number) => h - m.b - 6 - ((L(v) - L(LO)) / (L(yHi) - L(LO))) * (h - m.t - m.b - 12);
    const pts = xs.map((x) => ({ ...x, x: sx(x.months), y: sy(x.usd), size: (x.a.indie ? 30 : 24) * (narrow ? 0.85 : 1) })).sort((p, q) => q.usd - p.usd);
    spread(pts, { x0: m.l, x1: w - m.r + 8, y0: m.t, y1: h - m.b }, 6);
    const boxes = pts.map((p) => ({ x0: p.x - p.size / 2, x1: p.x + p.size / 2, y0: p.y - p.size / 2, y1: p.y + p.size / 2 }));
    const order = [...pts.filter((p) => ok(p.a)).slice(0, 6), ...pts.filter((p) => !ok(p.a)).slice(0, 5)];
    const labels = placeLabels(order.map((p) => ({ key: p.a.id, x: p.x, y: p.y, r: p.size / 2, text: shortName(p.a.name).slice(0, 18) })), boxes, { x0: m.l, x1: w, y0: 0, y1: h - m.b }, 12, narrow ? 6 : 10);
    return { sx, sy, LO, yHi, oldest, pts, labels };
  }, [apps, scope, w, asOf]);
  const cur = g?.pts.find((p) => p.a.id === sel);
  return (
    <div ref={ref} className="relative select-none" style={{ minHeight: h }} onPointerLeave={(e) => { if (e.pointerType === "mouse") setSel(null); }}>
      {g && (
        <svg width={w} height={h} role="img" aria-label="每个App上架多久、一个月赚多少，同样的数在下面的列表里" onClick={() => setSel(null)}>
          <rect x={g.sx(12)} y={m.t} width={w - m.r - g.sx(12) + 8} height={h - m.b - m.t} fill="var(--new-soft)" opacity={0.55} rx={10} />
          <text x={w - m.r} y={m.t - 8} textAnchor="end" fontSize={12} fill="var(--new)" fontWeight={600}>一年内上架</text>
          {usdTicks(g.LO, g.yHi).map((t) => <g key={t.v}><line x1={m.l} x2={w - m.r + 8} y1={g.sy(t.v)} y2={g.sy(t.v)} stroke="var(--line)" /><text x={m.l - 6} y={g.sy(t.v) + 4} textAnchor="end" fontSize={11} fill="var(--ink-3)">{t.text}</text></g>)}
          {TICKS.filter(([mo]) => mo < g.oldest).map(([mo, text]) => <text key={mo} x={g.sx(mo)} y={h - 14} textAnchor="middle" fontSize={11} fill="var(--ink-3)">{text}</text>)}
          <text x={m.l} y={m.t - 8} fontSize={12} fill="var(--ink-2)">一个月赚</text>
          <text x={m.l} y={h - 14} fontSize={12} fill="var(--ink-2)">上架</text>
          {[...g.pts].reverse().sort((p, q) => Number(p.a.indie) - Number(q.a.indie)).map((p) => {
            const half = p.size / 2, on = sel === p.a.id;
            return (
              <g key={p.a.id} opacity={sel !== null && !on ? 0.3 : 1} style={{ cursor: "pointer", transition: "opacity 120ms" }}
                onPointerEnter={(e) => { if (e.pointerType === "mouse") setSel(p.a.id); }}
                onClick={(e) => { e.stopPropagation(); if ((e.nativeEvent as PointerEvent).pointerType === "mouse" || on) open(p.a, scope); else setSel(p.a.id); }}>
                <rect x={p.x - half - 2} y={p.y - half - 2} width={p.size + 4} height={p.size + 4} rx={p.size * 0.27} fill="var(--surface)" strokeWidth={ok(p.a) ? 2 : 1} stroke={ok(p.a) ? "var(--new)" : baits(p.a.reviews) && p.a.indie ? "var(--ink-3)" : "var(--line)"} strokeDasharray={p.a.indie && !ok(p.a) ? "3 2" : undefined} />
                {p.a.icon && <><clipPath id={`a${p.a.id}`}><rect x={p.x - half} y={p.y - half} width={p.size} height={p.size} rx={p.size * 0.23} /></clipPath>
                  <image href={iconAt(p.a.icon, 32)} x={p.x - half} y={p.y - half} width={p.size} height={p.size} clipPath={`url(#a${p.a.id})`} /></>}
              </g>
            );
          })}
          <g pointerEvents="none">{g.pts.map((p) => { const l = g.labels.get(p.a.id); return l && <text key={p.a.id} x={l.x} y={l.y + 4} textAnchor={l.anchor} fontSize={12} fontWeight={ok(p.a) ? 600 : 400} fill="var(--ink)" stroke="var(--surface)" strokeWidth={3} paintOrder="stroke" opacity={sel !== null && sel !== p.a.id ? 0.2 : 1}>{shortName(p.a.name).slice(0, 18)}</text>; })}</g>
        </svg>
      )}
      {!g && w > 0 && <p className="py-16 text-center text-ink-3">这个国家还没有App在这个赛道赚到钱。</p>}
      {cur && (
        <div className="pointer-events-none absolute z-10 w-60 rounded-xl border border-line bg-surface p-3 text-sm shadow-lg"
          style={{ left: Math.min(Math.max(4, cur.x + (cur.x > w / 2 ? -262 : 22)), w - 244), top: Math.min(Math.max(4, cur.y - 40), h - 110) }}>
          <div className="font-semibold">{shortName(cur.a.name)}</div>
          <div className="truncate text-ink-3">{cur.a.developer}</div>
          <div className="tabular mt-1 text-ink-2">{[`${fmtUsd(cur.usd)}一个月`, ageOf(cur.a.released, asOf), daysOf(cur.a.days)].filter(Boolean).join("，")}</div>
          {baits(cur.a.reviews) && <div className="text-ink-2">{baitText(cur.a.reviews!)}</div>}
        </div>
      )}
    </div>
  );
}

function open(a: MarketApp, scope: Scope) {
  const cc = scope !== "all" ? scope : (Object.entries(a.usd).sort((x, y) => y[1] - x[1])[0]?.[0] ?? "us");
  navigate(`/app/${a.id}?country=${cc}`);
}
