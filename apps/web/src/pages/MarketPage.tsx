import { useState, type ReactNode } from "react";
import { CURRENCY, ladder, PERIOD_ZH, periodText, priceIn, type Period, type StorePrice } from "@app-radar/shared/price";
import { baits, EARN, spotOf, steady, whyNot, type MarketSide, type Spot } from "@app-radar/shared/markets";
import type { Cc, MarketPlayer, MarketQuote, MarketResp } from "../../functions/_lib/types.ts";
import { AppIcon, ErrorBox } from "../components/bits.tsx";
import { useApi } from "../lib/api.ts";
import { ageOf, CC_ZH, chartNote, fmtUsd, shortName, starText, thin, whyText } from "../lib/money.ts";
import { goBack, onLinkClick, useScrollRestore, useTitle } from "../lib/router.ts";
import { fmtCount } from "../lib/format.ts";
import { AgeChart, baitText } from "../market/AgeChart.tsx";
import { atLeast, MarkButtons, NONE, oddsOf, pct, Phrases, ScopeTabs, scopeOf, ShareBar, Shots, Spark, Trend } from "../market/bits.tsx";
import { Flow } from "../market/Flow.tsx";
import { PriceStrip } from "../market/PriceStrip.tsx";
import { rivalsQs } from "./MarketsPage.tsx";

const CCS: Cc[] = ["us", "jp", "cn"];
/** 前几个新人摊开看截图，其余一行一个 */
const BIG = 6;
/** 低于这个数的不摊开讲：付费榜尾巴上偶尔露一下 */
const SOME = 500;
const BG = /^背景[：:]\s*/;

/** 图上面那句：新人拿走了多少。多半来自还没站稳的新人时，不拿这个比例说事 */
function shareTitle(s: MarketSide | undefined, fresh: number, gone: number, place: string, by?: MarketResp["data"]["by"]): string {
  // 三国合看时，看不全的国家不混进比例里
  const sides = by ? CCS.flatMap((cc) => (by[cc]?.usd ? [{ cc, s: by[cc]! }] : [])) : [], clear = sides.filter((x) => !atLeast(x.s));
  if (clear.length && clear.length < sides.length && s && s.thinUsd <= s.newUsd * 0.5) {
    const usd = clear.reduce((n, x) => n + x.s.usd, 0), mine = clear.reduce((n, x) => n + x.s.newUsd, 0), where = clear.map((x) => CC_ZH[x.cc]).join("和");
    return !mine && s.baitUsd >= EARN ? `进了畅销榜的新人都被集中骂扣费，合计每月${fmtUsd(s.baitUsd)}` : mine ? `${where}的新人拿走了${pct(mine, usd)}，${sides.filter((x) => atLeast(x.s)).map((x) => CC_ZH[x.cc]).join("和")}看不全` : `${where}还没有新人进畅销榜`;
  }
  if (s && !s.newUsd && s.baitUsd >= EARN) return `${place}进了畅销榜的新人都被集中骂扣费，合计每月${fmtUsd(s.baitUsd)}`;
  if (!s?.newUsd && gone) return `${place}现在没有新人在榜上，${gone}个最近掉出去了`;
  if (!s?.usd) return `${place}还没有App进畅销榜`;
  if (!s.newUsd) return `${place}还没有新人进畅销榜`;
  if (atLeast(s)) return `${place}还没有App稳过上榜门槛`;
  if (s.thinUsd > s.newUsd * 0.5) return fresh === 1 ? "只有一个新人，还没站稳" : "新人的钱多半来自还没站稳的App";
  return s.newUsd >= s.usd * 0.995 ? `看得见的钱都在新人手里` : `新人拿走了${pct(s.newUsd, s.usd)}`;
}
/** 最上面那句：上架了多少个、站稳几个、拿走多少。做不做，先看这个比例 */
function oddsTitle(tried: { n: number; capped: boolean } | null, s: MarketSide | undefined, share: string, partial: boolean): string {
  if (!tried) return partial ? "看得见的只是订阅的钱" : share;
  const head = `近一年上架的${tried.capped ? "至少" : "约"}${tried.n}个同类里，${s?.steady ? `${s.steady}家站稳了${s.held > s.steady ? `（${s.held}个App）` : ""}` : "还没有一家站稳"}`;
  return partial || !s?.steady || !/^新人拿走了\d/.test(share) ? head : `${head}，${share.replace("新人拿走了", "新人拿走")}的钱`;
}
const CHART = { free: "免费榜", paid: "付费榜" } as const;

type P = Omit<MarketPlayer, "price"> & { spot: Spot; iap: StorePrice["iap"]; iapCc: Cc | null; price: string };
/** 选了哪国，评分、价格、点进去的页面就都是哪国的 */
const seenIn = (a: MarketPlayer, scope: Cc | "all", spot: Spot): P => {
  const order = (Object.entries(a.by) as [Cc, Spot][]).sort((x, y) => y[1].usd - x[1].usd).map(([c]) => c), { iap, iapCc, text } = priceIn(a.stores, scope, order);
  return { ...a, spot, iap, iapCc, price: text, ...(scope === "all" ? {} : { cc: scope, stars: spot.stars ?? null, starsN: spot.ratings }) };
};
const SEC = "mt-14 scroll-mt-28";

/** 页面长：滚过图以后，几节的名字留在导航下面，点了直接过去 */
function Jump({ xs }: { xs: [string, string][] }) {
  return (
    <nav aria-label="这一页的几节" className="strip sticky top-[52px] z-10 -mx-4 mt-10 flex gap-6 border-b border-line bg-surface px-4 text-sm whitespace-nowrap sm:mx-0 sm:px-0">
      {xs.map(([id, text]) => <a key={id} href={`#${id}`} onClick={(e) => { e.preventDefault(); document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" }); }} className="py-2.5 text-ink-2 hover:text-ink">{text}</a>)}
    </nav>
  );
}

export function MarketPage({ id, search }: { id: number; search: string }) {
  const scope = scopeOf(search);
  const res = useApi<MarketResp>(`/api/markets/${id}?${rivalsQs}`);
  const d = res.data;
  useScrollRestore(!!d);
  useTitle(d?.name);
  if (res.error) return <main className="mx-auto max-w-6xl px-4 pt-6"><ErrorBox msg={res.error} /><a href="/" onClick={onLinkClick} className="mt-4 inline-block underline decoration-line underline-offset-4 hover:decoration-ink">看全部赛道</a></main>;
  if (!d) return <main className="mx-auto max-w-6xl px-4 pt-6"><div className="h-[70vh] animate-pulse rounded-xl bg-surface-2" /></main>;

  const all = d.players.flatMap((a): P[] => { const spot = spotOf(a.by, scope); return spot ? [seenIn(a, scope, spot)] : []; }).sort((a, b) => b.spot.usd - a.spot.usd);
  const has = all.filter((a) => a.spot.usd > 0);
  const fresh = has.filter((a) => a.indie && !baits(a.reviews) && a.spot.usd >= SOME), bait = has.filter((a) => a.indie && baits(a.reviews)), old = has.filter((a) => !a.indie).slice(0, 10);
  const gone = all.filter((a) => a.indie && !a.spot.usd && ((a.spot.prev ?? 0) >= 1000 || (a.spot.days > 1 && (a.spot.peak ?? 0) >= SOME))).sort((a, b) => (b.spot.prev ?? 0) - (a.spot.prev ?? 0));
  const angle = new Map(d.brief?.newcomers.map((x) => [x.id, x.angle]));
  const available = CCS.filter((c) => c === scope || d.data.by[c] || oddsOf(d.tried[c], 0) || d.data.trying.some((t) => t.cc === c));
  // 这一国还没有新人做成：别国的新人靠什么做成的照样列出来
  const abroad = scope !== "all" && !fresh.length ? d.players.flatMap((a): P[] => { const spot = spotOf(a.by, "all"); return spot && a.indie && !baits(a.reviews) && spot.usd >= SOME ? [seenIn(a, "all", spot)] : []; }).sort((a, b) => b.spot.usd - a.spot.usd) : [];
  const s = scope === "all" ? d.data.total : d.data.by[scope], tried = oddsOf(d.tried[scope], s?.newEarn ?? 0);
  const freshN = d.data.apps.filter((a) => a.indie && !baits(a.reviews) && (spotOf(a.by, scope)?.usd ?? 0) > 0).length;
  const risks = d.brief?.risks.filter((x) => !BG.test(x)) ?? [], known = d.brief?.risks.filter((x) => BG.test(x)).map((x) => x.replace(BG, "")) ?? [];
  // 路现在还通不通：站稳的新人里最晚上架的那个
  const young = has.filter((a) => a.indie && !baits(a.reviews) && a.released && a.spot.last === d.asOf && steady(a.spot, d.asOf)).sort((a, b) => b.released!.localeCompare(a.released!))[0];
  const row = { asOf: d.asOf };
  const outside = d.brief?.outside && (scope === "all" || d.brief.outside.cc.includes(scope)) ? d.brief.outside.text : null;
  const share = shareTitle(s, freshN, gone.length, scope === "all" ? "" : CC_ZH[scope], scope === "all" ? d.data.by : undefined);
  const partial = !!outside && !!d.brief?.outside?.most, title = oddsTitle(tried, s, share, partial), removed = gone.filter((g) => g.spot.gone).length;
  const doors = CCS.flatMap((cc) => (d.data.doors[cc] && (scope === "all" || cc === scope) ? [[cc, d.data.doors[cc]!] as const] : []));
  const say = [
    s && s.newEarn > s.held && `看得到每月赚$${EARN.toLocaleString("en-US")}以上的新人有${s.newEarn}个，站稳的${s.held}个`,
    s && s.solo > 0 && `站稳的里面${s.solo === s.steady ? (s.solo > 1 ? "都" : "") : `${s.solo}家`}是个人开发者`,
    gone.length > 0 && `${gone.length}个上过榜又掉了出去${removed ? `，其中${removed}个已从商店下架` : ""}`,
    young && `站稳的里面上架最晚的是${young.name}，${ageOf(young.released, d.asOf)}，每月${fmtUsd(young.spot.usd)}`,
    title !== share && !title.includes("拿走") && !partial && share,
  ].filter(Boolean).join("。");
  const floors = CCS.flatMap((cc) => (d.data.floors[cc] && (scope === "all" ? !!d.data.by[cc]?.usd : cc === scope) ? [[cc, d.data.floors[cc]!] as const] : []));
  // 三国合看时，在哪国看得见收入都算看得见；只看一国时写明它在别国赚多少
  const paid = new Map(d.data.apps.filter((a) => a.usdSum >= SOME).map((a) => [a.id, a.by]));
  const trying = d.data.trying.filter((t) => (scope === "all" ? !paid.has(t.id) : t.cc === scope) && !gone.some((g) => g.id === t.id)).sort((a, b) => a.best - b.best);
  const flow = d.data.daily[scope];
  return (
    <main className="mx-auto max-w-6xl px-4 pb-20">
      <button onClick={() => goBack("/")} className="mt-4 -ml-1 h-9 rounded-md px-1 text-sm text-ink-2 hover:text-ink">← 返回</button>
      <div className="mt-1 flex flex-wrap items-center justify-between gap-x-8 gap-y-3">
        <h1 className="flex flex-wrap items-center gap-x-3 text-[26px] font-semibold tracking-tight sm:text-[34px]">{d.name}{d.rival && <span className="rounded bg-ink px-2 text-sm leading-6 font-medium tracking-normal text-surface">你的赛道</span>}</h1>
        <MarkButtons marketId={d.id} initial={d.mark} />
      </div>
      <p className="mt-2 max-w-3xl text-lg leading-relaxed text-pretty">{(scope === "all" ? d.brief?.headline : d.brief?.by?.[scope] ?? (abroad.length ? d.brief?.headline : null)) ?? d.desc}</p>
      {d.brief?.caution && (scope === "all" || d.brief.caution.cc.includes(scope)) && <p className="mt-1 max-w-3xl text-pretty text-down">{d.brief.caution.text}</p>}
      {d.brief?.payer && <p className="mt-2 max-w-4xl text-pretty text-ink-2">{d.brief.payer}{scope !== "all" && d.brief.payerBy?.[scope]}</p>}

      <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
        <h2 className="min-w-0 flex-1 basis-72 text-xl font-semibold text-pretty">{title}</h2>
        {available.length > 1 && <ScopeTabs value={scope} available={available} />}
      </div>
      {say && <p className="mt-1 max-w-4xl text-pretty text-ink-2">{say}。</p>}
      {outside && <p className="mt-1 max-w-4xl text-pretty text-ink-2">{outside}</p>}
      {floors.length > 0 && <p className="mt-1 max-w-4xl text-pretty text-ink-2">{`每月不到${floors.map(([cc, f]) => `${fmtUsd(f).replace("不到", "")}${scope === "all" ? `（${CC_ZH[cc]}）` : ""}`).join("、")}的进不了畅销榜前100名${has.length ? "，能看到的那些是从付费榜或者断断续续上榜的日子估的" : ""}。`}{doors.length > 0 && `同样的App放在别的品类，门槛会低很多：${doors.map(([cc, x]) => `${CC_ZH[cc]}的${x.genre}只要${fmtUsd(x.floor)}`).join("，")}，都已经有新人在里面。`}</p>}
      <div className="mt-3"><AgeChart apps={d.data.apps} scope={scope} asOf={d.asOf} /></div>
      <Countries d={d} />
      {flow.usd.some((x) => x > 0) && <section className="mt-10"><h2 className="mb-3 text-xl font-semibold">最近{d.data.days.length}天</h2><Flow days={d.data.days} {...flow} /></section>}

      <Jump xs={([["fresh", "新人", fresh.length + abroad.length > 0], ["price", "定价", has.some((p) => p.iapCc && PERIODS.some((k) => ladder(p.iap)[k]))], ["gap", "抱怨", !!d.brief?.gap.length], ["risk", "风险", !!d.brief], ["search", "搜索", CCS.some((cc) => showSearch(d, cc, scope))], ["old", "老产品", old.length > 0], ["gone", "掉出去的", gone.length > 0], ["down", "下载榜上的", trying.length > 0]] as [string, string, boolean][]).filter((x) => x[2]).map(([a, b]) => [a, b])} />

      {fresh.length > 0 && (
        <section id="fresh" className={SEC}>
          <h2 className="text-xl font-semibold">新人靠什么进来</h2>
          <ul className="mt-5 grid gap-x-8 gap-y-10 md:grid-cols-2">
            {fresh.slice(0, BIG).map((a) => <Fresh key={a.id} a={a} angle={angle.get(a.id)} asOf={d.asOf} line={lineOf(d, a.id, scope)} />)}
          </ul>
          {fresh.length > BIG && <PlayerRows {...row} apps={fresh.slice(BIG)} sub={(a) => angle.get(a.id) ?? a.about ?? a.subtitle ?? ""} />}
        </section>
      )}
      {abroad.length > 0 && (
        <section id="fresh" className={SEC}>
          <h2 className="text-xl font-semibold">别国的新人靠什么做成的</h2>
          <ul className="mt-5 grid gap-x-8 gap-y-10 md:grid-cols-2">
            {abroad.slice(0, 4).map((a) => <Fresh key={a.id} a={a} angle={angle.get(a.id)} asOf={d.asOf} line={lineOf(d, a.id, "all")} where={(Object.entries(a.by) as [Cc, Spot][]).filter(([, x]) => x.usd >= SOME).map(([c]) => CC_ZH[c]).join("、")} />)}
          </ul>
        </section>
      )}
      <Prices d={d} players={has} />

      {d.brief && d.brief.gap.length > 0 && (
        <section id="gap" className={SEC}>
          <h2 className="text-xl font-semibold">用户还在抱怨什么</h2>
          <ul className="mt-4 grid gap-x-8 gap-y-8 md:grid-cols-2">
            {d.brief.gap.map((g, i) => <li key={i}><p className="font-medium">{g.text}</p><Quotes d={d} qs={g.quotes} /></li>)}
          </ul>
        </section>
      )}

      {d.brief && (
        <section id="risk" className={`${SEC} grid gap-x-8 gap-y-8 md:grid-cols-2`}>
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

      <SearchFirst d={d} scope={scope} />

      {old.length > 0 && (
        <section id="old" className={SEC}>
          <h2 className="text-xl font-semibold">{old.some((a) => a.released && a.released >= new Date(Date.parse(d.asOf) - 365 * 86_400_000).toISOString()) ? "老产品和大团队的新品" : "老产品"}</h2>
          <PlayerRows {...row} apps={old} sub={(a) => `${baits(a.reviews) ? `${baitText(a.reviews!)}。` : ""}${a.about ?? a.subtitle ?? ""}`} />
        </section>
      )}

      {bait.length > 0 && (
        <section className="mt-14">
          <h2 className="text-xl font-semibold">差评集中骂扣费的新App</h2>
          <p className="mt-1 text-ink-2">一共每月{fmtUsd(bait.reduce((n, a) => n + a.spot.usd, 0))}，没算进新人的钱。</p>
          <PlayerRows {...row} apps={bait} sub={(a) => baitText(a.reviews!)} />
        </section>
      )}

      {gone.length > 0 && (
        <section id="gone" className={SEC}>
          <h2 className="text-xl font-semibold">最近掉出榜单的新人</h2>
          <PlayerRows {...row} max={5} apps={gone} sub={(a) => a.about ?? a.subtitle ?? ""} was />
        </section>
      )}
      {trying.length > 0 && <Down key={scope} xs={trying} paid={paid} asOf={d.asOf} />}
      {d.unseen.length > 0 && (
        <section className="mt-12">
          <h2 className="text-xl font-semibold">你跟踪的竞品里，最近在榜上看不到的</h2>
          <ul className="mt-3 grid gap-x-8 md:grid-cols-2">
            {d.unseen.map((a) => <li key={a.id} className="border-b border-line"><a href={`/app/${a.id}?country=${a.cc}`} onClick={onLinkClick} className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 py-2.5 hover:bg-surface-2"><AppIcon url={a.icon} size={40} alt="" /><span className="min-w-0"><span className="block truncate"><span className="font-medium">{a.name}</span><span className="ml-2 text-sm text-ink-3">{[ageOf(a.released, d.asOf), a.ratings ? `${fmtCount(a.ratings)}个评分` : "还没有评分"].filter(Boolean).join("，")}</span></span><span className="block truncate text-sm text-ink-3">{a.about}</span></span></a></li>)}
          </ul>
        </section>
      )}


      {d.opps.length > 0 && (
        <section className="mt-14">
          <h2 className="text-xl font-semibold">以前写过的机会卡片</h2>
          <ul className="mt-3 space-y-2">{d.opps.map((o) => <li key={o.id}><a href={`/opps?ids=${o.id}`} onClick={onLinkClick} className="underline decoration-line underline-offset-4 hover:decoration-ink">{o.title}</a><span className="ml-2 text-sm text-ink-3">{o.date}</span></li>)}</ul>
        </section>
      )}
      {d.next && <a href={`/m/${d.next.id}`} onClick={onLinkClick} className="mt-14 block rounded-xl bg-surface-2 p-4 hover:bg-line/70"><span className="text-sm text-ink-3">下一个赛道</span><span className="block text-lg font-semibold">{d.next.name}</span></a>}
    </main>
  );
}

/** 窄屏每处先放一条评论，其余点开看：三条全摊开，手机上要翻十几屏 */
function Quotes({ d, qs }: { d: MarketResp; qs: { id: string; zh?: string | null }[] }) {
  const [open, setOpen] = useState(false), xs = qs.flatMap(({ id, zh }) => { const q = d.quotes.find((x) => x.id === id); return q ? [{ q, zh }] : []; });
  return (
    <>
      {xs.map(({ q, zh }, i) => <div key={q.id} className={i && !open ? "hidden sm:block" : ""}><Quote q={q} zh={zh} /></div>)}
      {xs.length > 1 && !open && <button onClick={() => setOpen(true)} className="mt-2 text-sm text-ink-2 underline decoration-line underline-offset-4 sm:hidden">再看{xs.length - 1}条评论</button>}
    </>
  );
}
type Line35 = { data: number[]; seen?: boolean[] };
/** 一个新人每天折成的月收入，和那天看不看得见；三国合看就相加 */
function lineOf(d: MarketResp, id: number, scope: Cc | "all"): Line35 | undefined {
  const pick = <T,>(m: Partial<Record<Cc, T>> | undefined) => (Object.entries(m ?? {}) as [Cc, T][]).filter(([cc]) => scope === "all" || cc === scope).map(([, v]) => v);
  const xs = pick(d.data.lines[id]), on = pick(d.data.on[id]);
  return xs.length ? { data: xs[0]!.map((_, i) => xs.reduce((n, x) => n + x[i]!, 0)), seen: xs[0]!.map((_, i) => on.some((o) => o[i] === "1")) } : undefined;
}
const ROWS = 10;
/** 谁做的：个人账号写明 */
const makerText = (a: Pick<MarketPlayer, "developer" | "person">) => (a.developer ? `${a.developer}${a.person ? "（个人）" : ""}` : "");

/** was：已经掉出榜的，写在哪国上过榜，右边写最高一天折成一个月赚多少 */
function PlayerRows({ apps, sub, asOf, was = false, max = ROWS }: { apps: P[]; sub: (a: P) => string; asOf: string; was?: boolean; max?: number }) {
  const [all, setAll] = useState(false), shown = all || apps.length <= max + 2 ? apps : apps.slice(0, max);
  return (
    <>
    <ul className="mt-3 divide-y divide-line">
      {shown.map((a) => (
        <li key={a.id}>
          <a href={`/app/${a.id}?country=${a.cc}`} onClick={onLinkClick} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 py-2.5 hover:bg-surface-2 sm:grid-cols-[auto_minmax(0,1fr)_18rem_7rem]">
            <AppIcon url={a.icon} size={44} alt="" />
            <span className="min-w-0">
              <span className="block lg:truncate"><span className="font-medium">{a.name}</span><span className="ml-2 text-sm text-ink-3"><Phrases text={[ageOf(a.released, asOf), was && Object.keys(a.by).map((c) => CC_ZH[c as Cc]).join("、"), ["stars", "odd"].includes(whyNot(a.spot, asOf) ?? "") && whyText(whyNot(a.spot, asOf), a.spot), chartNote(a.spot, asOf), a.indie && makerText(a)].filter(Boolean).join("，")} /></span></span>
              <span className="line-clamp-2 text-sm text-ink-2 sm:line-clamp-1">{sub(a)}</span>
            </span>
            <span className="hidden truncate text-sm text-ink-3 sm:block">{a.price}</span>
            {was
              ? <span className="tabular text-right text-sm text-ink-3">{!!a.spot.peak && <>最高<span className="block text-base">{fmtUsd(a.spot.peak)}</span></>}</span>
              : <span className="tabular text-right"><span className={`block font-medium ${thin(a.spot.days) ? "text-ink-3" : ""}`}>{fmtUsd(a.spot.usd)}</span><span className="block text-sm"><Trend now={a.spot.usd} prev={a.spot.prev} week={a.spot.week} days={a.spot.days} /></span></span>}
          </a>
        </li>
      ))}
    </ul>
    {shown.length < apps.length && <button onClick={() => setAll(true)} className="mt-3 text-sm text-ink-2 underline decoration-line underline-offset-4 hover:text-ink">再看{apps.length - shown.length}个</button>}
    </>
  );
}

/** 在下载榜上、收入还看不见的新人：没进畅销榜不等于没人在做 */
function Down({ xs, paid, asOf }: { xs: MarketResp["data"]["trying"]; paid: Map<number, Partial<Record<Cc, Spot>>>; asOf: string }) {
  const [all, setAll] = useState(false), N = 8;
  // 同一个 App 在几国都在榜，合成一行
  const rows = [...Map.groupBy(xs, (t) => t.id).values()];
  return (
    <section id="down" className={SEC}>
      <h2 className="text-xl font-semibold">在下载榜上、现在看不到收入的新人</h2>
      <ul className="mt-3 grid gap-x-8 md:grid-cols-2">
        {rows.slice(0, all ? undefined : N).map((ts) => { const t = ts[0]!; return (
          <li key={t.id} className="border-b border-line">
            <a href={`/app/${t.id}?country=${t.cc}`} onClick={onLinkClick} className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 py-2.5 hover:bg-surface-2">
              <AppIcon url={t.icon} size={40} alt="" />
              <span className="min-w-0">
                <span className="block truncate"><span className="font-medium">{t.name}</span><span className="ml-2 text-sm text-ink-3">{[ageOf(t.released, asOf), t.ratings ? `${fmtCount(t.ratings)}个评分` : "还没有评分"].join("，")}</span></span>
                <span className="block truncate text-sm"><span className="text-ink-2">{ts.map((x) => `${CC_ZH[x.cc]}${CHART[x.chart]}最好第${x.best}`).concat((Object.entries(paid.get(t.id) ?? {}) as [Cc, Spot][]).filter(([, s]) => s.usd >= SOME).map(([c, s]) => `${CC_ZH[c]}每月${fmtUsd(s.usd)}`)).join("，")}</span>{t.about && <span className="text-ink-3">，{t.about}</span>}</span>
              </span>
            </a>
          </li>
        ); })}
      </ul>
      {!all && rows.length > N && <button onClick={() => setAll(true)} className="mt-3 text-sm text-ink-2 underline decoration-line underline-offset-4 hover:text-ink">再看{rows.length - N}个</button>}
    </section>
  );
}

/** 三国并排：钱多少、新人拿多少、第二名新人多少、上架的人里几个赚到 */
function Countries({ d }: { d: MarketResp }) {
  // 没有收入、但查过上架了多少同类的国家也列出来：没人赚到钱也是一个答案
  const cols = CCS.filter((c) => d.data.by[c] || oddsOf(d.tried[c], 0) || d.data.trying.some((t) => t.cc === c)).map((cc) => ({ cc, s: d.data.by[cc] ?? NONE }));
  const usd = (n: number | null | undefined) => (n ? fmtUsd(n) : "–");
  type Line = [string, (c: (typeof cols)[number]) => ReactNode];
  const rows: Line[] = [
    ["新人一共", (c) => usd(c.s.newUsd)],
    ...(cols.some((c) => c.s.baitUsd) ? [["差评骂扣费的新App", (c) => usd(c.s.baitUsd)] as Line] : []),
    ...(cols.some((c) => c.s.second) ? [["第二名新人", (c) => (c.s.second && c.s.second.usd >= SOME ? <>{usd(c.s.second.usd)}<span className="block truncate text-xs text-ink-3 sm:text-sm">{c.s.second.name}{!c.s.second.solid && `，${whyText(c.s.second.why, c.s.second) || "第一名没站稳"}`}</span></> : "–")] as Line] : []),
    ...(cols.some((c) => c.s.p10) ? [["赛道第10名", (c) => (c.s.p10 && c.s.p10 < c.s.floor ? "不到门槛" : usd(c.s.p10))] as Line] : []),
    ["站稳的新人", (c) => (c.s.usd ? <>{c.s.steady}家{c.s.solo > 0 && <span className="block text-xs text-ink-3 sm:text-sm">{c.s.solo}家是个人</span>}</> : "–")],
    ["上榜门槛", (c) => usd(d.data.floors[c.cc])],
    ...(cols.some((c) => oddsOf(d.tried[c.cc], c.s.newEarn)) ? [["近一年上架的同类", (c) => { const t = oddsOf(d.tried[c.cc], c.s.newEarn); return t ? `${t.capped ? "至少" : "约"}${t.n}个` : "–"; }] as Line] : []),
  ];
  if (!cols.some((c) => c.s.usd)) return null;
  // 收入更高、但没站稳所以没算第二名的，说出是谁、为什么
  const skip = [...Map.groupBy(cols.flatMap((c) => (c.s.second?.skipped ?? []).map((x) => ({ ...x, cc: c.cc }))), (x) => x.id).values()].map((xs) => { const x = xs.reduce((a, b) => (b.days > a.days ? b : a)); return `${x.name}（${xs.map((y) => CC_ZH[y.cc]).join("、")}，${whyText(x.why, x)}）`; });
  return (
    <>
    <table className={`tabular mt-10 w-full table-fixed text-right text-[13px] sm:text-[15px] ${["", "max-w-xl", "max-w-3xl", ""][cols.length]}`}>
      <colgroup><col className="w-[27%] sm:w-52" />{cols.map((c) => <col key={c.cc} />)}</colgroup>
      <thead>
        <tr><td />{cols.map((c) => <th key={c.cc} scope="col" className="pb-1 pl-3 font-semibold sm:pl-8">{CC_ZH[c.cc]}</th>)}</tr>
      </thead>
      <tbody>
        <tr>
          <th scope="row" className="pt-1 text-left align-top font-normal text-ink-2 sm:pt-3"><span className="whitespace-nowrap">整个赛道</span><span className="whitespace-nowrap">一个月</span></th>
          {cols.map((c) => (
            <td key={c.cc} className="pb-3 pl-2 sm:pl-8">
              {c.s.usd ? <>
                <span className="block text-base font-semibold tracking-tight whitespace-nowrap sm:text-[26px]">{atLeast(c.s) && <span className="block text-xs font-normal text-ink-3 sm:inline sm:text-sm">看得见的只有</span>}{fmtUsd(c.s.usd)}</span>
                {!atLeast(c.s) && <><span className="block text-xs whitespace-nowrap sm:text-sm"><Trend now={c.s.usd} prev={c.s.prev} /></span><ShareBar side={c.s} className="mt-1.5" /></>}
              </> : <span className="block pt-1 text-ink-3 sm:pt-2">没有App在榜</span>}
            </td>
          ))}
        </tr>
        {rows.map(([name, val]) => (
          <tr key={name} className="border-t border-line"><th scope="row" className="py-1.5 text-left align-top font-normal text-ink-2">{name}</th>{cols.map((c) => <td key={c.cc} className="py-1.5 pl-2 whitespace-nowrap sm:pl-8">{val(c)}</td>)}</tr>
        ))}
      </tbody>
    </table>
    <p className="mt-3 text-sm text-pretty text-ink-3">{skip.length > 0 && `第二名没算${skip.join("、")}。`}收入按畅销榜名次估，没进畅销榜的按付费榜名次估下载费，都是苹果抽成前，买量花了多少、在网页上收了多少都看不到。美国典型误差1.6倍，日本、中国可能到3倍。</p>
    </>
  );
}

function Fresh({ a, angle, asOf, line, where }: { a: P; angle: string | undefined; asOf: string; line?: Line35; /** 在哪几国做成的 */ where?: string }) {
  const why = whyNot(a.spot, asOf), note = [why === "odd" && whyText(why, a.spot), chartNote(a.spot, asOf)].filter(Boolean).join("，");
  return (
    <li className="min-w-0">
      <a href={`/app/${a.id}?country=${a.cc}`} onClick={onLinkClick} className="flex items-start gap-3">
        <AppIcon url={a.icon} size={52} alt="" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[17px] font-semibold hover:underline">{a.name}</span>
          <span className="block truncate text-sm text-ink-3">{makerText(a)}</span>
          <span className="block text-sm text-ink-3"><Phrases text={[ageOf(a.released, asOf), where, starText(a.stars, a.starsN), a.price].filter(Boolean).join("，")} /></span>
          {note && <span className="block text-sm text-ink-3">{note}</span>}
        </span>
        <span className="tabular shrink-0 text-right"><span className={`block text-[17px] font-semibold ${thin(a.spot.days) ? "text-ink-3" : ""}`}>{fmtUsd(a.spot.usd)}</span><span className="block text-sm"><Trend now={a.spot.usd} prev={a.spot.prev} week={a.spot.week} days={a.spot.days} /></span>{line && <span className="mt-1 flex justify-end"><Spark data={line.data} seen={line.seen} /></span>}</span>
      </a>
      <p className="mt-2">{angle ?? a.about ?? a.subtitle}</p>
      <div className="mt-3"><Shots urls={a.shots} name={a.name} h={210} small /></div>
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
    <section id="price" className={SEC}>
      <h2 className="text-xl font-semibold">大家收多少钱</h2>
      {d.brief?.pricing && <p className="mt-2 max-w-3xl">{d.brief.pricing}</p>}
      {chart ? <div className="mt-4"><PriceStrip players={known} /></div> : (
        <ul className="tabular mt-3 space-y-1.5">{known.map((p) => <li key={p.id} className="flex items-center gap-2.5"><AppIcon url={p.icon} size={24} /><span className="font-medium">{p.name}</span><span className="text-ink-2">{PERIODS.flatMap((k) => { const v = periodText(p.iap, k, CURRENCY[p.iapCc!]); return v ? [`${PERIOD_ZH[k]}${v}`] : []; }).join("，")}</span></li>)}</ul>
      )}
    </section>
  );
}

/** 商店搜索第一屏：你上架以后要和谁挤在一起 */
const showSearch = (d: MarketResp, cc: Cc, scope: Cc | "all") => (scope === "all" || cc === scope) && !!d.supply[cc]?.pages[0] && !d.brief?.search_off?.includes(cc);
function SearchFirst({ d, scope }: { d: MarketResp; scope: Cc | "all" }) {
  const cols = CCS.flatMap((cc) => (showSearch(d, cc, scope) ? [{ cc, page: d.supply[cc]!.pages[0]! }] : []));
  if (!cols.length) return null;
  const yearAgo = new Date(Date.parse(d.asOf) - 365 * 86_400_000).toISOString().slice(0, 10);
  // 缩短以后和正文里、同一张表里另一个 App 重名的，写全名
  const named = new Map(d.data.apps.map((a) => [a.name.toLowerCase(), a.id])), nameOf = (a: { id: number; name: string }, page: { top: { id: number; name: string }[] }) => { const s = shortName(a.name), id = named.get(s.toLowerCase()); return (id !== undefined && id !== a.id) || page.top.some((x) => x.id !== a.id && shortName(x.name) === s) ? a.name : s; };
  return (
    <section id="search" className={SEC}>
      <h2 className="text-xl font-semibold">在商店里搜，前10名是谁</h2>
      <div className={`mt-4 grid gap-x-8 gap-y-8 ${cols.length > 2 ? "md:grid-cols-3" : cols.length === 2 ? "md:grid-cols-2" : ""}`}>
        {cols.map(({ cc, page }) => {
          const n = page.top.filter((a) => a.released && a.released >= yearAgo).length;
          return (
            <div key={cc}>
              <h3 className="font-medium">{CC_ZH[cc]}搜「{page.term}」</h3>
              <p className="text-sm text-ink-2">{n ? `${n}个是近一年上架的` : "没有一个是近一年上架的"}</p>
              <ol className={`tabular mt-2 text-sm *:mb-1 ${cols.length === 1 ? "gap-x-8 md:columns-2" : ""}`}>
                {page.top.map((a, i) => (
                  <li key={a.id} className="grid grid-cols-[1.5rem_minmax(0,1fr)_auto] gap-x-1">
                    <span className="text-ink-3">{i + 1}</span>
                    <span className={`truncate ${a.released && a.released >= yearAgo ? "font-semibold text-new" : ""}`}>{nameOf(a, page)}</span>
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
