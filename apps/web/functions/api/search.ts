import { sql } from "@app-radar/shared/orm";
import { z } from "zod";
import { api } from "../_lib/api.ts";
import type { SearchResp } from "../_lib/types.ts";

const Q = z.object({ q: z.string().trim().min(1).max(60) });

/** 搜赛道（名称、界定）和 App（名称、开发者；三国一起，只有进过榜单的），在赚钱的排前面 */
export const onRequestGet = api(Q, async (q, db): Promise<SearchResp> => {
  const esc = q.q.replace(/[\\%_]/g, (c) => "\\" + c), like = `%${esc}%`;
  const apps = await db.execute<SearchResp["apps"][number]>(sql`
    with hit as (
      select distinct on (a.app_id) a.app_id, a.country, coalesce(x.brand, a.name) "name", a.developer, x.about, a.icon_url, a.rating_count, (coalesce(x.brand, a.name) ilike ${esc + "%"}) head
      from apps a left join app_money m on m.app_id = a.app_id and m.country = a.country left join app_markets x on x.app_id = a.app_id
      where a.name ilike ${like} or a.developer ilike ${like} or x.brand ilike ${like}
      order by a.app_id, m.usd desc nulls last, a.rating_count desc nulls last)
    select h.app_id::float8 id, h.country cc, h.name, h.developer, h.about, h.icon_url icon, m.usd
    from hit h left join (select app_id, sum(usd)::float8 usd from app_money group by 1) m using (app_id)
    order by h.head desc, m.usd desc nulls last, h.rating_count desc nulls last limit 14`);
  const markets = await db.execute<SearchResp["markets"][number]>(sql`
    select m.id::float8 id, m.name, (s.data->'total'->>'usd')::float8 usd from markets m join market_stats s on s.market_id = m.id
    where m.merged_into is null and m.kind not in ('company', 'other') and (m.name ilike ${like} or m.description ilike ${like})
    order by (m.name ilike ${like}) desc, 3 desc limit 5`);
  // 名字里没有这个词的赛道，看搜到的 App 多数在哪：搜「减肥」要能找到卡路里
  if (markets.length < 5 && apps.length) {
    const more = await db.execute<SearchResp["markets"][number] & { n: number }>(sql`
      select m.id::float8 id, m.name, (s.data->'total'->>'usd')::float8 usd, count(*)::int n from app_markets x join markets m on m.id = x.market_id join market_stats s on s.market_id = m.id
      where x.app_id in (select app_id from apps where name ilike ${like} or subtitle ilike ${like}) and m.merged_into is null and m.kind not in ('company', 'other')
      group by 1, 2, 3 having count(*) >= 2 order by n desc, 3 desc limit 5`);
    const has = new Set(markets.map((m) => m.id));
    markets.push(...more.filter((m) => !has.has(m.id)).slice(0, 5 - markets.length).map(({ id, name, usd }) => ({ id, name, usd })));
  }
  return { markets: [...markets], apps: [...apps] };
});
