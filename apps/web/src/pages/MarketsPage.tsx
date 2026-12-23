import { useMemo } from "react";
import { watch } from "virtual:app-config";
import { EARN, justTwo, type MarketSide, type Second } from "@app-radar/shared/markets";
import type { Cc, MarketRow, MarketsResp, Newcomer, NewcomersResp, Tries } from "../../functions/_lib/types.ts";
import { AppIcon, ErrorBox } from "../components/bits.tsx";
import { useApi } from "../lib/api.ts";
import { CC_ZH, dayAfter, fmtUsd, thin } from "../lib/money.ts";
import { onLinkClick, useScrollRestore, useTitle } from "../lib/router.ts";
import { atLeast, BarLegend, NONE, oddsOf, ScopeTabs, scopeOf, setParam, ShareBar, Trend, type Scope } from "../market/bits.tsx";
import { MoneyMap } from "../market/MoneyMap.tsx";

const PAGE = 40;
type SortKey = "second" | "new" | "count" | "usd";
const SORTS: { key: SortKey; text: string; val: (s: MarketSide) => number }[] = [
  // 站住的（上榜满 8 天）排在刚露头的前面，再比多少
  { key: "second", text: "第二名新人", val: (s) => (s.second ? s.second.usd + (thin(s.second.days) ? 0 : 1e12) : 0) },
  { key: "new", text: "新人一共", val: (s) => s.newUsd },
  { key: "count", text: "榜上的新人", val: (s) => s.newEarn },
  { key: "usd", text: "整个赛道", val: (s) => s.usd },
];
/** gap：别的国家有第二家新人做成了，这个国家还没有一个新人做成 */
type View = "all" | "two" | "gap" | "drop";
const VIEWS: View[] = ["all", "two", "gap", "drop"];

export const rivalsQs = `rivals=${watch.filter((w) => w.rival).map((w) => w.id).join(",")}`;

type Item = { r: MarketRow; s: MarketSide; /** gap 里：别国做得最好的那个 */ abroad?: NonNullable<MarketSide["second"]> };
/** 别的国家里第二名新人赚得最多的；上榜没几天的不算，免得把刚露头的当成做成了 */
const abroadOf = (r: MarketRow, here: Cc) => (Object.values(r.by) as MarketSide[]).flatMap((s) => (s.second && s.second.cc !== here && s.second.usd >= 5000 && !thin(s.second.days) ? [s.second] : [])).sort((a, b) => b.usd - a.usd)[0];

/** 首页：钱在哪些赛道，新人进得去哪些 */
export function MarketsPage({ search }: { search: string }) {
  const scope = scopeOf(search), q = new URLSearchParams(search);
  const res = useApi<MarketsResp>(`/api/markets?${rivalsQs}`);
  const fresh = useApi<NewcomersResp>("/api/newcomers");
  const sort = SORTS.find((s) => s.key === q.get("sort")) ?? SORTS[0]!, more = q.has("more");
  const asked = q.get("view") as View, view: View = VIEWS.includes(asked) && (asked !== "gap" || scope !== "all") ? asked : "all";
  useScrollRestore(!!res.data);
  useTitle(null);

  const sets = useMemo(() => {
    const out: Record<View, Item[]> = { all: [], two: [], gap: [], drop: [] };
    for (const r of res.data?.rows ?? []) {
      const s = scope === "all" ? r.total : r.by[scope];
      if (r.mark?.mark === "drop" || r.kind !== "consumer") { if (s?.usd) out.drop.push({ r, s }); continue; }
      if (s?.usd) out.all.push({ r, s });
      if (s && justTwo(s.just)) out.two.push({ r, s });
      const abroad = scope !== "all" && !s?.newEarn ? abroadOf(r, scope) : undefined;
      if (abroad) out.gap.push({ r, s: s ?? NONE, abroad });
    }
    return out;
  }, [res.data, scope]);
  const rows = useMemo(() => [...sets[view]].sort((a, b) => (view === "gap" ? b.abroad!.usd - a.abroad!.usd : view === "two" ? b.s.just!.usd - a.s.just!.usd : sort.val(b.s) - sort.val(a.s) || b.s.newUsd - a.s.newUsd)), [sets, view, sort]);
  // 按第二名新人排时分三段：站住的、刚露头的、还没有第二家的
  const cut = (x: Item) => (!x.s.second ? 2 : thin(x.s.second.days) ? 1 : 0);
  const parts = view === "all" && sort.key === "second";

  if (res.error) return <main className="mx-auto max-w-6xl px-4 pt-6"><ErrorBox msg={res.error} /></main>;
  const n = res.data?.totals[scope];
  const tabs = ([["all", "全部"], ["two", "这周刚冒出第二家"], ["gap", `别国做成了，${CC_ZH[scope]}还没人做成`], ["drop", "不做"]] as [View, string][]).filter(([k]) => k === "all" || k === view || sets[k].length > 0);
  const place = scope === "all" ? "" : `在${CC_ZH[scope]}`;
  return (
    <main className="mx-auto max-w-6xl px-4 pb-20">
      <div className="mt-6 flex flex-wrap items-end justify-between gap-x-8 gap-y-4 sm:mt-10">
        <h1 className="min-w-0 flex-1 basis-72 text-[22px] leading-[1.4] font-semibold tracking-tight sm:basis-[36rem] sm:text-[32px] sm:leading-[1.35]">
          {n !== undefined ? [`一年内上架的小团队App，`, `至少有${n.toLocaleString("en-US")}个${place}`, `每月赚到$${EARN.toLocaleString("en-US")}以上`].map((x) => <span key={x} className="whitespace-nowrap">{x}</span>) : <span className="text-ink-3">正在读赛道…</span>}
        </h1>
        <ScopeTabs value={scope} />
      </div>
      <p className="mt-2 max-w-4xl text-pretty text-ink-2">哪个赛道还进得去，看第二名新人赚多少：第一名可能是碰巧，同一个国家里第二家也做成了，说明路是通的。收入从榜单名次估，榜单只给前100名，赚得比第100名少的看不见，这个数就是上榜门槛，各个赛道差得很远。</p>

      <div className="mt-6">{res.data ? <MoneyMap rows={sets.all} scope={scope} /> : <div className="h-[440px] animate-pulse rounded-xl bg-surface-2 sm:h-[560px]" />}</div>

      {fresh.data && <JustIn rows={fresh.data.rows} asOf={fresh.data.asOf} scope={scope} />}

      <h2 className="mt-14 text-xl font-semibold">赛道</h2>
      <div className="strip -mx-4 mt-2 flex gap-x-5 px-4 text-sm whitespace-nowrap" role="radiogroup" aria-label="看哪些">
        {tabs.map(([k, text]) => (
          <button key={k} role="radio" aria-checked={view === k} onClick={() => setParam("view", k === "all" ? null : k)} className={`py-1 ${view === k ? "font-semibold text-ink" : "text-ink-3 hover:text-ink"}`}>{text}{k !== "all" && ` ${sets[k].length}`}</button>
        ))}
      </div>

      {view !== "gap" && <BarLegend className="mt-3 hidden sm:flex" />}
      {view === "gap"
        ? <div className={`${GAP} mt-3 hidden items-end border-b border-line pb-2 text-right text-sm text-ink-3 lg:grid`}><span /><span /><span>别国第二名新人</span><span>{CC_ZH[scope]}整个赛道</span><span className="pl-6 text-left">{CC_ZH[scope]}试过的新人</span></div>
        : <>
          <div className={`${COLS} mt-3 hidden items-end border-b border-line pb-2 text-sm text-ink-3 lg:grid`}><span /><span />{SORTS.slice(0, 3).map((s) => <SortHead key={s.key} s={s} on={sort === s} />)}<span className="text-right">上榜门槛</span><SortHead s={SORTS[3]!} on={sort === SORTS[3]} /></div>
          <div className="strip -mx-4 mt-2 flex gap-4 px-4 text-sm whitespace-nowrap lg:hidden"><span className="text-ink-3">排序</span>{SORTS.map((s) => <SortHead key={s.key} s={s} on={sort === s} />)}</div>
        </>}
      <ol className="mt-1 divide-y divide-line">
        {rows.slice(0, more ? undefined : PAGE).flatMap((x, i) => [
          parts && i > 0 && cut(x) !== cut(rows[i - 1]!) && <li key={`cut${cut(x)}`} className="pt-8 pb-2 font-medium">{cut(x) === 1 ? "第二名上榜还不到8天，看不出站不站得住" : "还没有第二个新人在榜上"}</li>,
          view === "gap" ? <GapRow key={x.r.id} x={x} i={i + 1} here={scope as Cc} /> : <Row key={x.r.id} {...x} i={i + 1} scope={scope} sort={sort.key} two={view === "two"} />,
        ])}
      </ol>
      {!more && rows.length > PAGE && <button onClick={() => setParam("more", "1")} className="mt-4 h-10 w-full rounded-lg bg-surface-2 text-sm text-ink-2 hover:text-ink">再看{rows.length - PAGE}个赛道</button>}

      {res.data && <Method since={res.data.since} asOf={res.data.asOf} />}
    </main>
  );
}

const COLS = "grid-cols-[minmax(0,1fr)_auto] gap-x-4 lg:grid-cols-[2rem_minmax(0,1fr)_8.5rem_10rem_7rem_5rem_6rem]";
const GAP = "grid-cols-[minmax(0,1fr)_auto] gap-x-4 lg:grid-cols-[2rem_minmax(0,1fr)_8.5rem_8rem_20rem]";

const SortHead = ({ s, on }: { s: (typeof SORTS)[number]; on: boolean }) => (
  <button onClick={() => setParam("sort", s.key === "second" ? null : s.key)} aria-pressed={on} className={`text-left lg:text-right ${on ? "font-semibold text-ink" : "text-ink-3 hover:text-ink"}`}>{s.text}{on && " ↓"}</button>
);

const topOf = (r: MarketRow, scope: Scope, n: number) => (scope === "all" ? r.fresh : [...r.fresh].filter((a) => a.usd[scope]).sort((a, b) => b.usd[scope]! - a.usd[scope]!)).slice(0, n);

function Name({ r, scope, icons }: { r: MarketRow; scope: Scope; icons: MarketRow["fresh"] }) {
  const line = scope === "all" ? r.headline : r.heads[scope];
  return (
    <span className="min-w-0">
      <span className="flex items-center gap-2">
        <span className="truncate text-[17px] font-semibold">{r.name}</span>
        {r.rival && <span className="shrink-0 rounded bg-ink px-1.5 text-xs leading-5 text-surface">你的赛道</span>}
        {r.mark?.mark === "follow" && <span className="shrink-0 text-xs text-ink-3">已关注</span>}
        {r.kind !== "consumer" && <span className="shrink-0 text-xs text-ink-3">{r.kind === "developer" ? "开发者" : "宗教"}</span>}
        <span className="ml-1 hidden shrink-0 gap-1 sm:flex">{icons.map((a) => <AppIcon key={a.id} url={a.icon} size={22} alt={a.name} />)}</span>
      </span>
      <span className="mt-0.5 line-clamp-2 text-sm text-pretty text-ink-2 lg:pr-4">{line ?? r.desc}</span>
    </span>
  );
}

function Row({ r, s, i, scope, sort, two }: Item & { i: number; scope: Scope; sort: SortKey; two: boolean }) {
  const tried = oddsOf(r.tried[scope], s.newEarn), sec: Second | null = two ? s.just : s.second, weak = !two && sec && thin(sec.days);
  // 这周刚冒出第二家：直接给一周前和现在，同一个算法
  const move = sec && (two ? <>一周前{sec.week >= 500 ? fmtUsd(sec.week) : "还没有"}</> : weak ? <>只上榜{sec.days}天</> : <Trend now={sec.usd} prev={sec.prev} />);
  const where = sec && scope === "all" ? CC_ZH[sec.cc] : "";
  const big = sort === "count" ? `${s.newEarn}个` : fmtUsd(sort === "second" ? sec?.usd ?? 0 : sort === "new" ? s.newUsd : s.usd);
  return (
    <li>
      <a href={`/m/${r.id}${scope === "all" ? "" : `?cc=${scope}`}`} onClick={onLinkClick} className={`${COLS} grid items-center gap-y-1.5 py-3 hover:bg-surface-2`}>
        <span className="tabular hidden pl-1 text-sm text-ink-3 lg:block">{i}</span>
        <Name r={r} scope={scope} icons={topOf(r, scope, 5)} />
        {/* 窄屏只放得下一个大数：按什么排就显示什么 */}
        <span className="tabular text-right lg:hidden">
          <span className={`block text-[17px] font-semibold ${sort === "second" && weak ? "text-ink-3" : ""}`}>{big}</span>
          {sort === "second" && <span className="block text-xs text-ink-3">{where}{where && move ? " " : ""}{move}</span>}
        </span>
        <span className="tabular hidden text-right lg:block">
          {sec ? <><span className={`block text-[17px] font-semibold ${weak ? "text-ink-3" : ""}`}>{fmtUsd(sec.usd)}</span><span className="block text-sm text-ink-3">{where} {move}</span></> : <span className="text-ink-3">–</span>}
        </span>
        <span className="col-span-2 flex items-center gap-3 lg:col-span-1 lg:block">
          <span className="flex shrink-0 gap-1 sm:hidden">{topOf(r, scope, 4).map((a) => <AppIcon key={a.id} url={a.icon} size={20} alt={a.name} />)}</span>
          <span className="tabular order-3 ml-auto shrink-0 text-right text-sm text-ink-2 lg:block lg:text-ink"><span className="lg:hidden">新人{s.newEarn ? `${s.newEarn}个` : ""}</span>{fmtUsd(s.newUsd)}<span className="lg:hidden">，共{fmtUsd(s.usd)}</span></span>
          <ShareBar side={s} className="order-2 hidden sm:flex lg:mt-1.5" height={6} />
        </span>
        <span className="tabular hidden text-right text-sm lg:block">{s.newEarn}个{tried && <span className="block text-ink-3">上架{tried.capped ? "至少" : "约"}{tried.n}个</span>}</span>
        <span className="tabular hidden text-right text-sm text-ink-3 lg:block">{s.floor ? fmtUsd(s.floor) : "–"}</span>
        <span className="tabular hidden text-right text-sm lg:block">{fmtUsd(s.usd)}{atLeast(s) && <span className="block text-ink-3">只看得见这些</span>}</span>
      </a>
    </li>
  );
}

const CHART = { free: "免费榜", paid: "付费榜" } as const;
const tryText = (t: Tries["top"][number]) => ((t.peak ?? 0) >= EARN ? `最高${fmtUsd(t.peak!)}，${dayAfter(t.last)}掉出` : t.chart ? `${CHART[t.chart]}最好第${t.best}` : t.usd ? `每月${fmtUsd(t.usd)}` : `${dayAfter(t.last)}起不在榜`);

/** 别国做成了、这里还没人做成：那边第二名新人赚多少，这边有多大，谁试过、结果怎样 */
function GapRow({ x: { r, s, abroad }, i, here }: { x: Item; i: number; here: Cc }) {
  const t = oddsOf(r.tried[here], 0), tries = r.tries[here];
  const none = t ? `没有新人上过榜，近一年上架${t.capped ? "至少" : "约"}${t.n}个同类` : "没有新人上过榜";
  return (
    <li>
      <a href={`/m/${r.id}?cc=${abroad!.cc}`} onClick={onLinkClick} className={`${GAP} grid items-center gap-y-1 py-3 hover:bg-surface-2`}>
        <span className="tabular hidden pl-1 text-sm text-ink-3 lg:block">{i}</span>
        <Name r={r} scope={abroad!.cc} icons={topOf(r, abroad!.cc, 4)} />
        <span className="tabular text-right"><span className="block text-[17px] font-semibold">{fmtUsd(abroad!.usd)}</span><span className="block text-sm text-ink-3">{CC_ZH[abroad!.cc]} <Trend now={abroad!.usd} prev={abroad!.prev} /></span></span>
        <span className="tabular hidden text-right text-sm lg:block">{s.usd ? fmtUsd(s.usd) : "没有App在榜"}{atLeast(s) && <span className="block text-ink-3">只看得见这些</span>}</span>
        <span className="tabular col-span-2 text-sm lg:col-span-1 lg:pl-6">
          <span className="text-ink-3 lg:hidden">{CC_ZH[here]}{s.usd ? `整个赛道${fmtUsd(s.usd)}` : "没有App在榜"}{tries?.n ? "，试过的：" : `，${none}`}</span>
          {tries?.n ? <span className="lg:block">{tries.top.map((a) => <span key={a.id} className="mr-3 inline-flex max-w-full items-center gap-1.5 align-middle lg:mr-0 lg:flex"><AppIcon url={a.icon} size={18} alt="" /><span className="truncate">{a.name}</span><span className="shrink-0 text-ink-3">{tryText(a)}</span></span>)}{tries.n > tries.top.length && <span className="text-ink-3">还有{tries.n - tries.top.length}个</span>}</span>
            : <span className="hidden text-ink-3 lg:inline">{none}</span>}
        </span>
      </a>
    </li>
  );
}

/** 最近一周第一次上榜的新人 */
function JustIn({ rows, asOf, scope }: { rows: Newcomer[]; asOf: string | null; scope: Scope }) {
  if (!asOf) return null;
  const from = new Date(Date.parse(asOf) - 7 * 86_400_000).toISOString().slice(0, 10);
  const xs = rows.flatMap((r) => {
    const by = scope === "all" ? Object.values(r.by) : r.by[scope] ? [r.by[scope]] : [];
    return by.length && by.every((x) => x.first > from) && r.market?.kind === "consumer" && !r.bait ? [{ r, usd: by.reduce((n, x) => n + x.usd, 0), last: by.map((x) => x.last).sort().at(-1)! }] : [];
  }).filter((x) => x.usd >= EARN).sort((a, b) => b.usd - a.usd);
  if (!xs.length) return null;
  return (
    <section className="mt-10">
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="text-xl font-semibold">这周第一次上榜的新人</h2>
        <a href={`/new?when=week${scope === "all" ? "" : `&cc=${scope}`}`} onClick={onLinkClick} className="shrink-0 text-sm text-ink-2 underline decoration-line underline-offset-4 hover:text-ink">全部{xs.length}个</a>
      </div>
      <ul className="strip -mx-4 mt-3 flex gap-3 px-4">
        {xs.slice(0, 16).map(({ r: a, usd, last }) => (
          <li key={a.id} className="w-64 shrink-0">
            <a href={`/app/${a.id}?country=${scope === "all" ? a.cc : scope}`} onClick={onLinkClick} className="flex h-full items-start gap-3 rounded-xl bg-surface-2 p-3 hover:bg-line/70">
              <AppIcon url={a.icon} size={48} alt="" />
              <span className="min-w-0">
                <span className="tabular flex items-baseline gap-2"><span className="min-w-0 truncate font-medium">{a.name}</span><span className="shrink-0 text-sm text-ink-3">{fmtUsd(usd)}</span></span>
                <span className="line-clamp-2 text-sm text-pretty text-ink-2">{a.about ?? a.market?.name}</span>
                {last < asOf && <span className="block text-sm text-ink-3">{dayAfter(last)}起又掉出去了</span>}
              </span>
            </a>
          </li>
        ))}
      </ul>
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
        <p>掉出去的日子按门槛的三成到八成补，平时上榜越少补得越低，一周里逐日减到0；连着7天看不见，就算没有收入，退出排名。近30天上榜不到8天的，数最不准，都标出了天数，也不排在前面。</p>
        <p>美国和49个公开过收入的App核对，典型误差1.6倍。日本和中国公开的数字只有4个，误差可能到3倍：同一国里比高低可以信，绝对数只当量级看。</p>
        <p>新人是上架不到一年、开发者名下老产品每月不到$5万的App。差评集中骂扣费，指近4个月至少4条一两星评论在说被扣费、被骗或要退款，并且占全部评论两成以上；这类App靠诱导订阅赚钱，不算进新人。</p>
        <p>第二名新人说的是做成了能赚多少，榜上的新人有几个说的是进不进得去，两列都能点着排。拿11月29日、12月4日、12月8日之前的数据各排一次，看之后冒出来的新人落在哪：按第二名排的前30个赛道，接住了他们收入的34%到37%，每个新人的中位数是$1.1万到1.5万；按有几个新人排，接住39%到48%，中位数约$8,700；按整个赛道的钱排是21%到28%，随便挑30个是5%。能验证的时间只有一个月，折算方法改一点，这些数也会动几个点，还不算定论。</p>
      </div>
    </details>
  );
}
