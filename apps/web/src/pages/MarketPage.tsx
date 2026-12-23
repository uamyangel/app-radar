import { useState } from "react";
import { baits } from "@app-radar/shared/markets";
import type { Cc, MarketPlayer, MarketQuote, MarketResp } from "../../functions/_lib/types.ts";
import { AppIcon, ErrorBox } from "../components/bits.tsx";
import { useApi } from "../lib/api.ts";
import { ageOf, daysOf, CC_ZH, fmtUsd, shortName } from "../lib/money.ts";
import { goBack, onLinkClick, useScrollRestore, useTitle } from "../lib/router.ts";
import { fmtCount } from "../lib/format.ts";
import { AgeChart, baitText } from "../market/AgeChart.tsx";
import { MarkButtons, oddsOf, pct, ScopeTabs, scopeOf, ShareBar, Shots, Trend, type Scope } from "../market/bits.tsx";
import { PriceStrip } from "../market/PriceStrip.tsx";
import { priceLine } from "./NewcomersPage.tsx";

const CCS: Cc[] = ["us", "jp", "cn"];
/** 前几个新人摊开看截图，其余一行一个 */
const BIG = 6;

export function MarketPage({ id, search }: { id: number; search: string }) {
  const scope = scopeOf(search);
  const res = useApi<MarketResp>(`/api/markets/${id}`);
  const d = res.data?.id === id || res.data ? res.data : undefined;
  useScrollRestore(!!d);
  useTitle(d?.name);
  if (res.error) return <main className="mx-auto max-w-6xl px-4 pt-6"><ErrorBox msg={res.error} /></main>;
  if (!d) return <main className="mx-auto max-w-6xl px-4 pt-6"><div className="h-[70vh] animate-pulse rounded-xl bg-surface-2" /></main>;

  const usdOf = (a: MarketPlayer) => (scope === "all" ? a.usdSum : a.usd[scope] ?? 0);
  const has = d.players.filter((a) => usdOf(a) > 0).sort((a, b) => usdOf(b) - usdOf(a));
  const fresh = has.filter((a) => a.indie && !baits(a.reviews)), bait = has.filter((a) => a.indie && baits(a.reviews)), old = has.filter((a) => !a.indie).slice(0, 10);
  const angle = new Map(d.brief?.newcomers.map((x) => [x.id, x.angle]));
  const available = CCS.filter((c) => d.data.by[c]);
  const s = scope === "all" ? d.data.total : d.data.by[scope], tried = oddsOf(d.tried[scope], s?.newEarn ?? 0);
  return (
    <main className="mx-auto max-w-6xl px-4 pb-20">
      <button onClick={() => goBack("/")} className="mt-4 -ml-1 h-9 rounded-md px-1 text-sm text-ink-2 hover:text-ink">← 返回</button>
      <div className="mt-1 flex flex-wrap items-center justify-between gap-x-8 gap-y-3">
        <h1 className="text-[26px] font-semibold tracking-tight sm:text-[34px]">{d.name}</h1>
        <MarkButtons marketId={d.id} initial={d.mark} />
      </div>
      <p className="mt-2 max-w-3xl text-lg leading-relaxed text-pretty">{d.brief?.headline ?? d.desc}</p>
      {d.brief?.payer && <p className="mt-2 max-w-4xl text-pretty text-ink-2">{d.brief.payer}</p>}

      <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold">{s && s.usd ? `新人拿走了${pct(s.newUsd, s.usd)}` : "谁在赚钱"}</h2>
        {available.length > 1 && <ScopeTabs value={scope} available={available} />}
      </div>
      {tried && s && <p className="mt-1 text-ink-2">近一年{tried.capped ? "至少有" : "约有"}{tried.n}个同类上架，每月赚到$2,000的有{s.newEarn}个。</p>}
      <div className="mt-3"><AgeChart apps={d.data.apps} scope={scope} asOf={d.asOf} /></div>
      <Countries d={d} />

      {fresh.length > 0 && (
        <section className="mt-12">
          <h2 className="text-xl font-semibold">新人靠什么进来</h2>
          <ul className="mt-5 grid gap-x-8 gap-y-10 md:grid-cols-2">
            {fresh.slice(0, BIG).map((a) => <Fresh key={a.id} a={a} angle={angle.get(a.id)} usd={usdOf(a)} asOf={d.asOf} />)}
          </ul>
          {fresh.length > BIG && <PlayerRows apps={fresh.slice(BIG)} usdOf={usdOf} sub={(a) => [ageOf(a.released, d.asOf), daysOf(a.days), angle.get(a.id) ?? a.subtitle].filter(Boolean).join("，")} />}
        </section>
      )}

      {d.brief && (
        <section className="mt-14 grid gap-x-8 gap-y-6 md:grid-cols-2">
          <div><h2 className="text-xl font-semibold">风险</h2><ul className="mt-3 list-disc space-y-2 pl-5">{d.brief.risks.map((r, i) => <li key={i}>{r}</li>)}</ul></div>
          <div><h2 className="text-xl font-semibold">动手前先弄清</h2><p className="mt-3">{d.brief.check}</p></div>
        </section>
      )}

      {bait.length > 0 && (
        <section className="mt-14">
          <h2 className="text-xl font-semibold">差评集中骂扣费的新App</h2>
          <p className="mt-1 text-ink-2">一共每月{fmtUsd(bait.reduce((n, a) => n + usdOf(a), 0))}，没算进新人的钱。</p>
          <PlayerRows apps={bait} usdOf={usdOf} sub={(a) => `${ageOf(a.released, d.asOf)}，${baitText(a.reviews!)}`} />
        </section>
      )}

      {old.length > 0 && (
        <section className="mt-14">
          <h2 className="text-xl font-semibold">老产品</h2>
          <PlayerRows apps={old} usdOf={usdOf} sub={(a) => `${ageOf(a.released, d.asOf)}，${fmtCount(a.ratings)}个评分${a.ratingAvg ? `，${a.ratingAvg.toFixed(1)}星` : ""}`} />
        </section>
      )}

      {d.brief && d.brief.gap.length > 0 && (
        <section className="mt-14">
          <h2 className="text-xl font-semibold">用户还在抱怨什么</h2>
          <ul className="mt-4 grid gap-x-8 gap-y-8 md:grid-cols-2">
            {d.brief.gap.map((g, i) => (
              <li key={i}>
                <p className="font-medium">{g.text}</p>
                {g.quotes?.map(({ id, zh }) => { const q = d.quotes.find((x) => x.id === id); return q && <Quote key={id} q={q} zh={zh} />; })}
              </li>
            ))}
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

function PlayerRows({ apps, usdOf, sub }: { apps: MarketPlayer[]; usdOf: (a: MarketPlayer) => number; sub: (a: MarketPlayer) => string }) {
  return (
    <ul className="mt-3 divide-y divide-line">
      {apps.map((a) => (
        <li key={a.id}>
          <a href={`/app/${a.id}?country=${a.cc}`} onClick={onLinkClick} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 py-2.5 hover:bg-surface-2 sm:grid-cols-[auto_minmax(0,1fr)_16rem_6rem_6rem]">
            <AppIcon url={a.icon} size={40} alt="" />
            <span className="min-w-0">
              <span className="block truncate font-medium">{shortName(a.name)}</span>
              <span className="block truncate text-sm text-ink-3">{sub(a)}</span>
            </span>
            <span className="hidden truncate text-sm text-ink-2 sm:block">{priceLine(a.iap, a.price)}</span>
            <span className="tabular hidden text-right text-sm sm:block"><Trend now={a.now} prev={a.prev} /></span>
            <span className="tabular text-right font-medium">{fmtUsd(usdOf(a))}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

/** 三国并排：钱多少、新人拿多少、第二名新人多少、上架的人里几个赚到 */
function Countries({ d }: { d: MarketResp }) {
  const cols = CCS.filter((c) => d.data.by[c]).map((cc) => ({ cc, s: d.data.by[cc]! }));
  const usd = (n: number | null | undefined) => (n ? fmtUsd(n) : "–");
  type Line = [string, (c: (typeof cols)[number]) => string];
  const rows: Line[] = [
    ["新人一共", (c) => usd(c.s.newUsd)],
    ...(cols.some((c) => c.s.baitUsd) ? [["差评骂扣费的新App", (c) => usd(c.s.baitUsd)] as Line] : []),
    ...(cols.some((c) => c.s.newTop[1]) ? [["第二名新人", (c) => usd(c.s.newTop[1])] as Line] : []),
    ...(cols.some((c) => c.s.p10) ? [["赛道第10名", (c) => usd(c.s.p10)] as Line] : []),
    ["在赚钱的新人", (c) => `${c.s.newEarn}个`],
    ...(cols.some((c) => oddsOf(d.tried[c.cc], c.s.newEarn)) ? [["近一年上架的同类", (c) => { const t = oddsOf(d.tried[c.cc], c.s.newEarn); return t ? `${t.capped ? "至少" : "约"}${t.n}个` : "–"; }] as Line] : []),
  ];
  return (
    <table className="tabular mt-10 w-full table-fixed text-right text-sm sm:text-[15px]">
      <colgroup><col className="w-[31%] sm:w-52" />{cols.map((c) => <col key={c.cc} />)}</colgroup>
      <thead>
        <tr><td />{cols.map((c) => <th key={c.cc} scope="col" className="pb-1 pl-3 font-semibold sm:pl-8">{CC_ZH[c.cc]}</th>)}</tr>
      </thead>
      <tbody>
        <tr>
          <th scope="row" className="pt-1 text-left align-top font-normal text-ink-2 sm:pt-3">整个赛道一个月</th>
          {cols.map((c) => (
            <td key={c.cc} className="pb-3 pl-3 sm:pl-8">
              <span className="block text-lg font-semibold tracking-tight sm:text-[26px]">{fmtUsd(c.s.usd)}</span>
              <span className="block text-sm"><Trend now={c.s.now} prev={c.s.prev} /></span>
              <ShareBar side={c.s} className="mt-1.5" />
            </td>
          ))}
        </tr>
        {rows.map(([name, val]) => (
          <tr key={name} className="border-t border-line"><th scope="row" className="py-1.5 text-left font-normal text-ink-2">{name}</th>{cols.map((c) => <td key={c.cc} className="py-1.5 pl-3 sm:pl-8">{val(c)}</td>)}</tr>
        ))}
      </tbody>
    </table>
  );
}

function Fresh({ a, angle, usd, asOf }: { a: MarketPlayer; angle: string | undefined; usd: number; asOf: string }) {
  const price = priceLine(a.iap, a.price);
  return (
    <li className="min-w-0">
      <a href={`/app/${a.id}?country=${a.cc}`} onClick={onLinkClick} className="flex items-start gap-3">
        <AppIcon url={a.icon} size={52} alt="" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[17px] font-semibold hover:underline">{shortName(a.name)}</span>
          <span className="block truncate text-sm text-ink-3">{[ageOf(a.released, asOf), daysOf(a.days), price].filter(Boolean).join("，")}</span>
        </span>
        <span className="tabular shrink-0 text-right"><span className="block text-[17px] font-semibold">{fmtUsd(usd)}</span><span className="block text-sm"><Trend now={a.now} prev={a.prev} /></span></span>
      </a>
      <p className={`mt-2 ${angle ? "" : "text-ink-2"}`}>{angle ?? a.subtitle ?? a.about?.split("\n")[0]}</p>
      <div className="mt-3"><Shots urls={a.shots} name={shortName(a.name)} h={210} /></div>
    </li>
  );
}

function Quote({ q, zh }: { q: MarketQuote; zh?: string | null }) {
  const [raw, setRaw] = useState(false);
  return (
    <blockquote className="mt-3 rounded-xl bg-surface-2 p-3 text-sm">
      <p className="line-clamp-6">{zh && !raw ? zh : q.text}</p>
      <footer className="mt-1.5 text-ink-3">{"★".repeat(q.stars)}，<a href={`/app/${q.appId}?country=${q.country}`} onClick={onLinkClick} className="hover:text-ink">{q.app ? shortName(q.app) : ""}</a>，{CC_ZH[q.country as Cc] ?? q.country}，{q.date}{zh && <button onClick={() => setRaw(!raw)} className="ml-3 hover:text-ink">{raw ? "看译文" : "看原文"}</button>}</footer>
    </blockquote>
  );
}

function Prices({ d, players }: { d: MarketResp; players: MarketPlayer[] }) {
  if (players.filter((p) => p.iap?.length).length < 3) return null;
  return (
    <section className="mt-14">
      <h2 className="text-xl font-semibold">大家收多少钱</h2>
      {d.brief?.pricing && <p className="mt-2 max-w-3xl">{d.brief.pricing}</p>}
      <div className="mt-4"><PriceStrip players={players} /></div>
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
