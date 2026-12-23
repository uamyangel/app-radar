import type { StorePrice } from "@app-radar/shared/price";
import type { Brief, Cc, MarketApp, MarketData, Spot, Supply } from "@app-radar/shared/markets";
import { sql } from "@app-radar/shared/orm";
import { z } from "zod";
import { api, notFound } from "../../_lib/api.ts";
import { triedOf } from "../../_lib/tried.ts";
import type { MarketPlayer, MarketQuote, MarketResp } from "../../_lib/types.ts";

const Q = z.object({ id: z.coerce.number().int().positive(), rivals: z.string().regex(/^[\d,]*$/).default("") });
/** 商店页资料带给前端的：赚得最多的 12 个，新人（和首页的个数对得上），最近掉出畅销榜的 12 个新人 */
const LEADERS = 12, FRESH = 80, GONE = 12;

/** 掉出去的新人按最高一天赚多少排 */
const peak = (a: MarketApp) => Math.max(...Object.values(a.by).map((x) => x.peak ?? 0));

export const onRequestGet = api(Q, async (q, db): Promise<MarketResp> => {
  const [m] = await db.execute<{ id: number; name: string; kind: string; desc: string | null; as_of: string; data: MarketData; brief: Brief | null; brief_at: string | null; mark: "follow" | "drop" | null; note: string | null; rival: boolean }>(sql`
    select m.id::float8 id, m.name, m.kind, m.description "desc", s.as_of::text as_of, s.data, b.brief, b.created_at::date::text brief_at, k.mark, k.note,
           (select count(*) from app_markets x where x.market_id = m.id and x.app_id = any(${`{${q.rivals}}`}::bigint[])) >= 3 rival
    from markets m join market_stats s on s.market_id = m.id left join market_briefs b on b.market_id = m.id left join market_marks k on k.market_id = m.id
    where m.id = coalesce((select merged_into from markets where id = ${q.id}), ${q.id})`);
  if (!m) throw notFound("没有这个赛道的收入数据");
  const { apps } = m.data;
  const ids = [...new Set([...apps.slice(0, LEADERS), ...apps.filter((a) => a.indie && a.usdSum > 0).slice(0, FRESH),
    ...apps.filter((a) => a.indie && !a.usdSum).sort((a, b) => peak(b) - peak(a)).slice(0, GONE)].map((a) => a.id))];
  const info = await db.execute<{ id: number; cc: Cc; subtitle: string | null; iap: StorePrice["iap"]; price: number | null; currency: string | null; shots: string[] | null; url: string | null; rating: number | null }>(sql`
    select app_id::float8 id, country cc, subtitle, iap, price::float8 price, currency, screenshot_urls[1:6] shots, store_url url, rating_avg::float8 rating
    from apps where app_id = any(${`{${ids.join(",")}}`}::bigint[])`);
  const players = ids.map((id): MarketPlayer => {
    const a = apps.find((x) => x.id === id)!;
    const ccs = (Object.entries(a.by) as [Cc, Spot][]).sort((x, y) => y[1].usd - x[1].usd || y[1].last.localeCompare(x[1].last)).map(([cc]) => cc);
    const mine = info.filter((i) => i.id === id);
    const best = ccs.map((cc) => mine.find((i) => i.cc === cc)).find(Boolean) ?? mine[0];
    return { ...a, cc: best?.cc ?? "us", subtitle: best?.subtitle ?? mine.find((i) => i.subtitle)?.subtitle ?? null, stores: Object.fromEntries(mine.map((i) => [i.cc, { iap: i.iap, price: i.price, currency: i.currency }])), shots: best?.shots ?? [], url: best?.url ?? null, ratingAvg: best?.rating ?? null };
  });
  const supply = await db.execute<{ cc: Cc; on: string; data: Supply }>(sql`select country cc, checked_on::text "on", data from market_supply where market_id = ${m.id}`);
  const qids = [...(m.brief?.gap ?? []), ...(m.brief?.source ? [m.brief.source] : [])].flatMap((g) => (g.quotes ?? []).map((x) => x.id));
  const quotes = qids.length ? await db.execute<MarketQuote>(sql`
    select r.review_id id, r.app_id::float8 "appId", coalesce(x.brand, a.name) app, r.rating::int stars, r.reviewed_at::date::text date, trim(concat_ws(' ', r.title, r.content)) "text", r.country
    from reviews r left join apps a on a.app_id = r.app_id and a.country = r.country left join app_markets x on x.app_id = r.app_id where r.review_id in (${sql.join(qids.map((x) => sql`${x}`), sql`, `)})`) : [];
  // 成员 App 至少一半在这个赛道的旧卡片，只沾到一两个 App 的不算
  const opps = await db.execute<{ id: number; title: string; date: string }>(sql`
    select o.id::float8 id, max(o.card->>'title') title, max(o.created_at)::date::text date from opportunities o join (select distinct opportunity_id, app_id from opportunity_events) e on e.opportunity_id = o.id join app_markets x on x.app_id = e.app_id
    where o.card->>'verdict' in ('follow', 'watch') and o.card->>'title' is not null group by o.id having count(*) filter (where x.market_id = ${m.id}) * 2 >= count(*) order by 1 desc limit 6`);
  const [next] = await db.execute<{ id: number; name: string }>(sql`
    select k.id::float8 id, k.name from market_stats s join markets k on k.id = s.market_id
    where k.kind = 'consumer' and k.merged_into is null and ((s.data->'total'->>'steady')::int, coalesce((s.data->'total'->'second'->>'usd')::float8, 0)) < (${m.data.total.steady}::int, ${m.data.total.second?.usd ?? 0}::float8)
      and not exists (select 1 from market_marks d where d.market_id = k.id and d.mark = 'drop')
    order by (s.data->'total'->>'steady')::int desc, coalesce((s.data->'total'->'second'->>'usd')::float8, 0) desc limit 1`);
  const known = new Set([...apps.map((a) => a.id), ...m.data.trying.map((t) => t.id)]);
  const unseen = m.rival ? (await db.execute<MarketResp["unseen"][number]>(sql`
    select distinct on (x.app_id) x.app_id::float8 id, a.country cc, coalesce(x.brand, a.name) "name", a.icon_url icon, x.about, a.release_date::date::text released, coalesce(a.rating_count, 0)::int ratings
    from app_markets x join apps a on a.app_id = x.app_id where x.market_id = ${m.id} and x.app_id = any(${`{${q.rivals}}`}::bigint[]) order by x.app_id, a.rating_count desc nulls last`)).filter((r) => !known.has(r.id)) : [];
  return {
    unseen, id: m.id, name: m.name, kind: m.kind, desc: m.desc, asOf: m.as_of, data: m.data, players,
    tried: triedOf(supply.map((s) => ({ cc: s.cc, ids: s.data.newIds, capped: s.data.capped }))),
    supply: Object.fromEntries(supply.map((s) => [s.cc, { ...s.data, newIds: [], checkedOn: s.on }])),
    brief: m.brief, briefAt: m.brief_at, quotes: [...quotes], mark: m.mark ? { mark: m.mark, note: m.note } : null, rival: m.rival, opps: [...opps], next: next ?? null,
  };
}, { cache: false });
