import { GENRES } from "@app-radar/shared";
import { sql } from "@app-radar/shared/orm";
import { stripBoilerplate } from "@app-radar/shared/digest";
import { loadPriority, marketCoverSql, oppSingleSql, passesTop } from "@app-radar/shared/priority";
import { z } from "zod";
import { api } from "../_lib/api.ts";
import type { OppCard, OppDaily, OppIncumbent, OppMarket, OppMember, OppQuote, OppRow, OppShowcase, OppsResp, StoreInfo } from "../_lib/types.ts";

const Q = z.object({
  // follow 值得看 / watch 观察 / skip 噪声：卡片的结论；pending：还没写卡片；liked：你标了有用的；nogo：你不做的领域
  // all：值得看和观察合在一起按先后分排（卡片分档没跑赢对照组之前不按它分栏）
  view: z.enum(["all", "single", "follow", "watch", "skip", "pending", "liked", "nogo"]).default("all"),
  // 只看这几个机会（本周页、机制页链过来）
  ids: z.string().regex(/^\d+(,\d+){0,99}$/).optional().transform((s) => s?.split(",").map(Number)),
});
const TREND_DAYS = 30;

/** postgres 数组字面量；元素都是数字或数字形式的评论 id */
const ids = (xs: (number | string)[]) => `{${xs.join(",")}}`;
/** 个例：和 priority.ts 的 single 同一条规则 */
const SINGLE = oppSingleSql;

/** 卡片正文里的「今天」指写卡那天：不是今天写的卡，换成「12-10」这样的日期，免得和每天更新的标签混在一起 */
function datedCard(c: OppCard, cardAt: string | null): OppCard {
  const day = cardAt?.slice(5, 10);
  if (!day || cardAt!.slice(0, 10) === new Date().toISOString().slice(0, 10)) return c;
  const fix = (s: string) => s.replace(/今天/g, `${day} 那天`);
  return { ...c, title: fix(c.title), verdict_reason: fix(c.verdict_reason), money: fix(c.money), why_now: c.why_now.map(fix), complaints: fix(c.complaints),
    incumbent_note: fix(c.incumbent_note), risks: fix(c.risks), next: fix(c.next) };
}

/** 机会（docs/opportunity-method.md）：事件按「同一群用户、同一种产品形态」归成机会，跨国家，一个机会一张卡片 */
export const onRequestGet = api(Q, async (q, db): Promise<OppsResp> => {
  const [counts] = await db.execute<OppsResp["counts"]>(sql`
    select count(*) filter (where card->>'verdict' in ('follow', 'watch') and fit->>'noGo' is null and not ${SINGLE})::int "all",
           count(*) filter (where card->>'verdict' in ('follow', 'watch') and fit->>'noGo' is null and ${SINGLE})::int single,
           count(*) filter (where card->>'verdict' = 'follow' and fit->>'noGo' is null)::int follow,
           count(*) filter (where card->>'verdict' = 'watch' and fit->>'noGo' is null)::int watch,
           count(*) filter (where card->>'verdict' = 'skip')::int skip, count(*) filter (where card is null)::int pending,
           (select count(*) from opportunity_feedback where verdict = 'up')::int liked,
           count(*) filter (where card->>'verdict' in ('follow', 'watch') and fit->>'noGo' is not null)::int nogo
    from opportunities o where exists (select 1 from opportunity_events e where e.opportunity_id = o.id)`);
  const viewCond = q.ids ? sql`o.id = any(${ids(q.ids)}::bigint[])`
    : q.view === "pending" ? sql`o.card is null`
    : q.view === "liked" ? sql`f.verdict = 'up'`
    : q.view === "nogo" ? sql`o.card->>'verdict' in ('follow', 'watch') and o.fit->>'noGo' is not null`
    : q.view === "skip" ? sql`o.card->>'verdict' = 'skip'`
    : q.view === "all" ? sql`o.card->>'verdict' in ('follow', 'watch') and o.fit->>'noGo' is null and not ${SINGLE}`
    : q.view === "single" ? sql`o.card->>'verdict' in ('follow', 'watch') and o.fit->>'noGo' is null and ${SINGLE}`
    : sql`o.card->>'verdict' = ${q.view} and o.fit->>'noGo' is null`;
  const opps = await db.execute<{ id: number; name: string; lastDetected: string; card: OppCard | null; cardAt: string | null; feedback: OppRow["feedback"]; fit: OppRow["fit"] }>(sql`
    select o.id::float8 id, o.name, m.last::text "lastDetected", o.card, to_char(o.card_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') "cardAt", o.fit,
           case when f.opportunity_id is null then null else json_build_object('verdict', f.verdict, 'note', f.note,
             'updatedAt', to_char(f.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')) end feedback
    from opportunities o
    join lateral (select max(detected_on) last, count(distinct app_id) n from opportunity_events where opportunity_id = o.id) m on m.last is not null
    left join opportunity_feedback f on f.opportunity_id = o.id
    where ${viewCond}
    order by m.last desc, m.n desc, o.id limit 200`);
  const empty = { all: 0, single: 0, follow: 0, watch: 0, skip: 0, pending: 0, liked: 0, nogo: 0 };
  if (opps.length === 0) return { counts: counts ?? empty, rows: [] };
  const oppIds = opps.map((o) => o.id);

  const members = await db.execute<OppMember & { oppId: number }>(sql`
    select e.opportunity_id::float8 "oppId", e.id::float8 id, e.kind, e.app_id::float8 "appId", e.country, a.name, a.icon_url "iconUrl",
           a.price::float8 price, a.currency, e.detected_on::text "detectedOn", e.latest_metrics latest, e.checks
    from opportunity_events e join apps a on a.app_id = e.app_id and a.country = e.country
    where e.opportunity_id = any(${ids(oppIds)}::bigint[])
    order by e.detected_on desc, (e.latest_metrics->>'rank')::int`);

  // 展示的 App 的截图：优先美国区那一行（截图各国一般相同）
  const showIds = [...new Set(opps.flatMap((o) => o.card?.showcase ?? []))];
  const shots = showIds.length === 0 ? [] : await db.execute<{ appId: number; url: string | null }>(sql`
    select distinct on (app_id) app_id::float8 "appId", screenshot_urls[1] url from apps
    where app_id = any(${ids(showIds)}::bigint[]) and screenshot_urls is not null order by app_id, (country = 'us') desc`);
  const shotOf = new Map(shots.map((s) => [s.appId, s.url]));

  // 商店页的副标题和内购（store 阶段抓的），展示的 App 和老大各国都取
  const storeIds = [...new Set([...showIds, ...opps.map((o) => o.card?.incumbent).filter((x): x is number => typeof x === "number")])];
  const stores = storeIds.length === 0 ? [] : await db.execute<StoreInfo & { appId: number; country: string }>(sql`
    select app_id::float8 "appId", country, subtitle, iap from apps
    where app_id = any(${ids(storeIds)}::bigint[]) and store_checked_on is not null`);
  const storeOf = (appId: number, country: string) => {
    const x = stores.find((s) => s.appId === appId && s.country === country) ?? stores.find((s) => s.appId === appId && s.subtitle);
    return x ? { subtitle: x.subtitle, iap: x.iap ?? [], country: x.country } : null;
  };

  // 每日序列（近 30 天）和市场分母（每国最新一次）
  const daily = await db.execute<OppDaily & { oppId: number }>(sql`
    select opportunity_id::float8 "oppId", country, snapshot_date::text date, apps, on_chart "onChart", best_rank "bestRank", paid_best "paidBest",
           grossing_best "grossingBest", ratings, ratings_7d "ratings7d"
    from opportunity_daily where opportunity_id = any(${ids(oppIds)}::bigint[]) and snapshot_date > current_date - ${TREND_DAYS}::int
    order by snapshot_date`);
  const markets = await db.execute<OppMarket & { oppId: number }>(sql`
    select distinct on (opportunity_id, country) opportunity_id::float8 "oppId", country, checked_on::text "checkedOn", terms, total,
           new_12m "new12m", new_12m_100 "new12m100", new_12m_1000 "new12m1000", paid, top, winners, relevance, ${marketCoverSql("m")}
    from opportunity_markets m where opportunity_id = any(${ids(oppIds)}::bigint[]) order by opportunity_id, country, checked_on desc`);

  // 老大：优先用机会成员所在国家的数据
  const incIds = [...new Set(opps.map((o) => o.card?.incumbent).filter((x): x is number => typeof x === "number"))];
  const incRows = incIds.length === 0 ? [] : await db.execute<OppIncumbent>(sql`
    select app_id::float8 "appId", country, name, icon_url "iconUrl", price::float8 price, currency, rating_count "ratingCount",
           extract(year from release_date)::int "releasedYear"
    from apps where app_id = any(${ids(incIds)}::bigint[])`);

  const quoteIds = [...new Set(opps.flatMap((o) => o.card?.quote_ids ?? []))];
  const quotes = quoteIds.length === 0 ? [] : await db.execute<OppQuote>(sql`
    select distinct on (r.review_id) r.review_id id, r.app_id::float8 "appId", a.name app, r.rating::int stars, r.reviewed_at::date::text date,
           left(coalesce(r.title || '：', '') || r.content, 400) text, left(coalesce(r.title_zh || '：', '') || r.content_zh, 400) "textZh"
    from reviews r left join apps a on a.app_id = r.app_id and a.country = r.country
    where r.review_id = any(${ids(quoteIds)}::text[])`);
  const quoteOf = new Map(quotes.map((x) => [x.id, x]));

  // 代表 App 今天在各国的最好品类名次（和依据里「今天」同一天；事件里记的是触发前的名次，会和正文对不上）
  const today = showIds.length === 0 ? [] : await db.execute<{ appId: number; country: string; chart: string; rank: number }>(sql`
    with d as (select country, max(snapshot_date) d from chart_snapshots group by country)
    select distinct on (u.app_id, cs.country) u.app_id::float8 "appId", cs.country, cs.genre_id || ':' || cs.chart_type chart, u.rk::int rank
    from chart_snapshots cs join d on d.country = cs.country and cs.snapshot_date = d.d
    cross join lateral unnest(cs.app_ids) with ordinality u(app_id, rk)
    where cs.genre_id <> 0 and u.app_id = any(${ids(showIds)}::bigint[])
    order by u.app_id, cs.country, u.rk`);
  const todayOf = (appId: number, country: string) => today.find((x) => x.appId === appId && x.country === country) ?? null;

  // 先后：程序算的分和依据（不做的领域、噪声不排）
  const prio = await loadPriority(db, oppIds, (id) => GENRES[id]?.zh ?? String(id));

  const rows: OppRow[] = opps.map((o) => {
    const ms = members.filter((m) => m.oppId === o.id).map(({ oppId: _, ...m }) => m);
    const countries = [...new Set(ms.map((m) => m.country))];
    const showcase: OppShowcase[] = (o.card?.showcase ?? []).flatMap((appId) => {
      const mine = ms.filter((m) => m.appId === appId);
      const first = mine[0];
      if (!first) return [];
      return [{
        appId, country: first.country, name: first.name, iconUrl: first.iconUrl, price: first.price, currency: first.currency,
        places: mine.map((m) => { const t = todayOf(appId, m.country); return { country: m.country, chart: t?.chart ?? null, rank: t?.rank ?? null }; }),
        screenshot: shotOf.get(appId) ?? null,
        store: storeOf(appId, first.country),
      }];
    });
    const incAll = incRows.filter((r) => r.appId === o.card?.incumbent);
    // 成员所在国家里评分最多的那一行（正文写老大时说的也是它最大的那个国家）
    const big = (xs: OppIncumbent[]) => [...xs].sort((a, b) => (b.ratingCount ?? -1) - (a.ratingCount ?? -1))[0];
    const inc = big(incAll.filter((r) => countries.includes(r.country))) ?? big(incAll) ?? null;
    const incumbent = inc ? { ...inc, store: storeOf(inc.appId, inc.country) } : null;
    return {
      id: o.id, name: o.name, lastDetected: o.lastDetected, card: o.card && datedCard({ ...o.card, verdict_reason: stripBoilerplate(o.card.verdict_reason) }, o.cardAt), cardAt: o.cardAt, feedback: o.feedback, fit: o.fit,
      priority: prio.get(o.id) ?? null,
      showcase, incumbent, members: ms,
      daily: daily.filter((d) => d.oppId === o.id).map(({ oppId: _, ...d }) => d),
      markets: markets.filter((m) => m.oppId === o.id).map(({ oppId: _, ...m }) => m),
      quotes: (o.card?.quote_ids ?? []).map((id) => quoteOf.get(id)).filter((x): x is OppQuote => !!x),
    };
  });
  // 值得看、观察按先后排；其他视图保持最近冒头的在前
  // 过了先看门槛的排前面（拥挤、量不可知、小团队难做的再高分也在后面），同一组里按先后分排
  if (q.view === "all" || q.view === "single" || q.view === "follow" || q.view === "watch" || q.ids)
    rows.sort((a, b) => Number(passesTop(b.priority ?? undefined)) - Number(passesTop(a.priority ?? undefined)) || (b.priority?.score ?? -1) - (a.priority?.score ?? -1));
  return { counts: counts ?? empty, rows };
}, { cache: false }); // 带你的标注，标完要立刻看到
