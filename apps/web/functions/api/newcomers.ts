import { baits, EARN, near, seenDays, type Cc } from "@app-radar/shared/markets";
import { priceIn, type IapItem } from "@app-radar/shared/price";
import { sql } from "@app-radar/shared/orm";
import { z } from "zod";
import { api } from "../_lib/api.ts";
import type { Newcomer, NewcomersResp } from "../_lib/types.ts";

/** 新人：一年内上架、开发者没有别的老产品在赚大钱、现在每月赚到 EARN 以上。一个 App 一行，各国的数分开给；全部给，和首页的个数对得上 */
export const onRequestGet = api(z.object({}), async (_q, db): Promise<NewcomersResp> => {
  type R = { id: number; cc: Cc; usd: number; prev: number | null; rank: number | null; paid: number | null; days: number; first: string; last: string; released: string | null; series: number[]; seen: boolean[]; as_of: string;
    name: string; about: string | null; icon: string | null; developer: string | null; person: boolean | null; alive: boolean | null; shots: string[] | null; iap: IapItem[] | null; ratings: number; stars: number | null; price: number | null; currency: string | null; mid: number | null; mname: string | null; mkind: string | null };
  const rows = await db.execute<R>(sql`
    with pick as (
      select m.app_id from app_money m join app_markets x using (app_id) join markets k on k.id = x.market_id
      where m.newcomer and k.kind not in ('company', 'other') group by 1 having sum(m.usd) >= ${EARN})
    select m.app_id::float8 id, m.country cc, m.usd, m.usd_prev prev, m.rank, m.paid_rank paid, m.days, m.first_on::text "first", m.last_on::text "last", m.released::text released, m.series, m.seen, m.as_of::text as_of,
           coalesce(x.brand, a.name) "name", x.about, a.icon_url icon, a.developer, d.person, p.alive, a.screenshot_urls[1:4] shots, a.iap, coalesce(a.rating_count, 0)::int ratings, a.rating_avg::float8 stars, a.price::float8 price, a.currency, k.id::float8 mid, k.name mname, k.kind mkind
    from app_money m join pick using (app_id) join apps a on a.app_id = m.app_id and a.country = m.country
    left join app_markets x on x.app_id = m.app_id left join markets k on k.id = x.market_id
    left join developers d on d.developer_id = a.developer_id left join store_presence p on p.app_id = m.app_id and p.country = m.country`);
  const said = new Map((await db.execute<{ id: number; n: number; charged: number }>(sql`
    select (a->>'id')::float8 id, (a->'reviews'->>'n')::int n, (a->'reviews'->>'charged')::int charged
    from market_stats s cross join lateral jsonb_array_elements(s.data->'apps') a where a->'indie' = 'true'::jsonb and (a->'reviews'->>'charged')::int > 0`)).map((r) => [r.id, r]));
  const fill = (xs: number[]) => { let l = xs.find((x) => x >= 0) ?? 0; return xs.map((x) => (x < 0 ? l : (l = x))); };
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const out = [...Map.groupBy(rows, (r) => r.id).values()].map((xs): Newcomer => {
    const b = xs.reduce((p, x) => (x.usd > p.usd ? x : p)), order = [...xs].sort((p, q) => q.usd - p.usd).map((x) => x.cc), stores = Object.fromEntries(xs.map((x) => [x.cc, { iap: x.iap, price: x.price, currency: x.currency }])), s = said.get(b.id);
    return {
      id: b.id, cc: b.cc, name: b.name, about: b.about, icon: b.icon, developer: b.developer, person: !!b.person, released: b.released, usdSum: xs.reduce((n, x) => n + x.usd, 0),
      by: Object.fromEntries(xs.map((x) => [x.cc, { usd: x.usd, prev: x.prev, week: Math.round(avg(x.series.slice(-14, -7).filter((v) => v >= 0))), days: x.days, last: x.last, rank: x.rank, stars: x.stars, ratings: x.ratings, ...(x.alive !== null && !near(x.last, x.as_of) ? { gone: !x.alive } : {}), ...(x.paid ? { paid: x.paid } : {}), first: x.first, series: fill(x.series), seen: seenDays(x.seen, x.series) }])),
      bait: s && baits(s) ? { n: s.n, charged: s.charged } : null, ratings: xs.reduce((n, x) => n + x.ratings, 0), stars: b.stars, starsN: b.ratings,
      market: b.mid ? { id: b.mid, name: b.mname!, kind: b.mkind! } : null, shots: b.shots ?? [], price: Object.fromEntries((["all", ...order] as const).map((c) => [c, priceIn(stores, c, order).text])),
    };
  }).sort((a, b) => b.usdSum - a.usdSum);
  const [since] = await db.execute<{ d: string }>(sql`select min(snapshot_date)::text d from chart_snapshots`);
  return { asOf: rows[0]?.as_of ?? null, since: since?.d ?? null, rows: out };
});
