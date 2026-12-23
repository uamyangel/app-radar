import { baits, type Cc } from "@app-radar/shared/markets";
import { sql } from "@app-radar/shared/orm";
import { z } from "zod";
import { api } from "../_lib/api.ts";
import type { Newcomer, NewcomersResp } from "../_lib/types.ts";

const MIN_USD = 1000, KEEP = 400;

/** 新人：一年内上架、开发者没有别的老产品在赚大钱、已经在畅销榜上有收入。三国合成一行 */
export const onRequestGet = api(z.object({}), async (_q, db): Promise<NewcomersResp> => {
  type R = { id: number; cc: Cc; usd: number; usd30: number; prev: number | null; rank: number | null; days: number; first_on: string; released: string | null; series: number[]; as_of: string;
    name: string; icon: string | null; developer: string | null; subtitle: string | null; shots: string[] | null; iap: Newcomer["iap"]; price: number | null; currency: string | null; mid: number | null; mname: string | null; mkind: string | null };
  const rows = await db.execute<R>(sql`
    with s as (select app_id, sum(usd_30) t, min(first_on) f from app_money where newcomer and app_id in (select x.app_id from app_markets x join markets k on k.id = x.market_id where k.kind <> 'company') group by 1 having sum(usd_30) >= ${MIN_USD}),
    pick as (select app_id from s order by f > (select max(as_of) - 14 from app_money) desc, t desc limit ${KEEP})
    select m.app_id::float8 id, m.country cc, m.usd, m.usd_30 usd30, m.usd_prev prev, m.rank, m.days, m.first_on::text first_on, m.released::text released, m.series, m.as_of::text as_of,
           a.name, a.icon_url icon, a.developer, a.subtitle, a.screenshot_urls[1:4] shots, a.iap, a.price::float8 price, a.currency, k.id::float8 mid, k.name mname, k.kind mkind
    from app_money m join pick p using (app_id) join apps a on a.app_id = m.app_id and a.country = m.country
    left join app_markets x on x.app_id = m.app_id left join markets k on k.id = x.market_id`);
  const said = new Map((await db.execute<{ id: number; n: number; charged: number }>(sql`
    select (a->>'id')::float8 id, (a->'reviews'->>'n')::int n, (a->'reviews'->>'charged')::int charged
    from market_stats s cross join lateral jsonb_array_elements(s.data->'apps') a where a->'indie' = 'true'::jsonb and (a->'reviews'->>'charged')::int > 0`)).map((r) => [r.id, r]));
  const by = new Map<number, R[]>();
  for (const r of rows) by.set(r.id, [...(by.get(r.id) ?? []), r]);
  const fill = (xs: number[]) => { let l = xs.find((x) => x >= 0) ?? 0; return xs.map((x) => (x < 0 ? l : (l = x))); };
  const out = [...by.values()].map((xs): Newcomer => {
    const b = xs.reduce((p, x) => (x.usd30 > p.usd30 ? x : p));
    const f = xs.map((x) => fill(x.series));
    return {
      id: b.id, cc: b.cc, name: b.name, icon: b.icon, developer: b.developer, subtitle: b.subtitle ?? xs.find((x) => x.subtitle)?.subtitle ?? null, released: b.released,
      firstOn: xs.map((x) => x.first_on).sort()[0]!, usd: Object.fromEntries(xs.map((x) => [x.cc, x.usd30])), usdSum: xs.reduce((n, x) => n + x.usd30, 0),
      now: xs.reduce((n, x) => n + x.usd, 0), prev: xs.some((x) => x.prev !== null) ? xs.reduce((n, x) => n + (x.prev ?? 0), 0) : null,
      days: Math.max(...xs.map((x) => x.days)),
      spark: f[0]!.map((_, i) => f.reduce((n, s) => n + s[i]!, 0)), rank: Object.fromEntries(xs.filter((x) => x.rank).map((x) => [x.cc, x.rank!])),
      bait: baits(said.get(b.id)) ? { n: said.get(b.id)!.n, charged: said.get(b.id)!.charged } : null,
      market: b.mid ? { id: b.mid, name: b.mname!, kind: b.mkind! } : null, shots: b.shots ?? [], iap: b.iap?.length ? b.iap : xs.find((x) => x.iap?.length)?.iap ?? null, price: b.price, currency: b.currency,
    };
  }).sort((a, b) => b.usdSum - a.usdSum);
  const [since] = await db.execute<{ d: string }>(sql`select min(snapshot_date)::text d from chart_snapshots`);
  return { asOf: rows[0]?.as_of ?? null, since: since?.d ?? null, rows: out };
});
