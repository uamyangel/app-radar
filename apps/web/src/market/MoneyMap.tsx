import { useMemo, useState } from "react";
import type { MarketRow, MarketSide } from "../../functions/_lib/types.ts";
import { CC_ZH, fmtUsd } from "../lib/money.ts";
import { navigate } from "../lib/router.ts";
import { clip, iconAt, placeLabels, spread, usdTicks, useWidth, type Scope } from "./bits.tsx";

type Pt = { r: MarketRow; s: MarketSide; x: number; y: number; size: number; icon: string | null; app: string; mine: boolean };
const LOG = Math.log;

/**
 * 赛道地图：横轴是赛道一个月一共多少钱，纵轴是第二名新人一个月赚多少，都是对数轴，越靠右上越值得看。
 * 点用这个赛道赚得最多的新人的图标，一样大；放不下名字的画成小点，指着能看到是谁。第二名上榜不到 8 天的也只画小点。
 */
export function MoneyMap({ rows, scope }: { rows: { r: MarketRow; s: MarketSide }[]; scope: Scope }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [sel, setSel] = useState<number | null>(null);
  const narrow = w < 640;
  const h = narrow ? 440 : 560, size = narrow ? 24 : 30, font = narrow ? 11 : 12.5;
  const m = { l: narrow ? 40 : 52, r: 10, t: 30, b: 44 };

  const g = useMemo(() => {
    if (!w) return null;
    const val = (x: { s: MarketSide }) => x.s.second?.usd ?? 0, isMine = (r: MarketRow) => r.rival || r.mark?.mark === "follow";
    const any = rows.filter((x) => val(x) >= 1000), all = any.filter((x) => x.s.second!.solid).sort((a, b) => val(b) - val(a));
    const xs = [...new Set([...all.filter((x) => isMine(x.r)), ...all.slice(0, narrow ? 26 : 72)])];
    if (xs.length < 2) return null;
    const topOf = (r: MarketRow) => (scope === "all" ? r.fresh[0] : [...r.fresh].sort((a, b) => (b.usd[scope] ?? 0) - (a.usd[scope] ?? 0))[0]);
    const usd = any.map((x) => x.s.usd), sec = any.map(val);
    const xLo = Math.min(...usd) / 1.25, xHi = Math.max(...usd) * 1.35, yLo = Math.min(...sec) / 1.2, yHi = Math.max(...sec) * 1.2;
    const sx = (v: number) => m.l + ((LOG(v) - LOG(xLo)) / (LOG(xHi) - LOG(xLo))) * (w - m.l - m.r);
    const sy = (v: number) => h - m.b - ((LOG(v) - LOG(yLo)) / (LOG(yHi) - LOG(yLo))) * (h - m.t - m.b);
    const bounds = { x0: m.l + 2, x1: w - 2, y0: m.t + 2, y1: h - m.b - 2 };
    let pts: Pt[] = [], labels = new Map<number, { x: number; y: number; anchor: "start" | "end" | "middle" }>();
    // 放不下名字的拿掉，剩下的重新排一次，直到每个都有名字
    for (let left = xs, k = 0; k < 24; k++) {
      pts = left.map(({ r, s }) => {
        const top = topOf(r);
        return { r, s, x: sx(s.usd), y: sy(s.second!.usd), size, icon: top?.icon ?? null, app: top?.name ?? "", mine: isMine(r) };
      });
      spread(pts, bounds, narrow ? 4 : 6);
      const boxes = pts.map((p) => ({ x0: p.x - size / 2 - 1, x1: p.x + size / 2 + 1, y0: p.y - size / 2 - 1, y1: p.y + size / 2 + 1 }));
      labels = placeLabels([...pts].sort((a, b) => Number(b.mine) - Number(a.mine)).map((p) => ({ key: p.r.id, x: p.x, y: p.y, r: size / 2, text: p.r.name })), boxes, { ...bounds, x1: w }, font, 99);
      const bare = left.filter((x) => !labels.has(x.r.id));
      if (!bare.length) break;
      // 一次只拿掉一部分（排在后面的先走），空出来的地方可能够别人放名字
      const out = new Set(bare.slice(-Math.max(1, Math.ceil(bare.length / 4))));
      left = left.filter((x) => !out.has(x));
    }
    pts = pts.filter((p) => labels.has(p.r.id));
    const dots: Pt[] = any.filter((x) => !labels.has(x.r.id)).map(({ r, s }) => ({ r, s, x: sx(s.usd), y: sy(s.second!.usd), size: 7, icon: null, app: topOf(r)?.name ?? "", mine: isMine(r) }));
    return { pts, dots, labels, sx, sy, xLo, xHi, yLo, yHi };
  }, [rows, scope, w]);

  const cur = g && [...g.pts, ...g.dots].find((p) => p.r.id === sel);
  const cc = scope === "all" ? "" : `?cc=${scope}`;
  if (w > 0 && !g) return <div ref={ref} />;
  return (
    <div ref={ref} className="relative select-none" style={{ minHeight: h }} onPointerLeave={(e) => { if (e.pointerType === "mouse") setSel(null); }}>
      {g && (
        <svg width={w} height={h} role="img" aria-label="赛道地图，小圆点是放不下名字的赛道：横轴是赛道月收入，纵轴是第二名新人的月收入，同样的数在下面的列表里" onClick={() => setSel(null)}>
          {usdTicks(g.xLo, g.xHi).map((t) => (
            <g key={`x${t.v}`}><line x1={g.sx(t.v)} x2={g.sx(t.v)} y1={m.t} y2={h - m.b} stroke="var(--line)" /><text x={g.sx(t.v)} y={h - m.b + 16} textAnchor="middle" fontSize={11} fill="var(--ink-3)">{t.text}</text></g>
          ))}
          {usdTicks(g.yLo, g.yHi).map((t) => (
            <g key={`y${t.v}`}><line x1={m.l} x2={w - m.r} y1={g.sy(t.v)} y2={g.sy(t.v)} stroke="var(--line)" /><text x={m.l - 6} y={g.sy(t.v) + 4} textAnchor="end" fontSize={11} fill="var(--ink-3)">{t.text}</text></g>
          ))}
          <text x={0} y={14} fontSize={12.5} fill="var(--ink-2)">↑ 第二名新人一个月赚</text>
          <text x={w - 2} y={h - 6} textAnchor="end" fontSize={12.5} fill="var(--ink-2)">整个赛道一个月 →</text>
          {g.dots.map((p) => (
            <g key={p.r.id} opacity={sel !== null && sel !== p.r.id ? 0.3 : 1} style={{ cursor: "pointer" }} onPointerEnter={(e) => { if (e.pointerType === "mouse") setSel(p.r.id); }}
              onClick={(e) => { e.stopPropagation(); if ((e.nativeEvent as PointerEvent).pointerType === "mouse" || sel === p.r.id) navigate(`/m/${p.r.id}${cc}`); else setSel(p.r.id); }}>
              <circle cx={p.x} cy={p.y} r={9} fill="transparent" />
              <circle cx={p.x} cy={p.y} r={3.5} fill={sel === p.r.id ? "var(--ink)" : "var(--mute)"} stroke="var(--surface)" strokeWidth={1} />
            </g>
          ))}
          {[...g.pts].reverse().map((p) => {
            const on = sel === p.r.id, half = size / 2, id = `c${p.r.id}`;
            return (
              <g key={p.r.id} opacity={sel !== null && !on ? 0.3 : 1} style={{ cursor: "pointer", transition: "opacity 120ms" }}
                onPointerEnter={(e) => { if (e.pointerType === "mouse") setSel(p.r.id); }}
                onClick={(e) => { e.stopPropagation(); if ((e.nativeEvent as PointerEvent).pointerType === "mouse" || on) navigate(`/m/${p.r.id}${cc}`); else setSel(p.r.id); }}>
                <clipPath id={id}><rect x={p.x - half} y={p.y - half} width={size} height={size} rx={size * 0.23} /></clipPath>
                <rect x={p.x - half - 1.5} y={p.y - half - 1.5} width={size + 3} height={size + 3} rx={size * 0.27} fill="var(--surface-2)" stroke={p.mine ? "var(--ink)" : "var(--line)"} strokeWidth={p.mine ? 2 : 1} />
                <text x={p.x} y={p.y + 4.5} textAnchor="middle" fontSize={13} fontWeight={600} fill="var(--ink-3)">{[...p.app][0]}</text>
                {p.icon && <image href={iconAt(p.icon, 40)} x={p.x - half} y={p.y - half} width={size} height={size} clipPath={`url(#${id})`} preserveAspectRatio="xMidYMid slice" />}
                {(() => { const l = g.labels.get(p.r.id)!; return <text x={l.x} y={l.y + 4} textAnchor={l.anchor} fontSize={font} fontWeight={p.mine ? 700 : 500} fill="var(--ink)" stroke="var(--surface)" strokeWidth={3} paintOrder="stroke">{p.r.name}</text>; })()}
              </g>
            );
          })}
        </svg>
      )}
      {cur && (
        <div className="pointer-events-none absolute z-10 w-72 rounded-xl border border-line bg-surface p-3 text-sm shadow-lg"
          style={{ left: Math.min(Math.max(0, cur.x + (cur.x > w / 2 ? -306 : 22)), Math.max(0, w - 290)), top: Math.min(Math.max(4, cur.y - 60), h - 200) }}>
          <div className="text-[15px] font-semibold">{cur.r.name}</div>
          {(scope === "all" ? cur.r.headline : cur.r.heads[scope]) && <p className="mt-0.5 text-pretty">{scope === "all" ? cur.r.headline : cur.r.heads[scope]}</p>}
          <dl className="tabular mt-2 grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 text-ink-2">
            <dt>第二名新人{scope === "all" && `，${CC_ZH[cur.s.second!.cc]}`}</dt><dd className="text-right text-ink">{fmtUsd(cur.s.second!.usd)}</dd>
            <dt>新人一共</dt><dd className="text-right text-ink">{fmtUsd(cur.s.newUsd)}</dd>
            <dt>整个赛道</dt><dd className="text-right text-ink">{fmtUsd(cur.s.usd)}</dd>
          </dl>
          {!cur.s.second!.solid ? <p className="mt-1.5 text-ink-3">第二名还没站住：上榜{cur.s.second!.days}天{cur.s.second!.stars ? `，${cur.s.second!.stars.toFixed(1)}星` : ""}</p> : cur.icon && <p className="mt-1.5 truncate text-ink-3">图标是第一名新人{clip(cur.app, 12)}</p>}
          {narrow && <p className="text-ink-3">再点一下打开</p>}
        </div>
      )}
    </div>
  );
}
