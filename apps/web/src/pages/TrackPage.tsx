import type { MarketRow, MarketsResp, MetaResp, Newcomer, NewcomersResp, OppsResp } from "../../functions/_lib/types.ts";
import { AppIcon, ErrorBox } from "../components/bits.tsx";
import { Seg } from "../components/FilterBar.tsx";
import { LineChart } from "../components/LineChart.tsx";
import type { Filters } from "../lib/filters.ts";
import { useApi } from "../lib/api.ts";
import { chartNote, fmtUsd } from "../lib/money.ts";
import { spotOf } from "@app-radar/shared/markets";
import { navigate, onLinkClick, useScrollRestore, useTitle } from "../lib/router.ts";
import { Trend } from "../market/bits.tsx";
import { FavoritesPage } from "./FavoritesPage.tsx";
import { rivalsQs } from "./MarketsPage.tsx";
import { OppCardView } from "./OpportunitiesPage.tsx";
import { WatchPage } from "./WatchPage.tsx";

export type TrackTab = "markets" | "watch" | "apps" | "reviews" | "opps";
const TABS: { key: TrackTab; text: string }[] = [
  { key: "markets", text: "赛道" },
  { key: "watch", text: "竞品" },
  { key: "apps", text: "收藏的App" },
  { key: "reviews", text: "收藏的评论" },
  { key: "opps", text: "以前的机会卡片" },
];

/** 跟踪：你在盯的东西。关注的赛道、竞品名单（config.yaml）、收藏的 App 和评论、以前标了有用的机会卡片 */
export function TrackPage({ meta, filters, setFilters, search }: { meta: MetaResp; filters: Filters; setFilters: (p: Partial<Filters>) => void; search: string }) {
  const { country } = filters;
  useTitle("跟踪");
  const t = new URLSearchParams(search).get("tab");
  const tab: TrackTab = TABS.some((x) => x.key === t) ? (t as TrackTab) : "markets";
  return (
    <>
      <div className="mx-auto mt-6 flex max-w-6xl flex-wrap items-center justify-between gap-x-8 gap-y-3 px-4 sm:mt-10">
        <div className="strip flex gap-6 whitespace-nowrap" role="tablist" aria-label="跟踪">
          {TABS.map((x) => (
            <button key={x.key} role="tab" aria-selected={tab === x.key} className={`text-xl tracking-tight sm:text-2xl ${tab === x.key ? "font-semibold text-ink" : "text-ink-3 hover:text-ink"}`}
              onClick={() => navigate(`/track?tab=${x.key}&country=${country}`, { replace: true })}>{x.text}</button>
          ))}
        </div>
        {tab === "watch" && <Seg label="国家" value={country} items={meta.countries.map((c) => [c.code, c.name])} onChange={(c) => setFilters({ country: c })} />}
      </div>
      {tab === "markets" && <Followed />}
      {tab === "watch" && <WatchPage meta={meta} country={country} />}
      {(tab === "apps" || tab === "reviews") && <FavoritesPage tab={tab} />}
      {tab === "opps" && <LikedOpps />}
    </>
  );
}

/** 关注的赛道和竞品所在的赛道：钱的走势，这周来了谁，谁动得最多 */
function Followed() {
  const res = useApi<MarketsResp>(`/api/markets?${rivalsQs}`), fresh = useApi<NewcomersResp>("/api/newcomers");
  useScrollRestore(!!res.data && !!fresh.data);
  if (res.error || fresh.error) return <main className="mx-auto max-w-6xl px-4 pt-6"><ErrorBox msg={(res.error ?? fresh.error)!} /></main>;
  if (!res.data || !fresh.data) return <main className="mx-auto max-w-6xl px-4 pt-6"><div className="h-64 animate-pulse rounded-xl bg-surface-2" /></main>;
  const rows = res.data.rows.filter((r) => r.daily && r.mark?.mark !== "drop").sort((a, b) => Number(b.rival) - Number(a.rival) || b.total.usd - a.total.usd);
  const from = fresh.data.asOf ? new Date(Date.parse(fresh.data.asOf) - 7 * 86_400_000).toISOString().slice(0, 10) : "";
  return (
    <main className="mx-auto max-w-6xl px-4 pb-20">
      <ul className="divide-y divide-line">
        {rows.map((r) => <FollowedMarket key={r.id} r={r} apps={fresh.data!.rows.filter((a) => a.market?.id === r.id && !a.bait)} from={from} asOf={fresh.data!.asOf!} />)}
      </ul>
      {rows.every((r) => r.rival) && <p className="mt-6 text-ink-3">打开一个赛道，点「关注」，它就会出现在这里。这个赛道来了新的赚钱新人，会发通知。</p>}
    </main>
  );
}

function FollowedMarket({ r, apps, from, asOf }: { r: MarketRow; apps: Newcomer[]; from: string; asOf: string }) {
  const isNew = (a: Newcomer) => Object.values(a.by).every((x) => x.first > from);
  const shown = [...apps].sort((a, b) => Number(isNew(b)) - Number(isNew(a)) || b.usdSum - a.usdSum).slice(0, 5).map((a) => ({ a, spot: spotOf(a.by, "all")! }));
  const top = Math.max(...r.daily!.map((d) => d.usd), 1);
  return (
    <li className="grid gap-x-10 gap-y-5 py-8 lg:grid-cols-[minmax(0,1fr)_26rem]">
      <div className="min-w-0">
        <a href={`/m/${r.id}`} onClick={onLinkClick} className="text-2xl font-semibold tracking-tight hover:underline">{r.name}</a>
        {r.mark?.note && <p className="mt-1">{r.mark.note}</p>}
        {r.headline && <p className="mt-1 text-pretty">{r.headline}</p>}
        <p className="tabular mt-1 text-ink-2">每月约{fmtUsd(r.total.usd)}，新人拿走{fmtUsd(r.total.newUsd)}{r.total.prev !== null && <>，比三周前<Trend now={r.total.usd} prev={r.total.prev} /></>}</p>
        <div className="mt-3"><LineChart height={150} yDomain={[0, top * 1.1]} format={(v) => (v ? fmtUsd(v) : "0")} series={[
          { key: "all", label: "整个赛道", color: "var(--ink-3)", points: r.daily!.map((d) => ({ date: d.d, value: d.usd })) },
          { key: "new", label: "新人", color: "var(--new)", points: r.daily!.map((d) => ({ date: d.d, value: d.newUsd })) },
        ]} /></div>
      </div>
      <ul className="self-center">
        {shown.map(({ a, spot }) => (
          <li key={a.id}>
            <a href={`/app/${a.id}?country=${a.cc}`} onClick={onLinkClick} className="tabular grid grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-x-3 py-1.5 hover:bg-surface-2">
              <AppIcon url={a.icon} size={40} />
              <span className="min-w-0"><span className="block truncate font-medium">{a.name}</span><span className="block truncate text-sm text-ink-3">{[isNew(a) ? "这周第一次进畅销榜" : chartNote(spot, asOf), a.about].filter(Boolean).join("，")}</span></span>
              <span className="text-right"><span className="block font-medium">{fmtUsd(spot.usd)}</span><span className="block text-sm"><Trend now={spot.usd} prev={spot.prev} /></span></span>
            </a>
          </li>
        ))}
        {r.gone.slice(0, Math.max(0, 5 - shown.length)).map((a) => (
          <li key={a.id}>
            <a href={`/app/${a.id}?country=${a.cc}`} onClick={onLinkClick} className="tabular grid grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-x-3 py-1.5 hover:bg-surface-2">
              <AppIcon url={a.icon} size={40} />
              <span className="min-w-0"><span className="block truncate font-medium">{a.name}</span><span className="block truncate text-sm text-ink-3">{[chartNote(a, asOf), a.about].filter(Boolean).join("，")}</span></span>
              {a.prev ? <span className="text-right text-sm text-ink-3"><span className="block">三周前</span><span className="block">{fmtUsd(a.prev)}</span></span> : <span />}
            </a>
          </li>
        ))}
        {!shown.length && !r.gone.length && <li className="text-ink-3">还没有新人在赚钱。</li>}
      </ul>
    </li>
  );
}

function LikedOpps() {
  const res = useApi<OppsResp>("/api/opportunities");
  useScrollRestore(!!res.data);
  return (
    <main className="mx-auto max-w-3xl px-4 pb-20">
      {res.error && <div className="mt-6"><ErrorBox msg={res.error} /></div>}
      {!res.data && !res.error && <div className="mt-6 h-64 animate-pulse rounded-xl bg-surface-2" />}
      {res.data && res.data.rows.length === 0 && <p className="mt-8 text-ink-3">没有标为有用的卡片。</p>}
      {res.data?.rows.map((r) => <OppCardView key={r.id} r={r} />)}
    </main>
  );
}
