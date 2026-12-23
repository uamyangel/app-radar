import { useMemo, useState } from "react";
import { baits, spotOf, THIN_DAYS, type MarketApp, type Spot } from "@app-radar/shared/markets";
import { ageOf, chartNote, fmtUsd, thin } from "../lib/money.ts";
import { navigate } from "../lib/router.ts";
import { clip, iconAt, placeLabels, spread, usdTicks, useWidth, type Scope } from "./bits.tsx";

const FLOOR = 500;
type Kind = "new" | "bait" | "old";
const kindOf = (a: MarketApp): Kind => (!a.indie ? "old" : baits(a.reviews) ? "bait" : "new");
export const baitText = (r: { n: number; charged: number }) => `近4个月${r.n}条评论，${r.charged}条说被扣费或被骗`;
const TICKS: [number, string][] = [[1, "1个月"], [3, "3个月"], [12, "1年"], [36, "3年"], [120, "10年"]];
type Pt = { a: MarketApp; spot: Spot; kind: Kind; months: number; x: number; y: number; size: number };

/** 横轴是上架多久（右边最新，对数），纵轴是一个月赚多少：一眼看出钱在老产品手里还是新人手里 */
export function AgeChart({ apps, scope, asOf }: { apps: MarketApp[]; scope: Scope; asOf: string }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [sel, setSel] = useState<number | null>(null);
  const narrow = w < 640, h = narrow ? 350 : 420;
  const m = { l: narrow ? 46 : 52, r: 18, t: 28, b: 30 };
  const g = useMemo(() => {
    const all = apps.flatMap((a) => { const spot = spotOf(a.by, scope); return spot && spot.usd >= FLOOR ? [{ a, spot, kind: kindOf(a), months: Math.max(0.4, a.released ? (Date.parse(asOf) - Date.parse(a.released)) / 2_629_800_000 : 120) }] : []; })
      .sort((p, q) => q.spot.usd - p.spot.usd);
    // 放不下几十个图标：新人、老产品各留收入靠前的
    const xs = [...all.filter((x) => x.kind !== "old").slice(0, narrow ? 20 : 32), ...all.filter((x) => x.kind === "old").slice(0, narrow ? 14 : 28)].sort((p, q) => q.spot.usd - p.spot.usd);
    if (!w || xs.length < 3) return null;
    const oldest = Math.max(40, ...xs.map((x) => x.months)) * 1.1, yHi = Math.max(...xs.map((x) => x.spot.usd)) * 1.5, L = Math.log;
    const LO = Math.max(FLOOR, Math.min(...xs.map((x) => x.spot.usd)) / 1.6);
    const sx = (mo: number) => w - m.r - 10 - ((L(mo) - L(0.4)) / (L(oldest) - L(0.4))) * (w - m.l - m.r - 24);
    const sy = (v: number) => h - m.b - 6 - ((L(v) - L(LO)) / (L(yHi) - L(LO))) * (h - m.t - m.b - 12);
    const pts: Pt[] = xs.map((x) => ({ ...x, x: sx(x.months), y: sy(x.spot.usd), size: narrow ? 24 : 28 }));
    spread(pts, { x0: m.l, x1: w - m.r + 8, y0: m.t + 2, y1: h - m.b }, 6);
    const boxes = pts.map((p) => ({ x0: p.x - p.size / 2 - 2, x1: p.x + p.size / 2 + 2, y0: p.y - p.size / 2 - 2, y1: p.y + p.size / 2 + 2 }));
    const order = [...pts.filter((p) => p.kind === "new").slice(0, narrow ? 5 : 9), ...pts.filter((p) => p.kind !== "new").slice(0, narrow ? 4 : 8)];
    const labels = placeLabels(order.map((p) => ({ key: p.a.id, x: p.x, y: p.y, r: p.size / 2, text: clip(p.a.name, 9) })), boxes, { x0: m.l, x1: w, y0: m.t, y1: h - m.b }, 12, 20);
    const on = TICKS.filter(([mo]) => mo < oldest).map(([mo, text]) => ({ mo, text }));
    return { sx, sy, LO, yHi, pts, labels, ticks: on };
  }, [apps, scope, w, asOf]);
  const cur = g?.pts.find((p) => p.a.id === sel);
  return (
    <div>
      <div ref={ref} className="relative select-none" style={{ minHeight: g ? h : 0 }} onPointerLeave={(e) => { if (e.pointerType === "mouse") setSel(null); }}>
        {g && (
          <svg width={w} height={h} role="img" aria-label="每个App上架多久、一个月赚多少，收入靠前的在下面的列表里有同样的数" onClick={() => setSel(null)}>
            <rect x={g.sx(12)} y={m.t} width={w - m.r - g.sx(12) + 8} height={h - m.b - m.t} fill="var(--new-soft)" opacity={0.55} rx={10} />
            <text x={w - m.r + 6} y={16} textAnchor="end" fontSize={12.5} fill="var(--new)" fontWeight={600}>一年内上架</text>
            <text x={0} y={16} fontSize={12.5} fill="var(--ink-2)">↑ 一个月赚</text>
            {usdTicks(g.LO, g.yHi).map((t) => <g key={t.v}><line x1={m.l} x2={w - m.r + 8} y1={g.sy(t.v)} y2={g.sy(t.v)} stroke="var(--line)" /><text x={m.l - 6} y={g.sy(t.v) + 4} textAnchor="end" fontSize={11} fill="var(--ink-3)">{t.text}</text></g>)}
            {g.ticks.map(({ mo, text }, i) => <text key={mo} x={g.sx(mo)} y={h - 10} textAnchor="middle" fontSize={11} fill="var(--ink-3)">{i === g.ticks.length - 1 ? `上架${text}` : text}</text>)}
            {[...g.pts].reverse().sort((p, q) => Number(p.kind !== "old") - Number(q.kind !== "old")).map((p) => {
              const half = p.size / 2, on = sel === p.a.id, weak = thin(p.spot.days);
              return (
                <g key={p.a.id} opacity={sel !== null && !on ? 0.3 : 1} style={{ cursor: "pointer", transition: "opacity 120ms" }}
                  onPointerEnter={(e) => { if (e.pointerType === "mouse") setSel(p.a.id); }}
                  onClick={(e) => { e.stopPropagation(); if ((e.nativeEvent as PointerEvent).pointerType === "mouse" || on) open(p.a, scope); else setSel(p.a.id); }}>
                  <rect x={p.x - half - 2} y={p.y - half - 2} width={p.size + 4} height={p.size + 4} rx={p.size * 0.27} fill="var(--surface)" strokeWidth={p.kind === "old" ? 1 : 2} stroke={p.kind === "new" ? "var(--new)" : p.kind === "bait" ? "var(--ink-3)" : "var(--line)"} strokeDasharray={p.kind === "bait" ? "3 2.5" : undefined} />
                  {/* 图标没加载出来之前先看得到名字的第一个字 */}
                  <text x={p.x} y={p.y + 4.5} textAnchor="middle" fontSize={13} fontWeight={600} fill="var(--ink-3)">{[...p.a.name][0]}</text>
                  {p.a.icon && <g opacity={weak ? 0.38 : 1}><clipPath id={`a${p.a.id}`}><rect x={p.x - half} y={p.y - half} width={p.size} height={p.size} rx={p.size * 0.23} /></clipPath>
                    <image href={iconAt(p.a.icon, 32)} x={p.x - half} y={p.y - half} width={p.size} height={p.size} clipPath={`url(#a${p.a.id})`} /></g>}
                </g>
              );
            })}
            <g pointerEvents="none">{g.pts.map((p) => { const l = g.labels.get(p.a.id); return l && <text key={p.a.id} x={l.x} y={l.y + 4} textAnchor={l.anchor} fontSize={12} fontWeight={p.kind === "new" ? 600 : 400} fill="var(--ink)" stroke="var(--surface)" strokeWidth={3} paintOrder="stroke" opacity={sel !== null && sel !== p.a.id ? 0.2 : 1}>{clip(p.a.name, 9)}</text>; })}</g>
          </svg>
        )}
        {cur && (
          <div className="pointer-events-none absolute z-10 w-64 rounded-xl border border-line bg-surface p-3 text-sm shadow-lg"
            style={{ left: Math.min(Math.max(4, cur.x + (cur.x > w / 2 ? -278 : 22)), w - 260), top: Math.min(Math.max(4, cur.y - 40), h - 130) }}>
            <div className="font-semibold">{cur.a.name}</div>
            {cur.a.about && <div>{cur.a.about}</div>}
            <div className="tabular mt-1 text-ink-2">{[`一个月${fmtUsd(cur.spot.usd)}`, ageOf(cur.a.released, asOf)].filter(Boolean).join("，")}</div>
            {chartNote(cur.spot, asOf) && <div className="text-ink-2">{chartNote(cur.spot, asOf)}</div>}
            {baits(cur.a.reviews) && <div className="text-ink-2">{baitText(cur.a.reviews!)}</div>}
          </div>
        )}
      </div>
      {g && <Legend pts={g.pts} />}
    </div>
  );
}

/** 图例只写这张图上出现了的 */
function Legend({ pts }: { pts: Pt[] }) {
  const box = "inline-block h-3.5 w-3.5 rounded-[4px] border-2";
  const items = [
    pts.some((p) => p.kind === "new") && <><span className={`${box} border-new`} />新人：小团队，一年内上架</>,
    pts.some((p) => p.kind === "bait") && <><span className={`${box} border-dashed border-ink-3`} />差评集中骂扣费的新App</>,
    pts.some((p) => thin(p.spot.days)) && <><span className="inline-block h-3.5 w-3.5 rounded-[4px] bg-mute/60" />变淡的：近30天上榜不到{THIN_DAYS}天，还没站稳</>,
  ].filter(Boolean);
  return <ul className="mt-1 flex flex-wrap gap-x-5 gap-y-1 text-sm text-ink-3">{items.map((x, i) => <li key={i} className="flex items-center gap-1.5">{x}</li>)}</ul>;
}

function open(a: MarketApp, scope: Scope) {
  const cc = scope !== "all" ? scope : (Object.entries(a.usd).sort((x, y) => y[1] - x[1])[0]?.[0] ?? "us");
  navigate(`/app/${a.id}?country=${cc}`);
}
