import { useState } from "react";
import { watch } from "virtual:app-config";
import type { MetaResp, WatchApp, WatchFeedItem, WatchResp } from "../../functions/_lib/types.ts";
import { AppIcon, Empty, ErrorBox } from "../components/bits.tsx";
import { qs, useApi } from "../lib/api.ts";
import { fmtCount, fmtDate } from "../lib/format.ts";
import { ageOf, dayAfter, fmtUsd } from "../lib/money.ts";
import { onLinkClick, useScrollRestore } from "../lib/router.ts";
import { Phrases, Trend } from "../market/bits.tsx";

type Filter = "all" | "version" | "low";
const FILTERS: { key: Filter; text: string }[] = [
  { key: "all", text: "全部" },
  { key: "version", text: "新版本" },
  { key: "low", text: "1–3星评论" },
];

/** 竞品：config.yaml 的追踪名单。上面看谁在赚、谁在涨，下面看近 30 天他们发了什么版本、用户说了什么 */
export function WatchPage({ meta, country }: { meta: MetaResp; country: string }) {
  const ids = watch.filter((w) => w.countries.includes(country)).map((w) => w.id);
  const res = useApi<WatchResp>(ids.length ? `/api/watch?${qs({ country, ids: ids.join(",") })}` : null);
  const [filter, setFilter] = useState<Filter>("all");
  useScrollRestore(!!res.data);
  const genreName = (id: number | null) => (id === 0 ? "总榜" : meta.genres.find((g) => g.id === id)?.zh ?? "");
  const chartName = (c: string | null) => meta.charts.find((x) => x.code === c)?.name ?? c ?? "";
  const byId = new Map(res.data?.apps.map((a) => [a.appId, a]));
  const feed = (res.data?.feed ?? []).filter((x) =>
    filter === "all" ? true : filter === "version" ? x.kind === "version" : x.kind === "review" && (x.rating ?? 5) <= 3);

  if (ids.length === 0) return <main className="mx-auto max-w-6xl px-4 pb-16"><div className="mt-4"><Empty>这个国家没有追踪的App。名单在config.yaml的watch。</Empty></div></main>;

  return (
    <main className="mx-auto max-w-6xl px-4 pb-16">
      {res.error && <div className="mt-4"><ErrorBox msg={res.error} /></div>}
      {!res.data && !res.error && <div className="mt-6 h-64 animate-pulse rounded-xl bg-surface-2" />}
      {res.data && (
        <>
          {res.data.market && (
            <a href={`/m/${res.data.market.id}`} onClick={onLinkClick} className="mt-5 inline-block underline decoration-line underline-offset-4 hover:decoration-ink">看整个赛道：{res.data.market.name}</a>
          )}
          <div className={`${COLS} mt-4 hidden border-b border-line pb-2 text-right text-sm text-ink-3 lg:grid`}>
            <span /><span /><span>一个月赚</span><span>比三周前</span><span>近7天新评分</span><span>最好名次</span><span>最近更新</span>
          </div>
          <ul className="divide-y divide-line">
            {res.data.apps.map((a) => <AppRow key={a.appId} a={a} country={country} rank={a.bestRank ? `${genreName(a.bestGenreId)}${chartName(a.bestChart)}第${a.bestRank}` : null} />)}
          </ul>

          <div className="mt-12 flex flex-wrap items-center gap-x-6 gap-y-2">
            <h2 className="text-xl font-semibold">近30天的动态</h2>
            <div className="flex gap-4 text-sm" role="radiogroup" aria-label="动态筛选">
              {FILTERS.map((f) => <button key={f.key} role="radio" aria-checked={filter === f.key} className={filter === f.key ? "font-semibold text-ink" : "text-ink-3 hover:text-ink"} onClick={() => setFilter(f.key)}>{f.text}</button>)}
            </div>
          </div>
          {feed.length === 0 ? <p className="mt-4 text-ink-3">没有动态。</p> : (
            <ul className="mt-2 max-w-3xl divide-y divide-line">
              {feed.map((x, i) => <FeedRow key={`${x.kind}-${x.appId}-${x.at}-${i}`} x={x} app={byId.get(x.appId)} country={country} />)}
            </ul>
          )}
        </>
      )}
    </main>
  );
}

const COLS = "grid-cols-[auto_minmax(0,1fr)_auto] gap-x-4 lg:grid-cols-[44px_minmax(0,1fr)_6rem_6.5rem_7rem_10rem_6rem]";

function AppRow({ a, country, rank }: { a: WatchApp; country: string; rank: string | null }) {
  const move = a.bestRank !== null && a.rank7d !== null ? a.rank7d - a.bestRank : null;
  const moved = move ? `${move > 0 ? "升" : "降"}${Math.abs(move)}名` : a.bestRank && a.rank7d === null && a.had7d ? "7天前不在榜" : "";
  const added = a.ratingsAdded !== null && a.addedDays !== null ? `${a.ratingsAdded > 0 ? "+" : ""}${a.ratingsAdded}` : "–";
  const off = a.last ? `${dayAfter(a.last)}起不在榜` : "没进畅销榜";
  return (
    <li>
      <a href={`/app/${a.appId}?country=${country}`} onClick={onLinkClick} className={`tabular grid ${COLS} items-center py-3 hover:bg-surface-2`}>
        <AppIcon url={a.iconUrl} size={44} alt="" />
        <span className="min-w-0">
          <span className="block truncate font-medium">{a.name}</span>
          <span className="block truncate text-sm text-ink-2">{a.about}</span>
          <span className="block truncate text-sm text-ink-3">{[ageOf(a.releaseDate, new Date().toISOString()), a.ratingCount ? `${a.ratingAvg?.toFixed(1)}星，${fmtCount(a.ratingCount)}个评分` : "没有评分"].filter(Boolean).join("，")}</span>
          <span className="block text-sm text-ink-2 lg:hidden"><Phrases text={[!a.usd && a.last ? off : "", rank ?? "不在榜", added !== "–" && added !== "0" ? `近${a.addedDays}天${added}评分` : ""].filter(Boolean).join("，")} /></span>
        </span>
        <span className="text-right font-medium">{a.usd ? <>{fmtUsd(a.usd)}{a.paid && <span className="block text-sm font-normal text-ink-3">按付费榜估</span>}</> : <span className="hidden text-sm font-normal text-ink-3 lg:block">{off}</span>}</span>
        <span className="hidden text-right text-sm lg:block">{a.usd ? <Trend days={a.days ?? undefined} now={a.usd} prev={a.prev} week={a.week} dash /> : ""}</span>
        <span className="hidden text-right text-sm lg:block">{added}</span>
        <span className="hidden text-right text-sm lg:block">{rank ?? <span className="text-ink-3">不在榜</span>}{moved && <span className="block text-ink-3">{moved}</span>}</span>
        <span className="hidden text-right text-sm text-ink-3 lg:block">{fmtDate(a.versionDate)}</span>
      </a>
    </li>
  );
}

function FeedRow({ x, app, country }: { x: WatchFeedItem; app: WatchApp | undefined; country: string }) {
  const [open, setOpen] = useState(false);
  const long = (x.text?.length ?? 0) > 160;
  const lang = x.lang === "zh" ? "zh" : x.lang === "ja" ? "ja" : undefined;
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-3">
        <a href={`/app/${x.appId}?country=${country}`} onClick={onLinkClick} className="flex min-w-0 items-center gap-2 font-medium text-ink hover:underline">
          <AppIcon url={app?.iconUrl ?? null} size={22} /><span className="truncate">{app?.name ?? `App #${x.appId}`}</span>
        </a>
        <span className="text-ink-2">{x.kind === "version" ? `新版本${x.version}` : "★".repeat(x.rating ?? 0)}</span>
        <span className="tabular">{fmtDate(x.at)}</span>
      </div>
      {x.text && (
        <div lang={lang} className={`mt-1 whitespace-pre-line text-ink-2 ${long && !open ? "line-clamp-3" : ""}`}>
          {x.title && <span className="font-medium text-ink">{x.title} </span>}{x.text}
        </div>
      )}
      {long && <button className="mt-0.5 text-sm text-ink-3 hover:text-ink" onClick={() => setOpen(!open)}>{open ? "收起" : "展开"}</button>}
    </li>
  );
}
