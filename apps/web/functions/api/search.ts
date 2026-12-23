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
  return { markets: [...markets], apps: [...apps] };
});
