import { baits, type Cc } from "@app-radar/shared/markets";
import { sql } from "@app-radar/shared/orm";
import { z } from "zod";
import { api } from "../_lib/api.ts";
import type { Newcomer, NewcomersResp } from "../_lib/types.ts";

const MIN_USD = 1000, KEEP = 400;

/** 新人：一年内上架、开发者没有别的老产品在赚大钱、现在在畅销榜上有收入。一个 App 一行，各国的数分开给 */
export const onRequestGet = api(z.object({}), async (_q, db): Promise<NewcomersResp> => {
  type R = { id: number; cc: Cc; usd: number; prev: number | null; rank: number | null; days: number; first: string; last: string; released: string | null; series: number[]; seen: boolean[]; as_of: string;
    name: string; about: string | null; icon: string | null; developer: string | null; shots: string[] | null; iap: Newcomer["iap"]; price: number | null; currency: string | null; mid: number | null; mname: string | null; mkind: string | null };
  const rows = await db.execute<R>(sql`
    with s as (select app_id, sum(usd) t, min(first_on) f from app_money where newcomer and app_id in (select x.app_id from app_markets x join markets k on k.id = x.market_id where k.kind <> 'company') group by 1 having sum(usd) >= ${MIN_USD}),
    pick as (select app_id from s order by f > (select max(as_of) - 14 from app_money) desc, t desc limit ${KEEP})
    select m.app_id::float8 id, m.country cc, m.usd, m.usd_prev prev, m.rank, m.days, m.first_on::text "first", m.last_on::text "last", m.released::text released, m.series, m.seen, m.as_of::text as_of,
           coalesce(x.brand, a.name) "name", x.about, a.icon_url icon, a.developer, a.screenshot_urls[1:4] shots, a.iap, a.price::float8 price, a.currency, k.id::float8 mid, k.name mname, k.kind mkind
    from app_money m join pick p using (app_id) join apps a on a.app_id = m.app_id and a.country = m.country
    left join app_markets x on x.app_id = m.app_id left join markets k on k.id = x.market_id`);
  const said = new Map((await db.execute<{ id: number; n: number; charged: number }>(sql`
    select (a->>'id')::float8 id, (a->'reviews'->>'n')::int n, (a->'reviews'->>'charged')::int charged
    from market_stats s cross join lateral jsonb_array_elements(s.data->'apps') a where a->'indie' = 'true'::jsonb and (a->'reviews'->>'charged')::int > 0`)).map((r) => [r.id, r]));
  const fill = (xs: number[]) => { let l = xs.find((x) => x >= 0) ?? 0; return xs.map((x) => (x < 0 ? l : (l = x))); };
  const out = [...Map.groupBy(rows, (r) => r.id).values()].map((xs): Newcomer => {
    const b = xs.reduce((p, x) => (x.usd > p.usd ? x : p)), store = b.iap?.length ? b : xs.find((x) => x.iap?.length), s = said.get(b.id);
    return {
      id: b.id, cc: b.cc, name: b.name, about: b.about, icon: b.icon, developer: b.developer, released: b.released, usdSum: xs.reduce((n, x) => n + x.usd, 0),
      by: Object.fromEntries(xs.map((x) => [x.cc, { usd: x.usd, prev: x.prev, days: x.days, last: x.last, rank: x.rank, first: x.first, series: fill(x.series), seen: x.seen }])),
      bait: s && baits(s) ? { n: s.n, charged: s.charged } : null,
      market: b.mid ? { id: b.mid, name: b.mname!, kind: b.mkind! } : null, shots: b.shots ?? [], iap: store?.iap ?? null, iapCc: store?.cc ?? null, price: b.price, currency: b.currency,
    };
  }).sort((a, b) => b.usdSum - a.usdSum);
  const [since] = await db.execute<{ d: string }>(sql`select min(snapshot_date)::text d from chart_snapshots`);
  return { asOf: rows[0]?.as_of ?? null, since: since?.d ?? null, rows: out };
});
