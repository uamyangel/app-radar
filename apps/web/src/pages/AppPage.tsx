import { useEffect, useState } from "react";
import { includeGenres } from "virtual:app-config";
import type { AppResp, MetaResp, RanksResp } from "../../functions/_lib/types.ts";
import { FavoriteButton } from "../components/FavoriteButton.tsx";
import { LineChart, type Series } from "../components/LineChart.tsx";
import { Reviews } from "../components/Reviews.tsx";
import { AppIcon, DetailTop, ErrorBox, Section } from "../components/bits.tsx";
import { qs, useApi } from "../lib/api.ts";
import { fmtCount, fmtDate, fmtPrice } from "../lib/format.ts";
import { filtersToSearch } from "../lib/filters.ts";
import { priceLine } from "@app-radar/shared/price";
import { CC_ZH, chartNote, fmtUsd, thin } from "../lib/money.ts";
import { baitText } from "../market/AgeChart.tsx";
import { Shots, Trend } from "../market/bits.tsx";
import { goBack, navigate, onLinkClick, useScrollRestore, useTitle } from "../lib/router.ts";
import { markSeen } from "../lib/seen.ts";

const SERIES_COLORS = ["--s1", "--s2", "--s3", "--s4", "--s5", "--s6", "--s7", "--s8"].map((v) => `var(${v})`);

export function AppPage({ meta, appId, country, onCountry }: { meta: MetaResp; appId: number; country: string; onCountry: (cc: string) => void }) {
  const [days, setDays] = useState(35);
  const app = useApi<AppResp>(`/api/apps/${appId}?${qs({ country })}`);
  const ranks = useApi<RanksResp>(`/api/apps/${appId}/ranks?${qs({ country, days })}`);

  useScrollRestore(!!app.data);
  const title = app.data?.brand ?? app.data?.app?.name ?? app.data?.other?.name;
  useTitle(title);
  // 点开详情就算看过（线索列表里的这个 App）
  const hasApp = !!app.data?.app;
  useEffect(() => { if (hasApp) markSeen("lead", `${appId}:${country}`, null); }, [hasApp, appId, country]);
  const countryName = (cc: string) => meta.countries.find((c) => c.code === cc)?.name ?? cc;
  const genreName = (id: number | null) => meta.genres.find((g) => g.id === id)?.zh ?? (id === 6014 ? "游戏" : String(id ?? ""));
  const chartName = (c: string) => meta.charts.find((x) => x.code === c)?.name ?? c;

  // 有数据的国家才给切换；切国家只换当前 App 的数据，不离开详情页
  const withData = app.data?.availableIn ?? [];
  const back = (
    <DetailTop
      onBack={() => goBack("/")}
      country={country}
      countries={meta.countries.filter((c) => c.code === country || withData.includes(c.code))}
      onCountry={onCountry}
    />
  );
  if (app.error) return <main className="mx-auto max-w-4xl px-4">{back}<div className="mt-4"><ErrorBox msg={app.error} /></div></main>;
  if (!app.data) return <main className="mx-auto max-w-4xl px-4">{back}<div className="mt-5 h-32 animate-pulse rounded-lg bg-surface-2" /></main>;
  const { app: a, brand, about, money, market, angle, bait, positions, positionsDate, reviewCounts, availableIn, other } = app.data;

  // 这个国家/地区没有该 App 的数据：仍然显示它是什么，并给出有数据的国家
  if (!a) {
    return (
      <main className="mx-auto max-w-4xl px-4 pb-16">
        {back}
        <div className="mt-4 flex items-center gap-4">
          <AppIcon url={other?.iconUrl ?? null} size={72} alt={other?.name ?? ""} />
          <div>
            <h1 className="text-xl font-semibold">{other?.name ?? `App #${appId}`}</h1>
            {other?.developer && <div className="text-sm text-ink-2">{other.developer}</div>}
          </div>
        </div>
        <div className="mt-5 rounded-lg border border-line p-4 text-sm">
          <p>这个App没有进过{countryName(country)}的任何榜单，没有采集它在{countryName(country)}的数据。</p>
          {availableIn.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="text-ink-2">有数据的国家/地区：</span>
              {availableIn.map((cc) => (
                <button key={cc} onClick={() => navigate(`/app/${appId}?country=${cc}`, { replace: true })} className="h-8 rounded-md border border-line px-3 hover:bg-surface-2">
                  查看{countryName(cc)}
                </button>
              ))}
            </div>
          )}
        </div>
      </main>
    );
  }

  // 颜色跟着榜单走（API 已按最好名次排序），8 条以内各占一个固定色位
  const rankSeries: Series[] = (ranks.data?.series ?? []).slice(0, 8).map((s, i) => ({
    key: `${s.genreId}:${s.chartType}`,
    label: `${genreName(s.genreId)}${chartName(s.chartType)}`,
    color: SERIES_COLORS[i]!,
    points: s.points.map((p) => ({ date: p.date, value: p.rank })),
  }));
  const ratingSeries: Series[] = [{
    key: "rating", label: "平均评分", color: SERIES_COLORS[0]!,
    points: (ranks.data?.ratings ?? []).filter((r) => !!r.ratingAvg).map((r) => ({ date: r.date, value: r.ratingAvg! })),
  }];
  const ratingVals = ratingSeries[0]!.points.map((p) => p.value);
  const mine = money.find((m) => m.cc === country), rest = money.filter((m) => m.cc !== country && m.usd >= 500);
  const moneySeries: Series[] = mine ? [{
    key: "usd", label: "一个月赚", color: mine.newcomer && !bait ? "var(--new)" : "var(--ink)",
    points: mine.series.map((v, i) => ({ date: new Date(Date.parse(mine.asOf) + (i - mine.series.length + 1) * 86_400_000).toISOString().slice(0, 10), value: v, est: !mine.seen[i] })).filter((x) => x.value > 0 || (x.value === 0 && !x.est)),
  }] : [];
  // 收入和名次用同一条时间轴，上下对得上：哪天掉出去的一眼看到
  const end = mine?.asOf ?? positionsDate ?? meta.dates[0] ?? null;
  const range = (n: number): [string, string] | undefined => (end ? [new Date(Date.parse(end) - (n - 1) * 86_400_000).toISOString().slice(0, 10), end] : undefined);
  // 看不见的部分：掉出榜单的日子只知道它低于这条线
  const hidden = !!mine && !mine.paid && mine.floor > 0 && mine.seen.slice(mine.seen.indexOf(true)).includes(false);
  const top = Math.max(...(moneySeries[0]?.points.map((x) => x.value) ?? [0]));
  const price = priceLine({ iap: a.iap, iapCc: country as "us" | "jp" | "cn", price: a.price, currency: a.currency }) || (a.price === 0 ? "免费" : fmtPrice(a.price, a.currency));
  const name = brand ?? a.name, note = chartNote(mine, mine?.asOf ?? "");

  return (
    <main className="mx-auto max-w-4xl px-4 pb-16">
      {back}
      <div className="mt-3 flex flex-wrap items-start gap-x-4 gap-y-3">
        <AppIcon url={a.iconUrl} size={76} alt="" />
        <div className="min-w-0 flex-1 basis-60">
          <h1 className="text-[22px] leading-tight font-semibold tracking-tight">{name}</h1>
          {about && <p className="mt-1">{about}</p>}
          <p className="mt-1 text-sm text-ink-3">{[a.name !== name && a.name, a.subtitle].filter(Boolean).join("，")}</p>
          <p className="text-sm text-ink-3">{[a.developer, genreName(a.primaryGenreId)].filter(Boolean).join("，")}</p>
        </div>
        {mine && (
          <div className="tabular sm:text-right">
            {mine.usd > 0 && <div className={`text-[26px] leading-tight font-semibold tracking-tight ${thin(mine.days) ? "text-ink-3" : ""}`}>{fmtUsd(mine.usd)}<span className="text-sm font-normal text-ink-3">/月</span></div>}
            <div className="text-sm"><Trend days={mine.days} now={mine.usd} prev={mine.prev} week={mine.series.slice(-14, -7).reduce((n, x) => n + Math.max(0, x), 0) / 7} /></div>
            {note && <div className="text-sm text-ink-3">{note}{!mine.usd && !!mine.prev && `，三周前${fmtUsd(mine.prev)}`}</div>}
            {rest.length > 0 && <div className="text-sm text-ink-3">{rest.map((m) => `${CC_ZH[m.cc]}${fmtUsd(m.usd)}`).join("，")}</div>}
          </div>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-ink-2">
        <FavoriteButton appId={appId} country={country} />
        <span className="tabular">{a.ratingAvg ? `${a.ratingAvg.toFixed(1)}星，${fmtCount(a.ratingCount)}个评分` : "还没有评分"}</span>
        <span className="tabular">{price}</span>
        <span className="tabular">{fmtDate(a.releaseDate)}首发，{fmtDate(a.versionDate)}更新到{a.version}</span>
        {a.storeUrl && <a className="text-accent hover:underline" href={a.storeUrl} target="_blank" rel="noreferrer">App Store</a>}
      </div>

      {!market && a.primaryGenreId !== null && !includeGenres.includes(a.primaryGenreId) && <p className="mt-4 text-sm text-ink-3">{genreName(a.primaryGenreId)}不在跟踪的品类里，这类App没有归赛道，说明是商店原文。</p>}
      {(market || angle || bait) && (
        <div className="mt-4 rounded-xl bg-surface-2 p-4">
          {market && <a href={`/m/${market.id}`} onClick={onLinkClick} className="font-semibold underline decoration-ink-3/50 underline-offset-4 hover:decoration-ink">{market.name}</a>}
          {angle && <p className="mt-1">{angle}</p>}
          {bait && <p className="mt-1 text-ink-2">{baitText(bait)}</p>}
        </div>
      )}

      {/* 描述放在前面：先知道这个 App 是做什么的 */}
      {a.description && <Description text={a.description} releaseNotes={a.releaseNotes} />}
      {a.screenshotUrls && a.screenshotUrls.length > 0 && <div className="mt-5"><Shots urls={a.screenshotUrls} name={name} h={380} /></div>}

      {mine && moneySeries[0]!.points.length > 1 && (
        <Section title="收入走势"><LineChart series={moneySeries} height={180} yDomain={[0, Math.max(top * 1.15, 1000)]} format={(v) => (v ? fmtUsd(v) : "0")} range={range(35)} blind={hidden ? mine.floor : undefined} />
          {hidden && <p className="mt-1 text-sm text-ink-3">灰底是看不见的部分：每月不到约{fmtUsd(mine.floor)}，就进不了{countryName(country)}{genreName(a.primaryGenreId)}畅销榜前100名。断开的日子只知道它低于这个数，虚线是刚掉出去那几天，估的。</p>}
          {!!mine.paid && <p className="mt-1 text-sm text-ink-3">不在畅销榜的日子，收入按付费榜名次一天能卖几份、乘下载价估，内购不算在里面。</p>}</Section>
      )}

      <Section title="排名走势" extra={
        meta.dates.length > 40 && <div className="flex gap-4 text-sm" role="radiogroup" aria-label="看多久">{[35, 90].map((d) => <button key={d} role="radio" aria-checked={days === d} className={days === d ? "font-semibold text-ink" : "text-ink-3 hover:text-ink"} onClick={() => setDays(d)}>{d}天</button>)}</div>}>
        {positions.length > 0 && (
          <p className="tabular mb-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink-2">
            {positions.map((p) => (
              <a key={`${p.genreId}:${p.chartType}`} href={`/charts${filtersToSearch({ country, genre: p.genreId, chart: p.chartType as "free" })}`} onClick={onLinkClick} className="hover:text-ink">
                {genreName(p.genreId)}{chartName(p.chartType)}<span className="ml-1 font-semibold text-ink">第{p.rank}</span>
              </a>
            ))}
            <span className="text-ink-3">{positionsDate}</span>
          </p>
        )}
        {ranks.error ? <ErrorBox msg={ranks.error} /> : <LineChart series={rankSeries} invert range={range(days)} format={(v) => `${Math.round(v)}`} emptyText="这段时间没有进过榜单" />}
      </Section>

      {a.iap && a.iap.length > 0 && (
        <Section title="内购项目" extra={<span className="tabular text-sm text-ink-3">{a.storeCheckedOn}</span>}>
          <ul className="tabular grid gap-x-8 text-sm sm:grid-cols-2">
            {a.iap.map((x, i) => <li key={`${x.name}-${i}`} className="flex justify-between gap-4 border-b border-line py-1.5"><span className="min-w-0 truncate text-ink-2">{x.name}</span><span className="shrink-0">{x.priceText}</span></li>)}
          </ul>
        </Section>
      )}

      {ratingVals.filter((v) => v > 0).length > 1 && (
        <Section title="评分走势">
          <LineChart series={ratingSeries} height={150} yDomain={[Math.max(1, Math.min(...ratingVals) - 0.2), Math.min(5, Math.max(...ratingVals) + 0.2)]} format={(v) => v.toFixed(2)} />
        </Section>
      )}

      <Section title="用户评论">
        <Reviews appId={appId} country={country} counts={reviewCounts} />
      </Section>
    </main>
  );
}

/** App 描述：默认显示前几行，长的可以展开；最新版本说明放在展开后 */
function Description({ text, releaseNotes }: { text: string; releaseNotes: string | null }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 240 || text.split("\n").length > 5 || !!releaseNotes;
  return (
    <section className="mt-5">
      <p className={`whitespace-pre-line text-ink-2 ${open ? "" : "line-clamp-5"}`}>{text}</p>
      {open && releaseNotes && (
        <>
          <h3 className="mt-4 text-sm font-semibold">最新版本说明</h3>
          <p className="mt-1 whitespace-pre-line text-sm text-ink-2">{releaseNotes}</p>
        </>
      )}
      {long && (
        <button onClick={() => setOpen(!open)} className="mt-1 text-sm text-ink-3 hover:text-ink">
          {open ? "收起" : releaseNotes ? "展开，含最新版本说明" : "展开"}
        </button>
      )}
    </section>
  );
}
