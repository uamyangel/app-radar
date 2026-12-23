import { useMemo, useState } from "react";
import { watch } from "virtual:app-config";
import type { MarketRow, MarketsResp, Newcomer, NewcomersResp } from "../../functions/_lib/types.ts";
import { AppIcon, ErrorBox } from "../components/bits.tsx";
import { useApi } from "../lib/api.ts";
import { CC_ZH, fmtUsd, shortName } from "../lib/money.ts";
import { onLinkClick, useScrollRestore, useTitle } from "../lib/router.ts";
import { oddsOf, ScopeTabs, scopeOf, ShareBar, Trend, type Scope } from "../market/bits.tsx";
import { MoneyMap } from "../market/MoneyMap.tsx";

const PAGE = 40;
type SortKey = "second" | "new" | "count" | "usd";
const SORTS: { key: SortKey; text: string; val: (s: MarketRow["total"]) => number }[] = [
  { key: "second", text: "第二名新人", val: (s) => s.newTop[1] ?? 0 },
  { key: "new", text: "新人一共", val: (s) => s.newUsd },
  { key: "count", text: "在赚钱的新人", val: (s) => s.newEarn },
  { key: "usd", text: "整个赛道", val: (s) => s.usd },
];

export const rivalsQs = `rivals=${watch.filter((w) => w.rival).map((w) => w.id).join(",")}`;

/** 首页：钱在哪些赛道，新人进得去哪些 */
export function MarketsPage({ search }: { search: string }) {
  const scope = scopeOf(search);
  const res = useApi<MarketsResp>(`/api/markets?${rivalsQs}`);
  const fresh = useApi<NewcomersResp>("/api/newcomers");
  const [sort, setSort] = useState<SortKey>("second");
  const [view, setView] = useState<"all" | "two" | "drop">("all");
  const [more, setMore] = useState(false);
  useScrollRestore(!!res.data);
  useTitle(null);

  const rows = useMemo(() => {
    const val = SORTS.find((s) => s.key === sort)!.val;
    return (res.data?.rows ?? []).map((r) => ({ r, s: scope === "all" ? r.total : r.by[scope] })).filter((x): x is { r: MarketRow; s: MarketRow["total"] } => !!x.s)
      .filter((x) => (view === "all" ? x.r.mark?.mark !== "drop" : view === "two" ? x.r.second && x.r.mark?.mark !== "drop" : x.r.mark?.mark === view))
      .sort((a, b) => val(b.s) - val(a.s) || b.s.newUsd - a.s.newUsd);
  }, [res.data, scope, sort, view]);
  const two = res.data?.rows.filter((r) => r.second && r.mark?.mark !== "drop").length ?? 0;
  const n = res.data?.rows.filter((r) => r.mark?.mark === "drop").length ?? 0;

  if (res.error) return <main className="mx-auto max-w-6xl px-4 pt-6"><ErrorBox msg={res.error} /></main>;
  const t = res.data?.totals[scope];
  return (
    <main className="mx-auto max-w-6xl px-4 pb-20">
      <div className="mt-6 flex flex-wrap items-end justify-between gap-x-8 gap-y-4 sm:mt-10">
        <h1 className="min-w-0 flex-1 basis-72 text-[26px] leading-[1.35] font-semibold tracking-tight sm:basis-[40rem] sm:text-[32px]">
          {t ? <>{scope === "all" ? "" : CC_ZH[scope]}一年内上架的{t.newEarn.toLocaleString("en-US")}个小团队App，每月共赚约{fmtUsd(t.newUsd)}</> : <span className="text-ink-3">正在读赛道…</span>}
        </h1>
        <ScopeTabs value={scope} />
      </div>
      <p className="mt-2 max-w-4xl text-pretty text-ink-2">
        按第二名新人的收入看赛道：有第二家也做成了，才不是碰巧。{t && t.baitUsd > 0 && <>另有{fmtUsd(t.baitUsd)}进了差评集中骂扣费的App，不算在内。</>}
      </p>

      <div className="mt-5">{res.data ? <MoneyMap rows={res.data.rows.filter((r) => r.mark?.mark !== "drop")} scope={scope} /> : <div className="h-[420px] animate-pulse rounded-xl bg-surface-2 sm:h-[520px]" />}</div>

      {fresh.data && <JustIn rows={fresh.data.rows} asOf={fresh.data.asOf} scope={scope} />}

      <div className="mt-12 flex flex-wrap items-center gap-x-6 gap-y-2">
        <h2 className="text-xl font-semibold">全部赛道</h2>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm" role="radiogroup" aria-label="看哪些">
          {([["all", "全部"], ["two", `这周刚有第二家做成 ${two}`], ...(n ? [["drop", `不做 ${n}`]] : [])] as [typeof view, string][]).map(([k, text]) => (
            <button key={k} role="radio" aria-checked={view === k} onClick={() => setView(k)} className={view === k ? "font-semibold text-ink" : "text-ink-3 hover:text-ink"}>{text}</button>
          ))}
        </div>
      </div>

      <div className="mt-3 hidden grid-cols-[2rem_minmax(0,1fr)_7rem_12rem_6.5rem_6.5rem_6rem] items-end gap-x-4 border-b border-line pb-2 text-sm text-ink-3 lg:grid">
        <span /><span />
        {SORTS.map((s) => <SortHead key={s.key} on={sort === s.key} text={s.text} onClick={() => setSort(s.key)} />)}
        <span className="text-right">比三周前</span>
      </div>
      <div className="mt-3 flex gap-3 overflow-x-auto text-sm whitespace-nowrap lg:hidden">
        {SORTS.map((s) => <SortHead key={s.key} on={sort === s.key} text={s.text} onClick={() => setSort(s.key)} />)}
      </div>

      {view !== "all" && rows.length === 0 && <p className="mt-6 text-ink-3">{view === "two" ? "这周没有赛道刚出第二家。" : "没有划掉的赛道。"}</p>}
      <ol className="mt-1 divide-y divide-line">
        {rows.slice(0, more ? undefined : PAGE).map(({ r, s }, i) => <Row key={r.id} r={r} s={s} i={i + 1} scope={scope} sort={sort} two={view === "two"} />)}
      </ol>
      {!more && rows.length > PAGE && <button onClick={() => setMore(true)} className="mt-4 h-10 w-full rounded-lg bg-surface-2 text-sm text-ink-2 hover:text-ink">再看{rows.length - PAGE}个赛道</button>}

      {res.data && <Method since={res.data.since} asOf={res.data.asOf} />}
    </main>
  );
}

const SortHead = ({ on, text, onClick }: { on: boolean; text: string; onClick: () => void }) => (
  <button onClick={onClick} aria-pressed={on} className={`text-left lg:text-right ${on ? "font-semibold text-ink" : "hover:text-ink"}`}>{text}{on && " ↓"}</button>
);

function Row({ r, s, i, scope, sort, two }: { r: MarketRow; s: MarketRow["total"]; i: number; scope: Scope; sort: SortKey; two: boolean }) {
  const fresh = (scope === "all" ? r.fresh : [...r.fresh].filter((a) => a.usd[scope]).sort((a, b) => b.usd[scope]! - a.usd[scope]!)).slice(0, 5);
  const noGo = r.kind !== "consumer", tried = oddsOf(r.tried[scope], s.newEarn);
  return (
    <li>
      <a href={`/m/${r.id}${scope === "all" ? "" : `?cc=${scope}`}`} onClick={onLinkClick}
        className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-3 hover:bg-surface-2 lg:grid-cols-[2rem_minmax(0,1fr)_7rem_12rem_6.5rem_6.5rem_6rem] ${noGo ? "opacity-50" : ""}`}>
        <span className="tabular hidden pl-1 text-sm text-ink-3 lg:block">{i}</span>
        <span className="min-w-0">
          <span className="flex items-center gap-2">
            <span className="truncate text-[17px] font-semibold">{r.name}</span>
            {r.rival && <span className="shrink-0 rounded bg-ink px-1.5 text-xs leading-5 text-surface">你的赛道</span>}
            {r.mark?.mark === "follow" && <span className="shrink-0 text-xs text-ink-3">已关注</span>}
            {noGo && <span className="shrink-0 text-xs text-ink-3">{r.kind === "developer" ? "开发者" : "宗教"}</span>}
            <span className="ml-1 hidden shrink-0 gap-1 sm:flex">{fresh.map((a) => <AppIcon key={a.id} url={a.icon} size={22} alt={shortName(a.name)} />)}</span>
          </span>
          <span className="mt-0.5 line-clamp-2 text-sm text-ink-2 lg:pr-6">{two && r.second && <span className="tabular font-medium text-ink">第二名新人一周前{r.second.week >= 500 ? `每月${fmtUsd(r.second.week)}` : "还没赚到钱"}，现在{fmtUsd(r.second.now)}。</span>}{r.headline ?? r.desc}</span>
        </span>
        {/* 窄屏只放得下一个大数：按什么排就显示什么 */}
        <span className="tabular text-right text-[17px] font-semibold lg:hidden">{sort === "count" ? `${s.newEarn}个` : fmtUsd(sort === "second" ? s.newTop[1] ?? 0 : sort === "new" ? s.newUsd : s.usd)}</span>
        <span className="tabular hidden text-right text-[17px] font-semibold lg:block">{s.newTop[1] ? fmtUsd(s.newTop[1]) : <span className="font-normal text-ink-3">–</span>}</span>
        <span className="col-span-2 flex items-center gap-3 lg:col-span-1 lg:block">
          <span className="tabular order-2 shrink-0 text-right text-sm text-ink-2 lg:block lg:text-ink"><span className="lg:hidden">新人</span>{fmtUsd(s.newUsd)}<span className="lg:hidden">，共{fmtUsd(s.usd)}</span></span>
          <ShareBar side={s} className="lg:mt-1.5" height={6} />
        </span>
        <span className="tabular hidden text-right text-sm lg:block">{s.newEarn}个{tried && <span className="block text-ink-3">上架{tried.capped ? "超过" : ""}{tried.n}个</span>}</span>
        <span className="tabular hidden text-right text-sm lg:block">{fmtUsd(s.usd)}</span>
        <span className="tabular hidden text-right text-sm lg:block"><Trend now={s.now} prev={s.prev} dash /></span>
      </a>
    </li>
  );
}

/** 最近一周第一次冲进畅销榜的新人 */
function JustIn({ rows, asOf, scope }: { rows: Newcomer[]; asOf: string | null; scope: Scope }) {
  if (!asOf) return null;
  const from = new Date(Date.parse(asOf) - 7 * 86_400_000).toISOString().slice(0, 10);
  const xs = rows.filter((r) => r.firstOn > from && r.market?.kind === "consumer" && !r.bait && (scope === "all" || r.usd[scope])).sort((a, b) => b.now - a.now);
  if (!xs.length) return null;
  return (
    <section className="mt-10">
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="text-xl font-semibold">这周第一次冲进畅销榜</h2>
        <a href={`/new${scope === "all" ? "" : `?cc=${scope}`}`} onClick={onLinkClick} className="shrink-0 text-sm text-ink-2 underline decoration-line underline-offset-4 hover:text-ink">看全部新人</a>
      </div>
      <ul className="strip -mx-4 mt-3 flex gap-3 px-4">
        {xs.slice(0, 16).map((a) => (
          <li key={a.id} className="w-56 shrink-0">
            <a href={`/app/${a.id}?country=${a.cc}`} onClick={onLinkClick} className="flex h-full items-start gap-3 rounded-xl bg-surface-2 p-3 hover:bg-line/70">
              <AppIcon url={a.icon} size={48} alt="" />
              <span className="min-w-0">
                <span className="block truncate font-medium">{shortName(a.name)}</span>
                <span className="block truncate text-sm text-ink-3">{a.market?.name}</span>
                <span className="tabular block text-sm">{fmtUsd(a.now)}<span className="text-ink-3">/月</span></span>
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
      <div className="mt-3 max-w-2xl space-y-2">
        <p>用每天的畅销榜名次折算，苹果抽成前，只算iPhone上通过苹果付的钱，广告和站外收款不在里面。数据从{since}到{asOf}。</p>
        <p>榜单只给每个品类的前100名。掉出去的日子按第100名的四分之一到八成补，平时上榜越少补得越低。近30天上榜不到8天的App会标出天数，它们的数最不准。</p>
        <p>美国和49个公开过收入的App核对，典型误差1.6倍。日本和中国公开的数字只有4个，误差可能到3倍：同一国里比高低可以信，绝对数只当量级看。</p>
        <p>新人是上架不到一年、开发者名下老产品每月不到$5万的App。靠投放买来的收入也算在里面，榜单上分不出来。</p>
        <p>差评集中骂扣费，指近4个月至少4条一两星评论在说被扣费、被骗或要退款，并且占全部评论两成以上。这类App靠诱导订阅赚钱，不算进新人。</p>
        <p>按第二名新人排的理由：只用11月底之前的数据排出前30个赛道，12月里17个又冒出了新的赚钱新人，占这批新人收入的50%。随便挑30个只占8%，按整个赛道的钱排占34%。换到12月8日再做一次，三个数是49%、6%、25%。验证的时间只有一个多月。</p>
      </div>
    </details>
  );
}
