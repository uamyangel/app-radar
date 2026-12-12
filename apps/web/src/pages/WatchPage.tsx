import { useState } from "react";
import { watch } from "virtual:app-config";
import type { MetaResp, WatchApp, WatchFeedItem, WatchResp } from "../../functions/_lib/types.ts";
import { AppIcon, Empty, ErrorBox, Stars } from "../components/bits.tsx";
import { qs, useApi } from "../lib/api.ts";
import { fmtCount, fmtDate, fmtPrice } from "../lib/format.ts";
import { onLinkClick, useScrollRestore } from "../lib/router.ts";

type Filter = "all" | "version" | "low";
const FILTERS: { key: Filter; text: string }[] = [
  { key: "all", text: "全部" },
  { key: "version", text: "新版本" },
  { key: "low", text: "1–3 星" },
];
const DAY = 86_400_000;

/** 竞品：config.yaml 的追踪名单。上面看谁在涨，下面看近 30 天他们发了什么版本、用户说了什么 */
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
  const tab = (active: boolean) => `h-8 rounded-md px-3 text-sm ${active ? "bg-ink text-surface" : "text-ink-2 hover:bg-surface-2"}`;

  if (ids.length === 0) return <main className="mx-auto max-w-4xl px-4 pb-16"><div className="mt-4"><Empty>这个国家没有追踪的 App。名单在 config.yaml 的 watch。</Empty></div></main>;

  return (
    <main className="mx-auto max-w-4xl px-4 pb-16">
      {res.error && <div className="mt-4"><ErrorBox msg={res.error} /></div>}
      {!res.data && !res.error && <div className="mt-4 h-64 animate-pulse rounded-lg bg-surface-2" />}
      {res.data && (
        <>
          {res.data.rivals && (
            <section className="mt-4 rounded-lg bg-surface-2/60 p-4">
              <h2 className="text-xs text-ink-3">{res.data.rivals.week.slice(5)} 起这周的结论（三国一起看）</h2>
              <ul className="mt-1.5 space-y-1.5 text-[15px] leading-relaxed">
                {res.data.rivals.points.map((p, i) => <li key={i}>{p.headline && <div className="font-medium">{p.headline}</div>}{p.text}</li>)}
              </ul>
            </section>
          )}
          <ul className="mt-3 divide-y divide-line border-y border-line">
            {res.data.apps.map((a) => <AppRow key={a.appId} a={a} country={country} genreName={genreName} chartName={chartName} />)}
          </ul>

          <div className="mt-8 flex flex-wrap items-center gap-1">
            <h2 className="mr-2 text-sm font-semibold">近 30 天</h2>
            {FILTERS.map((f) => <button key={f.key} className={tab(filter === f.key)} onClick={() => setFilter(f.key)}>{f.text}</button>)}
          </div>
          {feed.length === 0 ? <div className="mt-3"><Empty>没有动态</Empty></div> : (
            <ul className="mt-3 divide-y divide-line border-y border-line">
              {feed.map((x, i) => <FeedRow key={`${x.kind}-${x.appId}-${x.at}-${i}`} x={x} app={byId.get(x.appId)} country={country} />)}
            </ul>
          )}
        </>
      )}
    </main>
  );
}

function AppRow({ a, country, genreName, chartName }: { a: WatchApp; country: string; genreName: (id: number | null) => string; chartName: (c: string | null) => string }) {
  const age = a.releaseDate ? Math.floor((Date.now() - Date.parse(a.releaseDate)) / DAY) : null;
  const rankMove = a.bestRank !== null && a.rank7d !== null ? a.rank7d - a.bestRank : null;
  return (
    <li>
      <a href={`/app/${a.appId}?country=${country}`} onClick={onLinkClick} className="flex gap-3 px-1 py-3 hover:bg-surface-2">
        <AppIcon url={a.iconUrl} size={44} alt={a.name} />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <span className="truncate font-medium">{a.name}</span>
            <span className="tabular shrink-0 text-xs text-ink-3">{fmtPrice(a.price, a.currency)}</span>
          </div>
          <div className="truncate text-xs text-ink-3">{[a.developer, age !== null ? `上架 ${age} 天` : null].filter(Boolean).join(" · ")}</div>
          <div className="tabular mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-ink-2">
            <span><Stars value={a.ratingAvg} size="text-xs" /> <span className="text-ink-3">（{fmtCount(a.ratingCount)}）</span></span>
            {a.ratingsAdded !== null && a.addedDays !== null && (
              <span className={a.ratingsAdded > 0 ? "text-up" : ""}>{a.ratingsAdded > 0 ? "+" : ""}{a.ratingsAdded} 评分 / {a.addedDays} 天</span>
            )}
            <span>
              {a.bestRank ? `${genreName(a.bestGenreId)}${chartName(a.bestChart)} #${a.bestRank}` : "不在榜"}
              {rankMove !== null && rankMove !== 0 && <span className={rankMove > 0 ? "text-up" : "text-down"}> 比 7 天前{rankMove > 0 ? "↑" : "↓"}{Math.abs(rankMove)}</span>}
              {a.bestRank && a.rank7d === null && a.had7d && <span className="text-up"> 7 天前不在榜</span>}
            </span>
            {a.reviews7d > 0 && <span>7 天 {a.reviews7d} 条评论</span>}
            <span className="text-ink-3">{a.version ? `v${a.version} · ` : ""}{fmtDate(a.versionDate)}</span>
          </div>
        </div>
      </a>
    </li>
  );
}

function FeedRow({ x, app, country }: { x: WatchFeedItem; app: WatchApp | undefined; country: string }) {
  const [open, setOpen] = useState(false);
  const long = (x.text?.length ?? 0) > 160;
  const lang = x.lang === "zh" ? "zh" : x.lang === "ja" ? "ja" : undefined;
  return (
    <li className="px-1 py-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-3">
        <span className="tabular">{fmtDate(x.at)}</span>
        <a href={`/app/${x.appId}?country=${country}`} onClick={onLinkClick} className="flex items-center gap-1.5 font-medium text-ink hover:underline">
          <AppIcon url={app?.iconUrl ?? null} size={18} />{app?.name ?? `App #${x.appId}`}
        </a>
        {x.kind === "version"
          ? <span className="rounded bg-surface-2 px-1.5 py-0.5 text-ink-2">新版本 v{x.version}</span>
          : <span className={(x.rating ?? 5) <= 2 ? "text-down" : "text-ink"}>{"★".repeat(x.rating ?? 0)}</span>}
      </div>
      {x.text && (
        <div lang={lang} className={`mt-1 whitespace-pre-line text-sm text-ink-2 ${long && !open ? "line-clamp-3" : ""}`}>
          {x.title && <span className="font-medium text-ink">{x.title} </span>}{x.text}
        </div>
      )}
      {long && <button className="mt-0.5 text-xs text-accent hover:underline" onClick={() => setOpen(!open)}>{open ? "收起" : "展开"}</button>}
    </li>
  );
}
