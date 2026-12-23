import { useState } from "react";
import { CURRENCY, ladder, money, PERIOD_ZH, priceLine, type Period } from "@app-radar/shared/price";
import { baits, EARN, spotOf, type MarketSide, type Spot } from "@app-radar/shared/markets";
import type { Cc, MarketPlayer, MarketQuote, MarketResp } from "../../functions/_lib/types.ts";
import { AppIcon, ErrorBox } from "../components/bits.tsx";
import { useApi } from "../lib/api.ts";
import { ageOf, CC_ZH, chartNote, fmtUsd, shortName, thin } from "../lib/money.ts";
import { goBack, onLinkClick, useScrollRestore, useTitle } from "../lib/router.ts";
import { fmtCount } from "../lib/format.ts";
import { AgeChart, baitText } from "../market/AgeChart.tsx";
import { MarkButtons, NONE, oddsOf, pct, Phrases, ScopeTabs, scopeOf, ShareBar, Shots, Trend } from "../market/bits.tsx";
import { PriceStrip } from "../market/PriceStrip.tsx";
import { rivalsQs } from "./MarketsPage.tsx";

const CCS: Cc[] = ["us", "jp", "cn"];
/** 前几个新人摊开看截图，其余一行一个 */
const BIG = 6;
const BG = /^背景[：:]\s*/;

/** 图上面那句：新人拿走了多少。多半来自刚上榜几天的新人时，不拿这个比例说事 */
function shareTitle(s: MarketSide | undefined, fresh: number, gone: number): string {
  if (!s?.newUsd && gone) return `现在没有新人在赚钱，${gone}个最近掉出了畅销榜`;
  if (!s?.usd) return "还没有App在这里赚到钱";
  if (!s.newUsd) return "还没有新人赚到钱";
  if (s.thinUsd > s.newUsd * 0.5) return `${fresh}个新人刚露头，收入还不稳`;
  return `新人拿走了${pct(s.newUsd, s.usd)}`;
}

type P = MarketPlayer & { spot: Spot };

export function MarketPage({ id, search }: { id: number; search: string }) {
  const scope = scopeOf(search);
  const res = useApi<MarketResp>(`/api/markets/${id}?${rivalsQs}`);
  const d = res.data;
  useScrollRestore(!!d);
  useTitle(d?.name);
  if (res.error) return <main className="mx-auto max-w-6xl px-4 pt-6"><ErrorBox msg={res.error} /><a href="/" onClick={onLinkClick} className="mt-4 inline-block underline decoration-line underline-offset-4 hover:decoration-ink">看全部赛道</a></main>;
  if (!d) return <main className="mx-auto max-w-6xl px-4 pt-6"><div className="h-[70vh] animate-pulse rounded-xl bg-surface-2" /></main>;

  const all = d.players.flatMap((a): P[] => { const spot = spotOf(a.by, scope); return spot ? [{ ...a, spot }] : []; }).sort((a, b) => b.spot.usd - a.spot.usd);
  const has = all.filter((a) => a.spot.usd > 0);
  const fresh = has.filter((a) => a.indie && !baits(a.reviews)), bait = has.filter((a) => a.indie && baits(a.reviews)), old = has.filter((a) => !a.indie).slice(0, 10);
  const gone = all.filter((a) => a.indie && !a.spot.usd && ((a.spot.prev ?? 0) >= 1000 || a.spot.days > 1)).sort((a, b) => (b.spot.prev ?? 0) - (a.spot.prev ?? 0));
  const angle = new Map(d.brief?.newcomers.map((x) => [x.id, x.angle]));
  const available = CCS.filter((c) => d.data.by[c]?.usd);
  const s = scope === "all" ? d.data.total : d.data.by[scope], tried = oddsOf(d.tried[scope], s?.newEarn ?? 0);
  const freshN = d.data.apps.filter((a) => a.indie && !baits(a.reviews) && (spotOf(a.by, scope)?.usd ?? 0) > 0).length;
  const risks = d.brief?.risks.filter((x) => !BG.test(x)) ?? [], known = d.brief?.risks.filter((x) => BG.test(x)).map((x) => x.replace(BG, "")) ?? [];
  const row = { asOf: d.asOf };
  return (
    <main className="mx-auto max-w-6xl px-4 pb-20">
      <button onClick={() => goBack("/")} className="mt-4 -ml-1 h-9 rounded-md px-1 text-sm text-ink-2 hover:text-ink">← 返回</button>
      <div className="mt-1 flex flex-wrap items-center justify-between gap-x-8 gap-y-3">
        <h1 className="flex flex-wrap items-center gap-x-3 text-[26px] font-semibold tracking-tight sm:text-[34px]">{d.name}{d.rival && <span className="rounded bg-ink px-2 text-sm leading-6 font-medium tracking-normal text-surface">你的赛道</span>}</h1>
        <MarkButtons marketId={d.id} initial={d.mark} />
      </div>
      <p className="mt-2 max-w-3xl text-lg leading-relaxed text-pretty">{(scope === "all" ? d.brief?.headline : d.brief?.by?.[scope]) ?? d.desc}</p>
      {d.brief?.payer && <p className="mt-2 max-w-4xl text-pretty text-ink-2">{d.brief.payer}</p>}

      <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold">{shareTitle(s, freshN, gone.length)}</h2>
        {available.length > 1 && <ScopeTabs value={scope} available={available} />}
      </div>
      {tried && s && <p className="mt-1 text-ink-2">近一年{tried.capped ? "至少有" : "约有"}{tried.n}个同类上架，{s.newEarn ? `每月赚到$${EARN.toLocaleString("en-US")}的有${s.newEarn}个` : `没有一个每月赚到$${EARN.toLocaleString("en-US")}`}。</p>}
      <div className="mt-3"><AgeChart apps={d.data.apps} scope={scope} asOf={d.asOf} /></div>
      <Countries d={d} />

      {fresh.length > 0 && (
        <section className="mt-12">
          <h2 className="text-xl font-semibold">新人靠什么进来</h2>
          <ul className="mt-5 grid gap-x-8 gap-y-10 md:grid-cols-2">
            {fresh.slice(0, BIG).map((a) => <Fresh key={a.id} a={a} angle={angle.get(a.id)} asOf={d.asOf} />)}
          </ul>
          {fresh.length > BIG && <PlayerRows {...row} apps={fresh.slice(BIG)} sub={(a) => angle.get(a.id) ?? a.about ?? a.subtitle ?? ""} />}
        </section>
      )}
      {gone.length > 0 && (
        <section className="mt-12">
          <h2 className="text-xl font-semibold">最近掉出畅销榜的新人</h2>
          <PlayerRows {...row} apps={gone} sub={(a) => a.about ?? a.subtitle ?? ""} was />
        </section>
      )}

      {d.brief && (
        <section className="mt-14 grid gap-x-8 gap-y-8 md:grid-cols-2">
          <div>
            <h2 className="text-xl font-semibold">风险</h2>
            <ul className="mt-3 list-disc space-y-2 pl-5">{risks.map((r, i) => <li key={i}>{r}</li>)}</ul>
            {known.length > 0 && <p className="mt-3 text-sm text-ink-3">下面是平台常识，不是从这里的数据看出来的：{known.join(" ")}</p>}
          </div>
          <div className="space-y-8">
            <div><h2 className="text-xl font-semibold">动手前先弄清</h2><p className="mt-3">{d.brief.check}</p></div>
            {d.brief.source && <div><h2 className="text-xl font-semibold">用户从哪来</h2><p className="mt-3">{d.brief.source.text}</p><Quotes d={d} qs={d.brief.source.quotes} /></div>}
          </div>
        </section>
      )}

      {bait.length > 0 && (
        <section className="mt-14">
          <h2 className="text-xl font-semibold">差评集中骂扣费的新App</h2>
          <p className="mt-1 text-ink-2">一共每月{fmtUsd(bait.reduce((n, a) => n + a.spot.usd, 0))}，没算进新人的钱。</p>
          <PlayerRows {...row} apps={bait} sub={(a) => baitText(a.reviews!)} />
        </section>
      )}

      {old.length > 0 && (
        <section className="mt-14">
          <h2 className="text-xl font-semibold">{old.some((a) => a.released && a.released >= new Date(Date.parse(d.asOf) - 365 * 86_400_000).toISOString()) ? "老产品和大团队的新品" : "老产品"}</h2>
          <PlayerRows {...row} apps={old} sub={(a) => `${baits(a.reviews) ? `${baitText(a.reviews!)}。` : ""}${a.about ?? a.subtitle ?? ""}`} />
        </section>
      )}

      {d.brief && d.brief.gap.length > 0 && (
        <section className="mt-14">
          <h2 className="text-xl font-semibold">用户还在抱怨什么</h2>
          <ul className="mt-4 grid gap-x-8 gap-y-8 md:grid-cols-2">
            {d.brief.gap.map((g, i) => <li key={i}><p className="font-medium">{g.text}</p><Quotes d={d} qs={g.quotes} /></li>)}
          </ul>
        </section>
      )}

      <Prices d={d} players={has} />
      <SearchFirst d={d} />

      {d.opps.length > 0 && (
        <section className="mt-14">
          <h2 className="text-xl font-semibold">以前写过的机会卡片</h2>
          <ul className="mt-3 space-y-2">{d.opps.map((o) => <li key={o.id}><a href={`/opps?ids=${o.id}`} onClick={onLinkClick} className="underline decoration-line underline-offset-4 hover:decoration-ink">{o.title}</a></li>)}</ul>
        </section>
      )}
      {d.next && <a href={`/m/${d.next.id}`} onClick={onLinkClick} className="mt-14 block rounded-xl bg-surface-2 p-4 hover:bg-line/70"><span className="text-sm text-ink-3">下一个赛道</span><span className="block text-lg font-semibold">{d.next.name}</span></a>}
    </main>
  );
}

const Quotes = ({ d, qs }: { d: MarketResp; qs: { id: string; zh?: string | null }[] }) => <>{qs.map(({ id, zh }) => { const q = d.quotes.find((x) => x.id === id); return q && <Quote key={id} q={q} zh={zh} />; })}</>;
const priceOf = (a: MarketPlayer) => priceLine({ iap: a.iap, iapCc: a.iapCc, price: a.price, currency: a.currency });

/** was：已经掉出榜的，右边写三周前赚多少 */
function PlayerRows({ apps, sub, asOf, was = false }: { apps: P[]; sub: (a: P) => string; asOf: string; was?: boolean }) {
  return (
    <ul className="mt-3 divide-y divide-line">
      {apps.map((a) => (
        <li key={a.id}>
          <a href={`/app/${a.id}?country=${a.cc}`} onClick={onLinkClick} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 py-2.5 hover:bg-surface-2 sm:grid-cols-[auto_minmax(0,1fr)_18rem_7rem]">
            <AppIcon url={a.icon} size={44} alt="" />
            <span className="min-w-0">
              <span className="block lg:truncate"><span className="font-medium">{a.name}</span><span className="ml-2 text-sm text-ink-3"><Phrases text={[ageOf(a.released, asOf), chartNote(a.spot, asOf)].filter(Boolean).join("，")} /></span></span>
              <span className="line-clamp-2 text-sm text-ink-2 sm:line-clamp-1">{sub(a)}</span>
            </span>
            <span className="hidden truncate text-sm text-ink-3 sm:block">{priceOf(a)}</span>
            {was
              ? <span className="tabular text-right text-sm text-ink-3">{!!a.spot.prev && <>三周前<span className="block text-base">{fmtUsd(a.spot.prev)}</span></>}</span>
              : <span className="tabular text-right"><span className={`block font-medium ${thin(a.spot.days) ? "text-ink-3" : ""}`}>{fmtUsd(a.spot.usd)}</span><span className="block text-sm"><Trend now={a.spot.usd} prev={a.spot.prev} /></span></span>}
          </a>
        </li>
      ))}
    </ul>
  );
}

/** 三国并排：钱多少、新人拿多少、第二名新人多少、上架的人里几个赚到 */
function Countries({ d }: { d: MarketResp }) {
  // 没有收入、但查过上架了多少同类的国家也列出来：没人赚到钱也是一个答案
  const cols = CCS.filter((c) => d.data.by[c]?.usd || oddsOf(d.tried[c], 0)).map((cc) => ({ cc, s: d.data.by[cc] ?? NONE }));
  const usd = (n: number | null | undefined) => (n ? fmtUsd(n) : "–");
  type Line = [string, (c: (typeof cols)[number]) => string];
  const rows: Line[] = [
    ["新人一共", (c) => usd(c.s.newUsd)],
    ...(cols.some((c) => c.s.baitUsd) ? [["差评骂扣费的新App", (c) => usd(c.s.baitUsd)] as Line] : []),
    ...(cols.some((c) => c.s.second) ? [["第二名新人", (c) => usd(c.s.second?.usd)] as Line] : []),
    ...(cols.some((c) => c.s.p10) ? [["赛道第10名", (c) => usd(c.s.p10)] as Line] : []),
    ["在赚钱的新人", (c) => (c.s.usd ? `${c.s.newEarn}个` : "–")],
    ...(cols.some((c) => oddsOf(d.tried[c.cc], c.s.newEarn)) ? [["近一年上架的同类", (c) => { const t = oddsOf(d.tried[c.cc], c.s.newEarn); return t ? `${t.capped ? "至少" : "约"}${t.n}个` : "–"; }] as Line] : []),
  ];
  if (!cols.some((c) => c.s.usd)) return null;
  return (
    <>
    <table className={`tabular mt-10 w-full table-fixed text-right text-[13px] sm:text-[15px] ${["", "max-w-xl", "max-w-3xl", ""][cols.length]}`}>
      <colgroup><col className="w-[27%] sm:w-52" />{cols.map((c) => <col key={c.cc} />)}</colgroup>
      <thead>
        <tr><td />{cols.map((c) => <th key={c.cc} scope="col" className="pb-1 pl-3 font-semibold sm:pl-8">{CC_ZH[c.cc]}</th>)}</tr>
      </thead>
      <tbody>
        <tr>
          <th scope="row" className="pt-1 text-left align-top font-normal text-ink-2 sm:pt-3">整个赛道一个月</th>
          {cols.map((c) => (
            <td key={c.cc} className="pb-3 pl-2 sm:pl-8">
              {c.s.usd ? <>
                <span className="block text-base font-semibold tracking-tight whitespace-nowrap sm:text-[26px]">{fmtUsd(c.s.usd)}</span>
                <span className="block text-xs sm:text-sm"><Trend now={c.s.usd} prev={c.s.prev} /></span>
                <ShareBar side={c.s} className="mt-1.5" />
              </> : <span className="block pt-1 text-ink-3 sm:pt-2">没有App在畅销榜</span>}
            </td>
          ))}
        </tr>
        {rows.map(([name, val]) => (
          <tr key={name} className="border-t border-line"><th scope="row" className="py-1.5 text-left font-normal text-ink-2">{name}</th>{cols.map((c) => <td key={c.cc} className="py-1.5 pl-2 whitespace-nowrap sm:pl-8">{val(c)}</td>)}</tr>
        ))}
      </tbody>
    </table>
    <p className="mt-3 text-sm text-pretty text-ink-3">收入按畅销榜名次估，苹果抽成前，买量花了多少看不到。美国典型误差1.6倍，日本、中国可能到3倍。</p>
    </>
  );
}

function Fresh({ a, angle, asOf }: { a: P; angle: string | undefined; asOf: string }) {
  const note = chartNote(a.spot, asOf);
  return (
    <li className="min-w-0">
      <a href={`/app/${a.id}?country=${a.cc}`} onClick={onLinkClick} className="flex items-start gap-3">
        <AppIcon url={a.icon} size={52} alt="" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[17px] font-semibold hover:underline">{a.name}</span>
          <span className="block text-sm text-ink-3 lg:truncate"><Phrases text={[ageOf(a.released, asOf), priceOf(a)].filter(Boolean).join("，")} /></span>
          {note && <span className="block text-sm text-ink-3 lg:truncate">{note}</span>}
        </span>
        <span className="tabular shrink-0 text-right"><span className={`block text-[17px] font-semibold ${thin(a.spot.days) ? "text-ink-3" : ""}`}>{fmtUsd(a.spot.usd)}</span><span className="block text-sm"><Trend now={a.spot.usd} prev={a.spot.prev} /></span></span>
      </a>
      <p className="mt-2">{angle ?? a.about ?? a.subtitle}</p>
      <div className="mt-3"><Shots urls={a.shots} name={a.name} h={210} /></div>
    </li>
  );
}

function Quote({ q, zh }: { q: MarketQuote; zh?: string | null }) {
  const [raw, setRaw] = useState(false);
  return (
    <blockquote className="mt-3 rounded-xl bg-surface-2 p-3 text-sm">
      <p className="line-clamp-6">{zh && !raw ? zh : q.text}</p>
      <footer className="mt-1.5 text-ink-3">{"★".repeat(q.stars)}，<a href={`/app/${q.appId}?country=${q.country}`} onClick={onLinkClick} className="hover:text-ink">{q.app}</a>，{CC_ZH[q.country as Cc] ?? q.country}，{q.date}{zh && <button onClick={() => setRaw(!raw)} className="ml-3 hover:text-ink">{raw ? "看译文" : "看原文"}</button>}</footer>
    </blockquote>
  );
}

const PERIODS: Period[] = ["week", "month", "year", "lifetime"];
/** 够五个价格才画图；少的直接写出来 */
function Prices({ d, players }: { d: MarketResp; players: P[] }) {
  const known = players.filter((p) => p.iapCc && PERIODS.some((k) => ladder(p.iap)[k]));
  if (!known.length) return null;
  const chart = PERIODS.map((k) => known.filter((p) => ladder(p.iap)[k]).length).filter((n) => n >= 3).reduce((a, b) => a + b, 0) >= 5;
  return (
    <section className="mt-14">
      <h2 className="text-xl font-semibold">大家收多少钱</h2>
      {d.brief?.pricing && <p className="mt-2 max-w-3xl">{d.brief.pricing}</p>}
      {chart ? <div className="mt-4"><PriceStrip players={known} /></div> : (
        <ul className="tabular mt-3 space-y-1.5">{known.map((p) => <li key={p.id} className="flex items-center gap-2.5"><AppIcon url={p.icon} size={24} /><span className="font-medium">{p.name}</span><span className="text-ink-2">{PERIODS.flatMap((k) => { const v = ladder(p.iap)[k]; return v ? [`${PERIOD_ZH[k]}${money(v.price, CURRENCY[p.iapCc!])}`] : []; }).join("，")}</span></li>)}</ul>
      )}
    </section>
  );
}

/** 商店搜索第一屏：你上架以后要和谁挤在一起 */
function SearchFirst({ d }: { d: MarketResp }) {
  const cols = CCS.flatMap((cc) => (d.supply[cc]?.pages[0] ? [{ cc, page: d.supply[cc]!.pages[0]! }] : []));
  if (!cols.length) return null;
  const yearAgo = new Date(Date.parse(d.asOf) - 365 * 86_400_000).toISOString().slice(0, 10);
  return (
    <section className="mt-14">
      <h2 className="text-xl font-semibold">在商店里搜，前10名是谁</h2>
      <div className="mt-4 grid gap-x-8 gap-y-8 md:grid-cols-3">
        {cols.map(({ cc, page }) => {
          const n = page.top.filter((a) => a.released && a.released >= yearAgo).length;
          return (
            <div key={cc}>
              <h3 className="font-medium">{CC_ZH[cc]}搜「{page.term}」</h3>
              <p className="text-sm text-ink-2">{n ? `${n}个是近一年上架的` : "没有一个是近一年上架的"}</p>
              <ol className="tabular mt-2 space-y-1 text-sm">
                {page.top.map((a, i) => (
                  <li key={a.id} className="grid grid-cols-[1.5rem_minmax(0,1fr)_auto] gap-x-1">
                    <span className="text-ink-3">{i + 1}</span>
                    <span className={`truncate ${a.released && a.released >= yearAgo ? "font-semibold text-new" : ""}`}>{shortName(a.name)}</span>
                    <span className="text-ink-3">{fmtCount(a.ratings)}评分，{a.released?.slice(0, 4)}</span>
                  </li>
                ))}
              </ol>
            </div>
          );
        })}
      </div>
    </section>
  );
}
