import { sql } from "@app-radar/shared/orm";
import { z } from "zod";
import { api } from "../_lib/api.ts";
import type { SearchResp } from "../_lib/types.ts";

const Q = z.object({ q: z.string().trim().min(1).max(60) });

/** 搜赛道（名称、中英日别名、界定）和 App（名称、开发者；三国一起，只有进过榜单的），赚得多的排前面 */
export const onRequestGet = api(Q, async (q, db): Promise<SearchResp> => {
  const esc = q.q.replace(/[\\%_]/g, (c) => "\\" + c), like = `%${esc}%`;
  // 英文从词头开始配：搜「cat」不出 education
  const word = /^[\x20-\x7e]+$/.test(q.q) ? `\\m${q.q.replace(/[^\w\s]/g, (c) => `\\${c}`)}` : null;
  const has = (col: ReturnType<typeof sql>) => (word ? sql`${col} ~* ${word}` : sql`${col} ilike ${like}`);
  const apps = await db.execute<SearchResp["apps"][number]>(sql`
    with hit as (
      select distinct on (a.app_id) a.app_id, a.country, coalesce(x.brand, a.name) "name", a.developer, x.about, a.icon_url, a.rating_count, (lower(coalesce(x.brand, a.name)) = lower(${q.q})) exact
      from apps a left join app_money m on m.app_id = a.app_id and m.country = a.country left join app_markets x on x.app_id = a.app_id
      where ${has(sql`a.name`)} or ${has(sql`a.developer`)} or ${has(sql`x.brand`)}
      order by a.app_id, m.usd desc nulls last, a.rating_count desc nulls last)
    select h.app_id::float8 id, h.country cc, h.name, h.developer, h.about, h.icon_url icon, m.usd
    from hit h left join (select app_id, sum(usd)::float8 usd from app_money group by 1) m using (app_id)
    order by h.exact desc, m.usd desc nulls last, h.rating_count desc nulls last limit 14`);
  // 名字或别名里有这个词的就够了；都没有才看界定，免得搜「记账」带出一串顺嘴提到记账的
  const markets = await db.execute<SearchResp["markets"][number]>(sql`
    with m as (select *, coalesce(name ilike ${like} or ${has(sql`aliases`)}, false) named from markets where merged_into is null and kind not in ('company', 'other'))
    select m.id::float8 id, m.name, (s.data->'total'->>'usd')::float8 usd from m join market_stats s on s.market_id = m.id
    where m.named or (m.description ilike ${like} and not exists (select 1 from m x where x.named))
    order by (m.name ilike ${like}) desc, (${has(sql`m.aliases`)}) desc nulls last, ${word ? sql`(m.aliases ~* ${`${word}\\M`}) desc nulls last,` : sql``} 3 desc limit 6`);
  // 名字和别名里都没有这个词，才看搜到的 App 多数在哪
  if (!markets.length && apps.length) {
    const more = await db.execute<SearchResp["markets"][number] & { n: number }>(sql`
      select m.id::float8 id, m.name, (s.data->'total'->>'usd')::float8 usd, count(*)::int n from app_markets x join markets m on m.id = x.market_id join market_stats s on s.market_id = m.id
      where x.app_id in (select app_id from apps where ${has(sql`name`)} or ${has(sql`subtitle`)}) and m.merged_into is null and m.kind not in ('company', 'other')
      group by 1, 2, 3 having count(*) >= 2 order by n desc, 3 desc limit 3`);
    markets.push(...more.map(({ id, name, usd }) => ({ id, name, usd })));
  }
  return { markets: [...markets], apps: [...apps] };
});
