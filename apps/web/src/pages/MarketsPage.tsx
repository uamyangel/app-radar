import { useEffect, useMemo, useState } from "react";
import { watch } from "virtual:app-config";
import { EARN, THIN_DAYS, type Change, type MarketSide, type Second } from "@app-radar/shared/markets";
import type { Cc, MarketRow, MarketsResp, Tries } from "../../functions/_lib/types.ts";
import { AppIcon, ErrorBox } from "../components/bits.tsx";
import { useApi } from "../lib/api.ts";
import { CC_ZH, dayAfter, fmtUsd, whyText } from "../lib/money.ts";
import { onLinkClick, useScrollRestore, useTitle } from "../lib/router.ts";
import { atLeast, BarLegend, NONE, oddsOf, pct, ScopeTabs, scopeOf, seenOf, setParam, ShareBar, Spark, Toggle, type Scope } from "../market/bits.tsx";
import { MoneyMap } from "../market/MoneyMap.tsx";

const PAGE = 40;
type SortKey = "second" | "new" | "count" | "usd";
/** 第二名站稳了的排在前面，再比多少 */
const secondVal = (s: MarketSide) => (s.second ? s.second.usd + (s.second.solid ? 1e12 : 0) : 0);
const SORTS: { key: SortKey; text: string; val: (s: MarketSide) => number }[] = [
  // 默认排法。回测三次都是它最能接住后来的新人，也最不怕单个 App 的收入估偏；个数一样的比第二名
  { key: "count", text: "站稳的新人", val: (s) => s.steady * 1e13 + secondVal(s) },
  { key: "second", text: "第二名新人", val: (s) => secondVal(s) },
  { key: "new", text: "新人一共", val: (s) => s.newUsd },
  { key: "usd", text: "整个赛道", val: (s) => s.usd },
];
/** gap：别的国家有第二家新人做成了，这个国家还没有一个新人做成 */
type View = "all" | "two" | "gap" | "drop";
const VIEWS: View[] = ["all", "two", "gap", "drop"];

/** 图和列表一起筛。门槛按显示出来的数比：写着$1万的不能被「不超过$1万」筛掉 */
const FILTERS: { key: string; text: string; ok: (r: MarketRow, s: MarketSide, scope: Scope) => boolean }[] = [
  { key: "low", text: "门槛不超过$1万", ok: (_, s) => { const f = floorOf(s, s.second); return f > 0 && f < 10_500; } },
  { key: "share", text: "新人拿走三成以上", ok: (r, s, scope) => s.newUsd >= s.usd * 0.3 && !partial(r, scope) },
  { key: "solo", text: "有个人开发者站稳", ok: (_, s) => s.solo > 0 },
];
/** 上榜门槛：第二名自己所在品类的 */
const floorOf = (s: MarketSide, sec: Second | null) => sec?.floor || s.floor;
/** 大头的钱不从苹果走（佣金、广告），看得见的只是订阅那一小块 */
const partial = (r: MarketRow, scope: Scope) => (scope === "all" ? r.outside.length > 0 : r.outside.includes(scope));

export const rivalsQs = `rivals=${watch.filter((w) => w.rival).map((w) => w.id).join(",")}`;

type Item = { r: MarketRow; s: MarketSide; /** gap 里：别国做得最好的那个 */ abroad?: NonNullable<MarketSide["second"]> };
/** 别的国家里第二名新人赚得最多的；没站住的不算，免得把刚露头的当成做成了 */
const abroadOf = (r: MarketRow, here: Cc) => (Object.values(r.by) as MarketSide[]).flatMap((s) => (s.second && s.second.cc !== here && s.second.usd >= 5000 && s.second.solid ? [s.second] : [])).sort((a, b) => b.usd - a.usd)[0];

/** 首页：钱在哪些赛道，新人进得去哪些 */
export function MarketsPage({ search }: { search: string }) {
  const scope = scopeOf(search), q = new URLSearchParams(search);
  const res = useApi<MarketsResp>(`/api/markets?${rivalsQs}`);
  const asked = q.get("view") as View, view: View = VIEWS.includes(asked) && (asked !== "gap" || scope !== "all") ? asked : "all";
  const sort = SORTS.find((s) => s.key === q.get("sort")) ?? (view === "two" ? SORTS[1]! : SORTS[0]!), more = q.has("more");
  useScrollRestore(!!res.data);
  useTitle(null);

  const sets = useMemo(() => {
    const out: Record<View, Item[]> = { all: [], two: [], gap: [], drop: [] };
    for (const r of res.data?.rows ?? []) {
      const s = scope === "all" ? r.total : r.by[scope];
      if (r.mark?.mark === "drop" || r.kind !== "consumer") { if (s?.usd) out.drop.push({ r, s }); continue; }
      if (s?.usd) out.all.push({ r, s });
      if (s?.just) out.two.push({ r, s });
      const abroad = scope !== "all" && !s?.newEarn && !r.local ? abroadOf(r, scope) : undefined;
      if (abroad) out.gap.push({ r, s: s ?? NONE, abroad });
    }
    return out;
  }, [res.data, scope]);
  const only = q.get("only")?.split(",") ?? [], filters = FILTERS.filter((f) => only.includes(f.key)), filterable = view === "all" || view === "drop";
  const pass = ({ r, s }: Item) => filters.every((f) => f.ok(r, s, scope)), mapped = useMemo(() => sets.all.filter(pass), [sets, scope, only.join()]);
  const rows = useMemo(() => sets[view].filter((x) => !filterable || pass(x)).sort((a, b) => (view === "gap" ? b.abroad!.usd - a.abroad!.usd : view === "two" && sort.key === "second" ? b.s.just!.usd - a.s.just!.usd : sort.val(b.s) - sort.val(a.s) || b.s.newUsd - a.s.newUsd)), [sets, view, sort, only.join()]);
  // 分三段：好几家做成的、只有一家的、还没有的
  const parts = view === "all" && (sort.key === "count" ? { cut: (x: Item) => 2 - Math.min(2, x.s.steady), text: ["", "只有一家站稳", "还没有一家站稳"] }
    : sort.key === "second" ? { cut: (x: Item) => (!x.s.second ? 2 : x.s.second.solid ? 0 : 1), text: ["", "第二家还没站稳", "还没有第二个新人在榜上"] } : null);

  if (res.error) return <main className="mx-auto max-w-6xl px-4 pt-6"><ErrorBox msg={res.error} /></main>;
  const n = res.data?.totals[scope];
  const tabs = ([["all", "全部"], ["two", "这周刚冒出第二家"], ["gap", `别国新人做成了，${CC_ZH[scope]}还没有`], ["drop", "不做"]] as [View, string][]).filter(([k]) => k === "all" || k === view || sets[k].length > 0);
  return (
    <main className="mx-auto max-w-6xl px-4 pb-20">
      <div className="mt-6 flex flex-wrap items-end justify-between gap-x-8 gap-y-4 sm:mt-10">
        <h1 className="min-w-0 flex-1 basis-72 text-[22px] leading-[1.4] font-semibold tracking-tight sm:basis-[36rem] sm:text-[32px] sm:leading-[1.35]">
          {n !== undefined ? [`一年内上架的小团队App，`, `${CC_ZH[scope]}约有${n.toLocaleString("en-US")}个站稳了，`, `每月赚$${EARN.toLocaleString("en-US")}以上`].map((x) => <span key={x} className="whitespace-nowrap">{x}</span>) : <span className="text-ink-3">正在读赛道…</span>}
        </h1>
        <ScopeTabs value={scope} />
      </div>
      <p className="mt-2 max-w-4xl text-pretty text-ink-2">哪个赛道还进得去，看站稳了几家：一家可能是碰巧，好几家都站稳，说明路是通的。第二名新人赚多少，是做成以后大概能到的数。站稳指近30天上榜满{THIN_DAYS}天、最近3天还上过榜、评分不低于3星。收入按名次估，每个品类只看得到前100名；赚得比第100名（上榜门槛）少的，大多看不见。</p>
      {res.data ? <WeekLine items={res.data.changes} rows={res.data.rows} scope={scope} /> : <div className="mt-5 h-14" />}

      <div className="strip -mx-4 mt-7 flex gap-2 px-4" role="group" aria-label="筛赛道">
        {FILTERS.map((f) => { const on = filters.includes(f); return <Toggle key={f.key} on={on} onClick={() => setParam("only", (on ? only.filter((k) => k !== f.key) : [...only, f.key]).join(",") || null)}>{f.text}</Toggle>; })}
        {filters.length > 0 && res.data && <span className="shrink-0 self-center pl-1 text-sm text-ink-3">{mapped.length}个赛道</span>}
      </div>
      <div className="mt-4">{res.data ? <MoneyMap rows={mapped} scope={scope} /> : <div className="h-[440px] animate-pulse rounded-xl bg-surface-2 sm:h-[560px]" />}</div>

      <h2 className="mt-10 text-xl font-semibold">赛道</h2>
      <div className="strip -mx-4 mt-2 flex gap-x-5 px-4 text-sm whitespace-nowrap" role="radiogroup" aria-label="看哪些">
        {tabs.map(([k, text]) => (
          <button key={k} role="radio" aria-checked={view === k} onClick={() => setParam("view", k === "all" ? null : k)} className={`py-1 ${view === k ? "font-semibold text-ink" : "text-ink-3 hover:text-ink"}`}>{text}{k !== "all" && ` ${sets[k].length}`}</button>
        ))}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-2">
        {view !== "gap" && <BarLegend className="hidden sm:flex" />}
        {view === "gap" && <p className="text-sm text-ink-3">考试、报税这类各国各一套的赛道没有列。</p>}
        {scope === "all" && view !== "gap" && <p className="text-sm text-ink-3">跨国只能比量级，日本、中国的数误差可能到3倍。</p>}
      </div>
      {res.data && rows.length === 0 && <p className="mt-8 text-ink-3">{view === "two" ? "这周没有赛道刚冒出第二家。" : "没有符合的赛道。"}</p>}
      {rows.length === 0 ? null : view === "gap"
        ? <div className={`${GAP} ${STICKY} mt-1 items-end text-right`}><span /><span /><span>别国第二名新人</span><span>{CC_ZH[scope]}现在谁最大</span><span className="pl-6 text-left">{CC_ZH[scope]}试过的新人</span></div>
        : <>
          <div className={`${COLS} ${STICKY} mt-1 items-end`}><span /><span />{SORTS.slice(0, 3).map((s) => <SortHead key={s.key} s={view === "two" && s.key === "second" ? { ...s, text: "刚冒出的第二家" } : s} on={sort === s} />)}<span className="text-right">上榜门槛</span><SortHead s={SORTS[3]!} on={sort === SORTS[3]} /></div>
          <div className="strip -mx-4 mt-2 flex gap-4 px-4 text-sm whitespace-nowrap lg:hidden"><span className="text-ink-3">排序</span>{SORTS.map((s) => <SortHead key={s.key} s={s} on={sort === s} />)}</div>
        </>}
      <ol className="mt-1 divide-y divide-line">
        {rows.slice(0, more ? undefined : PAGE).flatMap((x, i) => [
          parts && i > 0 && parts.cut(x) !== parts.cut(rows[i - 1]!) && <li key={`cut${parts.cut(x)}`} className="pt-8 pb-2 font-medium">{parts.text[parts.cut(x)]}</li>,
          view === "gap" ? <GapRow key={x.r.id} x={x} i={i + 1} here={scope as Cc} asOf={res.data!.asOf!} /> : <Row key={x.r.id} {...x} i={i + 1} scope={scope} sort={sort.key} two={view === "two"} />,
        ])}
      </ol>
      {!more && rows.length > PAGE && <button onClick={() => setParam("more", "1")} className="mt-4 h-10 w-full rounded-lg bg-surface-2 text-sm text-ink-2 hover:text-ink">再看{rows.length - PAGE}个赛道</button>}

      {res.data && <Week items={res.data.changes} rows={res.data.rows} asOf={res.data.asOf} scope={scope} />}

      {res.data && <Method since={res.data.since} asOf={res.data.asOf} />}
    </main>
  );
}

/** 往下滚时列名留在导航下面，不然几列数字分不清 */
const STICKY = "sticky top-[52px] z-10 hidden border-b border-line bg-surface pt-2 pb-2 text-sm text-ink-3 lg:grid";
const COLS = "grid-cols-[minmax(0,1fr)_auto] gap-x-4 lg:grid-cols-[2rem_minmax(0,1fr)_7rem_10.5rem_9rem_4.5rem_6rem]";
const GAP = "grid-cols-[minmax(0,1fr)_auto] gap-x-4 lg:grid-cols-[2rem_minmax(0,1fr)_8.5rem_10rem_18.5rem]";

const SortHead = ({ s, on }: { s: (typeof SORTS)[number]; on: boolean }) => (
  <button onClick={() => setParam("sort", s.key === SORTS[0]!.key ? null : s.key)} aria-pressed={on} className={`text-left lg:text-right ${on ? "font-semibold text-ink" : "text-ink-3 hover:text-ink"}`}>{s.text}{on && " ↓"}</button>
);

/** 赚到钱的新人，从高到低；一个都没到数的，列最高的那个 */
function topOf(r: MarketRow, scope: Scope, n: number) {
  const usd = (a: MarketRow["fresh"][number]) => (scope === "all" ? a.usdSum : a.usd[scope] ?? 0), xs = [...r.fresh].filter((a) => usd(a) > 0).sort((a, b) => usd(b) - usd(a)), on = xs.filter((a) => usd(a) >= EARN);
  return (on.length ? on : xs.slice(0, 1)).slice(0, n);
}

function Name({ r, scope, icons }: { r: MarketRow; scope: Scope; icons: MarketRow["fresh"] }) {
  const line = scope === "all" ? r.headline : r.heads[scope];
  return (
    <span className="min-w-0">
      <span className="flex items-center gap-2">
        <span className="truncate text-[17px] font-semibold">{r.name}</span>
        {r.rival && <span className="shrink-0 rounded bg-ink px-1.5 text-xs leading-5 text-surface">你的赛道</span>}
        {r.mark?.mark === "follow" && <span className="shrink-0 text-xs text-ink-3">已关注</span>}
        {r.kind !== "consumer" && <span className="shrink-0 text-xs text-ink-3">{r.kind === "developer" ? "开发者" : r.kind === "religion" ? "宗教" : "内容和社交平台"}</span>}
        <span className="ml-1 flex shrink-0 gap-1">{icons.map((a, i) => <span key={a.id} className={i > 1 ? "hidden sm:block" : ""}><AppIcon url={a.icon} size={22} alt={a.name} /></span>)}</span>
      </span>
      <span className="mt-0.5 block text-sm text-pretty text-ink-2 lg:pr-4">{line ?? r.desc}</span>
      {r.caution && (scope === "all" || r.caution.cc.includes(scope)) && <span className="mt-0.5 block text-sm text-pretty text-down lg:pr-4">{r.caution.text}</span>}
    </span>
  );
}

function Row({ r, s, i, scope, sort, two }: Item & { i: number; scope: Scope; sort: SortKey; two: boolean }) {
  const tried = oddsOf(r.tried[scope], s.newEarn), sec: Second | null = two ? s.just : s.second, weak = !two && sec && !sec.solid;
  const floor = floorOf(s, sec), who = sec && <span className="flex justify-end"><span className="truncate">{sec.name}</span>{scope === "all" && <span className="shrink-0">，{CC_ZH[sec.cc]}</span>}</span>;
  // 这个数靠不靠得住，要说的才说；这周刚冒出第二家的，给它自己一周前的数
  const note = sec ? [two && (sec.week >= 500 ? `一周前${fmtUsd(sec.week)}` : "一周前还没有"), !sec.solid && (whyText(sec.why, sec) || (weak ? "第一名没站稳" : "")),
    sec.paid ? "按付费榜估" : sec.usd < floor && sec.why !== "days" && sec.why !== "off" ? "断续上榜" : "", sec.solid && sec.ratings < 20 ? (sec.ratings ? `${sec.ratings}个评分` : "还没有评分") : ""].filter(Boolean).slice(0, 2).join("，") : "";
  const big = sort === "count" ? `${s.steady}家` : fmtUsd(sort === "second" ? sec?.usd ?? 0 : sort === "new" ? s.newUsd : s.usd);
  return (
    <li>
      <a href={`/m/${r.id}${scope === "all" ? "" : `?cc=${scope}`}`} onClick={onLinkClick} className={`${COLS} grid items-center gap-y-1.5 py-3 hover:bg-surface-2`}>
        <span className="tabular hidden pl-1 text-sm text-ink-3 lg:block">{i}</span>
        <Name r={r} scope={scope} icons={topOf(r, scope, 5)} />
        {/* 窄屏只放得下一个大数：按什么排就显示什么 */}
        <span className="tabular text-right lg:hidden">
          <span className={`block text-[17px] font-semibold ${sort === "second" && weak ? "text-ink-3" : ""}`}>{big}</span>
          {sort === "count" && sec && <span className="block text-xs text-ink-3">第二名{fmtUsd(sec.usd)}</span>}
          {sort === "second" && <span className="ml-auto block max-w-32 text-xs text-ink-3">{who}{(two || weak) && note.split("，")[0]}</span>}
        </span>
        <span className="tabular hidden text-right text-sm text-ink-3 lg:block"><span className={`block text-[17px] font-semibold ${s.steady ? "text-ink" : ""}`}>{s.steady}家</span>{tried && <span className="block">上架{tried.capped ? "至少" : "约"}{tried.n}个</span>}{s.solo > 0 && <span className="block">{s.solo}家是个人</span>}</span>
        <span className="tabular hidden text-right lg:block">
          {sec ? <><span className="flex items-center justify-end gap-3">{sec.line.length > 1 && <Spark data={sec.line} seen={seenOf(sec.on)} w={56} h={20} color={weak ? "var(--ink-3)" : "var(--new)"} />}<span className={`text-[17px] font-semibold ${weak ? "text-ink-3" : ""}`}>{fmtUsd(sec.usd)}</span></span><span className="block text-sm">{who}</span>{note && <span className="block text-sm text-ink-3">{note}</span>}</> : <span className="text-ink-3">–</span>}
        </span>
        <span className="col-span-2 flex items-center gap-3 lg:col-span-1 lg:block">
          <span className="tabular order-3 text-sm text-pretty text-ink-3 sm:ml-auto sm:text-right lg:block lg:shrink-0 lg:text-ink"><span className="lg:hidden">{[tried && `近一年上架${tried.capped ? "至少" : "约"}${tried.n}个`, sort !== "count" && `站稳${s.steady}家`, s.solo > 0 && `${s.solo}家是个人`].filter(Boolean).map((x) => `${x}，`)}新人一共</span>{fmtUsd(s.newUsd)}<span className="lg:hidden">，整个赛道{fmtUsd(s.usd)}{floor ? `，门槛${fmtUsd(floor)}` : ""}</span></span>
          <ShareBar side={s} className="order-2 hidden sm:flex lg:mt-1.5" height={6} />
        </span>
        <span className="tabular hidden text-right text-sm text-ink-3 lg:block">{floor ? fmtUsd(floor) : "–"}</span>
        <span className="tabular hidden text-right text-sm lg:block">{fmtUsd(s.usd)}{partial(r, scope) ? <span className="block text-ink-3">只算内购</span> : atLeast(s) && <span className="block text-ink-3">只看得见这些</span>}</span>
      </a>
    </li>
  );
}

const CHART = { free: "免费榜", paid: "付费榜" } as const;
/** 试过的结果怎样：最后在榜就是最新一天的，还没掉出去 */
const tryText = (t: Tries["top"][number], asOf: string) => (t.last < asOf && (t.peak ?? 0) >= EARN ? `最高${fmtUsd(t.peak!)}，${dayAfter(t.last)}掉出` : t.chart ? `${CHART[t.chart]}最好第${t.best}` : t.usd ? `每月${fmtUsd(t.usd)}` : t.last < asOf ? `${dayAfter(t.last)}起不在榜` : "刚上榜");

/** 别国做成了、这里还没人做成：那边第二名新人赚多少，这边有多大，谁试过、结果怎样 */
function GapRow({ x: { r, s, abroad }, i, here, asOf }: { x: Item; i: number; here: Cc; asOf: string }) {
  const t = oddsOf(r.tried[here], 0), tries = r.tries[here];
  const bait = s.baitUsd >= EARN ? `进榜的新人都被集中骂扣费，合计${fmtUsd(s.baitUsd)}` : "";
  const none = bait || (t ? `没有新人上过榜，近一年上架${t.capped ? "至少" : "约"}${t.n}个同类` : "没有新人上过榜");
  return (
    <li>
      <a href={`/m/${r.id}?cc=${here}`} onClick={onLinkClick} className={`${GAP} grid items-center gap-y-1 py-3 hover:bg-surface-2`}>
        <span className="tabular hidden pl-1 text-sm text-ink-3 lg:block">{i}</span>
        <Name r={r} scope={abroad!.cc} icons={topOf(r, abroad!.cc, 4)} />
        <span className="tabular text-right"><span className="block text-[17px] font-semibold">{fmtUsd(abroad!.usd)}</span><span className="ml-auto flex max-w-32 justify-end text-sm"><span className="truncate">{abroad!.name}</span><span className="shrink-0">，{CC_ZH[abroad!.cc]}</span></span></span>
        <span className="tabular hidden min-w-0 text-right text-sm lg:block">{s.usd ? <><span className="block truncate">{s.leader}</span><span className="block text-ink-3">{s.top >= s.usd * 0.995 ? `只有它，${fmtUsd(s.usd)}` : `占${pct(s.top, s.usd)}，共${fmtUsd(s.usd)}`}</span></> : "没有App在榜"}</span>
        <span className="tabular col-span-2 text-sm lg:col-span-1 lg:pl-6">
          <span className="text-ink-3 lg:hidden">{CC_ZH[here]}{s.usd ? `最大的是${s.leader}，整个赛道${fmtUsd(s.usd)}` : "没有App在榜"}{tries?.n ? "，试过的：" : `，${none}`}</span>
          {tries?.n ? <span className="lg:block">{tries.top.map((a) => <span key={a.id} className="mr-3 inline-flex max-w-full items-center gap-1.5 align-middle lg:mr-0 lg:flex"><AppIcon url={a.icon} size={18} alt="" /><span className="truncate">{a.name}</span><span className="shrink-0 text-ink-3">{tryText(a, asOf)}</span></span>)}{tries.n > tries.top.length && <span className="text-ink-3">还有{tries.n - tries.top.length}个</span>}{bait && <span className="block text-ink-3">{bait}</span>}</span>
            : <span className="hidden text-ink-3 lg:inline">{none}</span>}
        </span>
      </a>
    </li>
  );
}

const KINDS = [["second", "第二名换了人"], ["in", "第一次上榜"], ["out", "掉出榜单"]] as const;
const inScope = (items: Change[], scope: Scope) => items.filter((c) => scope === "all" || c.cc === scope);
const md = (d: string) => d.slice(5);
const hrefOf = (c: Change) => (c.kind === "second" ? `/m/${c.market}?cc=${c.cc}` : `/app/${c.id}?country=${c.cc}`);

/** 你上次打开时看到的是哪天的数据：这之后发生的在列表里点出来 */
function useLastVisit(asOf: string | null): string | null {
  const [prev, setPrev] = useState<string | null>(null);
  useEffect(() => {
    if (!asOf) return;
    try {
      const v = JSON.parse(localStorage.getItem("radar.visit") ?? "null") as { seen: string; prev: string | null } | null;
      const before = v && v.seen !== asOf ? v.seen : v?.prev ?? null;
      localStorage.setItem("radar.visit", JSON.stringify({ seen: asOf, prev: before }));
      setPrev(before);
    } catch { /* 存不了就不标 */ }
  }, [asOf]);
  return prev;
}

/** 第二名怎么换的：原来那家掉榜或者下架了，它是补上来的，和新开出一条路不是一回事 */
const secondText = (c: Change) => (!c.was ? `${c.name}，原来没有第二家` : c.was.out ? `${c.was.name}${c.was.out === "gone" ? "下架" : "掉榜"}后，${c.name}补上` : `${c.name}换下${c.was.name}`);

/** 标题下面三件事：这一周每种变化里钱最多的那个；其余的在图下面 */
function WeekLine({ items, rows, scope }: { items: Change[]; rows: MarketRow[]; scope: Scope }) {
  const xs = inScope(items, scope), at = new Map(rows.map((r) => [r.id, r.name]));
  if (!xs.length) return null;
  const by = (k: Change["kind"]) => xs.filter((c) => c.kind === k), picks = [by("second")[0], by("in")[0], by("out").find((c) => c.gone) ?? by("out")[0]].filter((c) => !!c);
  const what = (c: Change) => `${c.kind === "second" ? (c.was?.out ? `${c.was.name}${c.was.out === "gone" ? "下架" : "掉榜"}后补上第二名` : "新的第二名") : c.kind === "in" ? "第一次上榜" : c.gone ? "已下架" : "掉出榜单"}，${at.get(c.market)}`;
  return (
    <div className="mt-5 grid gap-x-8 gap-y-1 md:grid-cols-[repeat(3,minmax(0,1fr))_auto] md:items-center">
      {picks.map((c, i) => (
        <a key={`${c.kind}${c.id}${c.cc}`} href={hrefOf(c)} onClick={onLinkClick} className={`${i ? "hidden md:grid" : "grid"} grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 rounded-lg py-1.5 hover:bg-surface-2`}>
          <AppIcon url={c.icon} size={36} alt="" />
          <span className="min-w-0"><span className="block truncate font-medium">{c.name}</span><span className="block truncate text-sm text-ink-3">{what(c)}</span></span>
          <span className="tabular text-right"><span className={`block font-medium ${c.kind === "second" ? "" : "text-ink-3"}`}>{c.kind === "out" && <span className="text-sm font-normal">掉榜前</span>}{fmtUsd(c.usd)}</span><span className="block text-sm text-ink-3">{scope === "all" ? CC_ZH[c.cc] : md(c.since ?? c.on)}</span></span>
        </a>
      ))}
      <a href="#week" onClick={(e) => { e.preventDefault(); document.getElementById("week")?.scrollIntoView({ behavior: "smooth", block: "start" }); }} className="py-1.5 text-sm text-ink-2 underline decoration-line underline-offset-4 hover:text-ink">这7天的{xs.length}个变化</a>
    </div>
  );
}

const FEW = 6;
/** 最近 7 天谁来了、谁走了、第二名换成了谁：隔几天来一次也不会漏。你上次来以后发生的，前面有个点 */
function Week({ items, rows, asOf, scope }: { items: Change[]; rows: MarketRow[]; asOf: string | null; scope: Scope }) {
  const last = useLastVisit(asOf), [open, setOpen] = useState<Partial<Record<Change["kind"], boolean>>>({});
  const xs = inScope(items, scope), at = new Map(rows.map((r) => [r.id, r]));
  if (!asOf || !xs.length) return null;
  const cols = KINDS.filter(([k]) => xs.some((c) => c.kind === k)), isNew = (c: Change) => !!last && c.on > last;
  const mine = (c: Change) => Number(!!at.get(c.market)?.rival || at.get(c.market)?.mark?.mark === "follow");
  const n = xs.filter(isNew).length;
  return (
    <section id="week" className="mt-14 scroll-mt-20">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-xl font-semibold">这7天的变化</h2>
        {n > 0 && n < xs.length && <span className="flex items-center gap-2 text-sm text-ink-3"><span className="size-1.5 rounded-full bg-ink" />你上次看到{md(last!)}，之后的{n}个</span>}
      </div>
      <div className={`mt-3 grid gap-x-8 gap-y-6 ${cols.length === 3 ? "md:grid-cols-3" : "md:grid-cols-2"}`}>
        {cols.map(([k, title]) => {
          const all = xs.filter((c) => c.kind === k).sort((a, b) => mine(b) - mine(a) || Number(isNew(b)) - Number(isNew(a)) || b.usd - a.usd);
          return (
            <div key={k} className="min-w-0">
              <h3 className="text-sm text-ink-3">{title}，{all.length}个</h3>
              <ul className="mt-1">
                {all.slice(0, open[k] ? undefined : FEW).map((c) => (
                  <li key={`${c.id}${c.cc}`}>
                    <a href={hrefOf(c)} onClick={onLinkClick} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 rounded-lg py-2 hover:bg-surface-2">
                      <AppIcon url={c.icon} size={36} alt="" />
                      <span className="min-w-0">
                        <span className="flex items-center gap-1.5 font-medium">{isNew(c) && <span className="size-1.5 shrink-0 rounded-full bg-ink" aria-label="上次来之后的" />}<span className="truncate">{k === "second" ? at.get(c.market)?.name : c.name}</span></span>
                        <span className="block truncate text-sm text-ink-3">{k === "second" ? secondText(c) : <>{c.gone && <span className="text-ink">已下架，</span>}{at.get(c.market)?.name}</>}</span>
                      </span>
                      <span className="tabular text-right"><span className={`block font-medium ${k === "second" ? "" : "text-ink-3"}`}>{k === "out" && <span className="text-sm font-normal">掉榜前</span>}{fmtUsd(c.usd)}</span><span className="block text-sm text-ink-3">{scope === "all" && `${CC_ZH[c.cc]}，`}{md(c.since ?? c.on)}</span></span>
                    </a>
                  </li>
                ))}
              </ul>
              {all.length > FEW && !open[k] && <button onClick={() => setOpen({ ...open, [k]: true })} className="mt-1 text-sm text-ink-2 underline decoration-line underline-offset-4 hover:text-ink">再看{all.length - FEW}个</button>}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function Method({ since, asOf }: { since: string | null; asOf: string | null }) {
  return (
    <details className="mt-14 border-t border-line pt-4 text-sm text-ink-2">
      <summary className="cursor-pointer text-ink">这些收入是怎么估出来的，有多准</summary>
      <div className="mt-3 max-w-2xl space-y-2 text-pretty">
        <p>用每天的畅销榜名次折算，苹果抽成前，取最近7天的平均。只算iPhone上通过苹果付的钱，广告和站外收款不在里面，买量花了多少也看不到。数据从{since}到{asOf}。</p>
        <p>畅销榜只给每个品类的前100名，第100名赚多少就是上榜门槛：美国的摄影要十几万美元，美食只要几千。赚得比门槛少的看不见，不等于没赚到钱。没进畅销榜、但在付费榜上的，按付费榜名次一天卖几份乘单价算，只有下载费，不含内购。</p>
        <p>掉出去的日子按门槛的三成到八成补，平时上榜越少补得越低，一周里逐日减到0；连着7天看不见，就算没有收入，退出排名。</p>
        <p>站稳要同时满足五条：近30天上榜满{THIN_DAYS}天（满这么多天的，两三周后95%还在榜；8到11天的是四分之三，更短的不到六成）；最近3天还上过榜（榜边上的隔天进出，掉一两天的约七成会回来）；评分不低于3星；每月$2,000以上；没有出现每月$2万以上、平均每个评分却对应$1万以上的情况，这种多半是短期买量冲上去的，回头看只有六成还在榜，收入中位数剩四成（看过的只有13个）。同一个开发者的几个App只算一家。没站稳的只在凑不够两家时才拿来当第二名，并且写明原因；已经掉榜的不当第二名。</p>
        <p>美国和49个公开过收入的App核对，典型误差1.6倍。日本和中国公开的数字只有4个，误差可能到3倍：同一国里比高低可以信，绝对数只当量级看。</p>
        <p>新人是上架不到一年、开发者名下老产品每月不到$5万、背后没有大公司或千万美元以上融资的App。个人开发者按商店里的开发者名是不是人名来认，会有漏的，也有人用个人账号发公司的产品。差评集中骂扣费，指近4个月至少4条一两星评论在说被扣费、被骗或要退款，并且占全部评论两成以上；这类App靠诱导订阅赚钱，不算进新人。</p>
        <p>默认按有几家新人站稳了排。拿12月4日、12月7日、12月10日之前的数据各排一次，看之后冒出来的新人落在哪：按站稳的家数排，前30个赛道接住了他们收入的38%到44%；按整个赛道的钱排是28%到43%，按第二名新人赚多少排是21%到39%，随便挑30个是5%。按家数接住的新人小一些，中位数每月约$9,000，按第二名排的是$1万到$1.6万。能验证的时间只有一个月，前后试过十来种排法，还不算定论。</p>
      </div>
    </details>
  );
}
