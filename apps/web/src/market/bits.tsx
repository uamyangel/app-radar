import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { Cc, MarketMark, MarketSide } from "../../functions/_lib/types.ts";
import { Lightbox } from "../components/Lightbox.tsx";
import { clearCache, postJson } from "../lib/api.ts";
import { CC_ZH, fmtUsd, thin, trend } from "../lib/money.ts";
import { navigate } from "../lib/router.ts";

export type Scope = Cc | "all";
export const SCOPES: Scope[] = ["all", "us", "jp", "cn"];
/** 筛选、排序、展开多少都放在地址里：刷新、返回、发链接都还在 */
export function setParam(key: string, value: string | null) {
  const p = new URLSearchParams(location.search);
  if (value === null) p.delete(key); else p.set(key, value);
  navigate(location.pathname + (p.size ? `?${p}` : ""), { replace: true });
}
export const scopeOf = (search: string): Scope => { const v = new URLSearchParams(search).get("cc") as Scope; return SCOPES.includes(v) ? v : "all"; };

/** 逗号隔开的一串短语：只在逗号后面折行，「季」和「¥128」不拆开 */
export const Phrases = ({ text }: { text: string }) => <>{text.split(/(?<=，)/).map((x, i) => <span key={i} className={x.length > 22 ? "" : "whitespace-nowrap"}>{x}</span>)}</>;

/** 开关：按下去的变实心 */
export const Toggle = ({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) => (
  <button aria-pressed={on} onClick={onClick} className={`h-8 shrink-0 rounded-lg border px-3 text-sm ${on ? "border-ink bg-ink text-surface" : "border-line text-ink-2 hover:border-ink-3"}`}>{children}</button>
);

/** 看三国合计还是某一国 */
export function ScopeTabs({ value, available }: { value: Scope; available?: Scope[] }) {
  const go = (cc: Scope) => setParam("cc", cc === "all" ? null : cc);
  return (
    <div className="inline-flex rounded-lg bg-surface-2 p-0.5 text-sm" role="radiogroup" aria-label="国家">
      {SCOPES.filter((c) => c === "all" || !available || available.includes(c)).map((c) => (
        <button key={c} role="radio" aria-checked={c === value} onClick={() => go(c)}
          className={`h-8 rounded-md px-3 ${c === value ? "bg-surface font-medium text-ink shadow-sm" : "text-ink-2 hover:text-ink"}`}>{CC_ZH[c]}</button>
      ))}
    </div>
  );
}

/** 整条是赛道的钱，绿的一段是新人拿到的，紧跟着的斜纹是扣费投诉集中的新人拿到的 */
export function ShareBar({ side, height = 8, className = "" }: { side: Pick<MarketSide, "usd" | "newUsd" | "baitUsd">; height?: number; className?: string }) {
  const p = side.usd ? Math.min(100, (100 * side.newUsd) / side.usd) : 0, b = side.usd ? Math.min(100 - p, (100 * side.baitUsd) / side.usd) : 0;
  return (
    <div className={`${className.includes("hidden") ? "" : "flex"} w-full overflow-hidden rounded-full bg-mute/60 ${className}`} style={{ height }} role="img" aria-label={`新人占${Math.round(p)}%${b >= 1 ? `，扣费投诉集中的新人另占${Math.round(b)}%` : ""}`}>
      <div className="grow-in h-full shrink-0 bg-new" style={{ width: `${Math.max(p, p > 0 ? 1.5 : 0)}%` }} />
      {b >= 1 && <div className="hatch h-full shrink-0" style={{ width: `${b}%` }} />}
    </div>
  );
}
/** 条里三种颜色各是谁的钱 */
export const BarLegend = ({ className = "" }: { className?: string }) => (
  <ul className={`flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink-3 ${className}`}>
    {([["bg-new", "新人的钱"], ["hatch", "差评集中骂扣费的新App，不算新人"], ["bg-mute/60", "其余"]] as const).map(([c, t]) => <li key={t} className="flex items-center gap-1.5"><span className={`inline-block h-2 w-4 rounded-full ${c}`} />{t}</li>)}
  </ul>
);
/** 看得见的还不到一家上榜门槛：真正多大看不出来，只能说至少 */
export const atLeast = (s: MarketSide) => s.usd > 0 && s.usd < s.floor;
/** 这个国家没有一个 App 在畅销榜时的数 */
export const NONE: MarketSide = { usd: 0, prev: null, newUsd: 0, baitUsd: 0, thinUsd: 0, apps: 0, newEarn: 0, steady: 0, held: 0, solo: 0, leader: null, first: 0, second: null, just: null, floor: 0, top: 0, p3: null, p10: null };
/** 上架过多少同类、几个赚到钱：没查过、搜到的还没有在赚的多，或者搜满了却数不出几个（新品被老产品挤在后面），就不说 */
export const oddsOf = (tried: { n: number; capped: boolean } | undefined, earn: number) => (tried && tried.n >= Math.max(tried.capped ? 20 : 5, earn) ? tried : null);
export const pct = (a: number, b: number) => { const p = b ? (100 * a) / b : 0; return p > 0 && p < 1 ? "不到1%" : `${Math.round(p)}%`; };

/** dash：表格里没有数时占位；别处没有就什么都不显示。days：近 30 天上榜几天，没站稳的收入多半是补的，不说涨跌 */
export function Trend({ now, prev, week, days, className = "", dash = false }: { now: number; prev: number | null; week?: number | null; days?: number; className?: string; dash?: boolean }) {
  const t = days !== undefined && thin(days) ? null : trend(now, prev, week ?? undefined);
  if (!t) return dash ? <span className={`text-ink-3 ${className}`}>–</span> : null;
  return <span className={`${t.dir === 0 ? "text-ink-3" : "text-ink"} ${className}`}>{t.dir !== 0 && <span aria-hidden="true" className="mr-0.5 text-[0.75em]">{t.dir > 0 ? "▲" : "▼"}</span>}{t.text}</span>;
}

/** 流水线存的「那天在不在榜」，一天一个 0 或 1 */
export const seenOf = (on: string | undefined) => (on ? [...on].map((c) => c === "1") : undefined);

/** 小走势。seen：那天在不在榜，不在榜的日子收入是补的，画成浅色 */
export function Spark({ data, seen, w = 72, h = 24, color = "var(--new)" }: { data: number[]; seen?: boolean[]; w?: number; h?: number; color?: string }) {
  const max = Math.max(...data, 1);
  const x = (i: number) => (i * (w - 4)) / Math.max(1, data.length - 1) + 2, y = (v: number) => h - 3 - (v / max) * (h - 6);
  const at = (v: number, i: number) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`;
  const d = data.map((v, i) => `${i ? "L" : "M"}${at(v, i)}`).join("");
  const solid = seen ? data.map((v, i) => (i && seen[i] && seen[i - 1] ? `M${at(data[i - 1]!, i - 1)}L${at(v, i)}` : "")).join("") : d;
  const on = !seen || !!seen[data.length - 1];
  return (
    <svg width={w} height={h} aria-hidden="true" className="shrink-0 overflow-visible">
      {seen && <path d={d} fill="none" stroke={color} strokeWidth={1.25} opacity={0.35} />}
      <path d={solid} fill="none" stroke={color} strokeWidth={1.75} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={x(data.length - 1)} cy={y(data[data.length - 1] ?? 0)} r={2.5} fill={on ? color : "var(--surface)"} stroke={color} strokeWidth={on ? 0 : 1.25} />
    </svg>
  );
}

/** 关注 / 不做，都能撤；写一句原因，以后看得懂当时为什么 */
export function MarkButtons({ marketId, initial, onChange }: { marketId: number; initial: MarketMark; onChange?: (m: MarketMark) => void }) {
  const [mark, setMark] = useState<MarketMark>(initial);
  const [note, setNote] = useState(initial?.note ?? "");
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { setMark(initial); setNote(initial?.note ?? ""); }, [marketId, initial]);
  const save = async (next: MarketMark) => {
    const before = mark;
    setMark(next); setErr(null);
    try {
      await postJson("/api/market-marks", { marketId, mark: next?.mark ?? null, note: next?.note ?? null });
      clearCache("/api/markets");
      onChange?.(next);
    } catch (e) { setMark(before); setErr((e as Error).message); }
  };
  const btn = (k: "follow" | "drop", text: string) => {
    const on = mark?.mark === k;
    return <button key={k} aria-pressed={on} onClick={() => save(on ? null : { mark: k, note: note || null })}
      className={`h-9 rounded-lg border px-3.5 text-sm ${on ? "border-ink bg-ink text-surface" : "border-line text-ink hover:border-ink-3"}`}>{on ? (k === "follow" ? "已关注" : "✓ 不做") : text}</button>;
  };
  // 备注框出现在按钮的另一侧（窄屏在下面一行），点完按钮不挪位置
  return (
    <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row-reverse sm:items-center">
      <div className="flex shrink-0 gap-2">{btn("follow", "关注")}{btn("drop", "不做")}</div>
      {mark && <input value={note} onChange={(e) => setNote(e.target.value)} onBlur={() => { if ((mark.note ?? "") !== note.trim()) save({ mark: mark.mark, note: note.trim() || null }); }}
        onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} placeholder="记一句为什么" aria-label="备注" maxLength={500}
        className="h-9 w-full min-w-0 rounded-lg border border-line bg-surface px-3 text-sm placeholder:text-ink-3 focus:outline-2 focus:outline-accent sm:w-72" />}
      {err && <span role="alert" className="text-sm text-down">{err}</span>}
    </div>
  );
}

const sized = (u: string, w: number) => u.replace(/\/\d+x\d+bb\.(jpg|png)$/, `/${w}x0w.$1`);
/** 商店截图：横着滑，点开放大 */
export function Shots({ urls, h = 220, name, small = false }: { urls: string[]; h?: number; name: string; /** 列表里一屏好几个 App，窄屏放矮一点 */ small?: boolean }) {
  const [open, setOpen] = useState<number | null>(null);
  if (!urls.length) return null;
  return (
    <>
      <div className="strip flex gap-2">
        {urls.map((u, i) => (
          <button key={u} onClick={() => setOpen(i)} className="shrink-0 cursor-zoom-in" aria-label={`放大${name}的第${i + 1}张截图`}>
            <img src={sized(u, 300)} alt="" loading="lazy" style={{ "--h": `${h}px` } as CSSProperties} className={`${small ? "h-[150px] sm:h-(--h)" : "h-(--h)"} w-auto min-w-16 rounded-xl border border-line bg-surface-2 object-cover`} />
          </button>
        ))}
      </div>
      {open !== null && <Lightbox images={urls.map((u) => ({ thumb: sized(u, 300), full: sized(u, 1290) }))} start={open} onClose={() => setOpen(null)} />}
    </>
  );
}

/** 量容器宽度，图按实际像素画，字号不随屏幕缩放 */
export function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.round(e!.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

export const iconAt = (url: string | null, px: number) => url?.replace(/\/\d+x\d+bb\.(jpg|png)$/, `/${px * 2}x${px * 2}bb.$1`) ?? "";

type Box = { x0: number; y0: number; x1: number; y1: number };
const hit = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
const textW = (s: string, size: number) => [...s].reduce((n, c) => n + (c.charCodeAt(0) > 0x2e80 ? size : size * 0.58), 0);

/** 名字太长就截断，带省略号 */
export const clip = (s: string, n = 16) => { const c = [...s]; let w = 0; for (let i = 0; i < c.length; i++) { w += c[i]!.charCodeAt(0) > 0x2e80 ? 2 : 1; if (w > n * 2) return `${c.slice(0, Math.max(1, i - 1)).join("").trimEnd()}…`; } return s; };

/** 给图上的点放名字：按优先级依次试右、左、下、上，放不下就不放（悬停和下面的列表里都有） */
export function placeLabels(pts: { key: number; x: number; y: number; r: number; text: string }[], obstacles: Box[], bounds: Box, size: number, max: number) {
  const taken: Box[] = [...obstacles];
  const out = new Map<number, { x: number; y: number; anchor: "start" | "end" | "middle" }>();
  for (const p of pts) {
    if (out.size >= max) break;
    const w = textW(p.text, size), h = size * 1.2;
    const tries = [
      { anchor: "start" as const, x: p.x + p.r + 5, y: p.y, b: { x0: p.x + p.r + 3, x1: p.x + p.r + 7 + w, y0: p.y - h / 2, y1: p.y + h / 2 } },
      { anchor: "end" as const, x: p.x - p.r - 5, y: p.y, b: { x0: p.x - p.r - 7 - w, x1: p.x - p.r - 3, y0: p.y - h / 2, y1: p.y + h / 2 } },
      { anchor: "middle" as const, x: p.x, y: p.y + p.r + h / 2 + 2, b: { x0: p.x - w / 2, x1: p.x + w / 2, y0: p.y + p.r + 2, y1: p.y + p.r + h + 2 } },
      { anchor: "middle" as const, x: p.x, y: p.y - p.r - h / 2 - 2, b: { x0: p.x - w / 2, x1: p.x + w / 2, y0: p.y - p.r - h - 2, y1: p.y - p.r - 2 } },
    ];
    const ok = tries.find((t) => t.b.x0 >= bounds.x0 && t.b.x1 <= bounds.x1 && t.b.y0 >= bounds.y0 && t.b.y1 <= bounds.y1 && !taken.some((k) => hit(k, t.b)));
    if (ok) { taken.push(ok.b); out.set(p.key, { x: ok.x, y: ok.y, anchor: ok.anchor }); }
  }
  return out;
}

/** 对数轴的刻度：先放整十倍，不够三个就加上 3 倍的，再不够加 2 和 5 倍的 */
export function usdTicks(lo: number, hi: number) {
  const at = (ms: number[]) => [1e3, 1e4, 1e5, 1e6, 1e7, 1e8].flatMap((d) => ms.map((k) => d * k)).filter((v) => v >= lo && v <= hi);
  const vs = [[1], [1, 3], [1, 2, 5]].map(at).find((x) => x.length >= 3) ?? at([1, 2, 3, 5, 7]);
  return vs.map((v) => ({ v, text: v < 1e4 ? `$${v / 1e3}千` : fmtUsd(v) }));
}

/** 图标互相让开：重叠的往两边推，再被弹簧拉回原位。位置最多差一个图标，量级不变，换来每个都看得见、点得到 */
export function spread<T extends { x: number; y: number; size: number }>(pts: T[], b: Box, gap = 5): T[] {
  const o = pts.map((p) => ({ x: p.x, y: p.y }));
  for (let k = 0; k < 140; k++) {
    for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
      const p = pts[i]!, q = pts[j]!, need = (p.size + q.size) / 2 + gap;
      let dx = q.x - p.x, dy = q.y - p.y;
      if (Math.abs(dx) >= need || Math.abs(dy) >= need) continue;
      if (!dx && !dy) dx = 0.5 + (i % 3);
      const d = Math.hypot(dx, dy), push = Math.max(0, need - d) / 2;
      if (!push) continue;
      p.x -= (dx / d) * push; q.x += (dx / d) * push; p.y -= (dy / d) * push; q.y += (dy / d) * push;
    }
    const pull = k < 110 ? 0.04 : 0;
    pts.forEach((p, i) => {
      p.x += (o[i]!.x - p.x) * pull; p.y += (o[i]!.y - p.y) * pull;
      p.x = Math.min(b.x1 - p.size / 2, Math.max(b.x0 + p.size / 2, p.x)); p.y = Math.min(b.y1 - p.size / 2, Math.max(b.y0 + p.size / 2, p.y));
    });
  }
  return pts;
}
