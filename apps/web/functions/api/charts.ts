import { sql } from "@app-radar/shared/orm";
import { z } from "zod";
import { api, Chart, Country, DateStr, Genre } from "../_lib/api.ts";
import type { ChartRow, ChartsResp } from "../_lib/types.ts";

const Q = z.object({ country: Country, genre: Genre, chart: Chart, date: DateStr.optional() });

/** 榜单 + 排名变化所需的原始数据；标签由前端按 config.yaml 的阈值计算 */
export const onRequestGet = api(Q, async (q, db): Promise<ChartsResp> => {
  const key = sql`country = ${q.country} and genre_id = ${q.genre} and chart_type = ${q.chart}`;
  const [d] = await db.execute<{ d: string | null }>(sql`
    select max(snapshot_date)::text d from chart_snapshots where ${key} ${q.date ? sql`and snapshot_date <= ${q.date}` : sql``}`);
  const date = d?.d ?? null;
  if (!date) return { date: null, historyDays: 0, rows: [] };

  const [h] = await db.execute<{ n: number }>(sql`
    select count(*)::int n from chart_snapshots where ${key} and snapshot_date between ${date}::date - 7 and ${date}::date - 1`);
  const rows = await db.execute<ChartRow>(sql`
    with cur as (select app_ids from chart_snapshots where ${key} and snapshot_date = ${date}),
    ranked as (select u.app_id, u.rank::int from cur, unnest(cur.app_ids) with ordinality u(app_id, rank)),
    prev as (select app_ids from chart_snapshots where ${key} and snapshot_date = ${date}::date - 1),
    wk as (select app_ids from chart_snapshots where ${key} and snapshot_date = ${date}::date - 7),
    hist as (
      select u.app_id, max(u.rank)::int worst
      from chart_snapshots s, unnest(s.app_ids) with ordinality u(app_id, rank)
      where ${key} and s.snapshot_date between ${date}::date - 7 and ${date}::date - 1
      group by 1)
    select r.rank, r.app_id::float8 "appId", coalesce(x.brand, a.name) "name", a.developer, a.icon_url "iconUrl",
           a.price::float8 price, a.currency, a.rating_avg::float8 "ratingAvg", a.rating_count "ratingCount",
           (select array_position(app_ids, r.app_id) from prev) "prevRank",
           (select array_position(app_ids, r.app_id) from wk) "rank7d",
           h.worst "worst7d",
           k.id::float8 "marketId", k.name market, nullif(mo.usd, 0) usd,
           coalesce(x.about, a.subtitle, nullif(left(regexp_replace(split_part(btrim(a.description), chr(10), 1), '[[:space:]]+', ' ', 'g'), 90), '')) snippet,
           -- 名次没动只对还有上升空间的才说明问题：已经在前 10 的，涨评分名次也动不了
           (r.rank > 10 and coalesce(rt.rating_count - ry.rating_count > greatest(500, ry.rating_count * 0.05), false) and coalesce((select array_position(app_ids, r.app_id) from prev) - r.rank, 0) < 10)
             or exists (select 1 from reviews v where v.app_id = r.app_id and v.country = ${q.country} and v.rating = 5 and v.reviewed_at > ${date}::date - 7 and v.reviewed_at < ${date}::date + 1 and char_length(btrim(v.content)) >= 20
                        group by lower(btrim(v.content)) having count(*) >= 3) fishy
    from ranked r
    left join apps a on a.app_id = r.app_id and a.country = ${q.country}
    left join hist h on h.app_id = r.app_id
    left join app_rating_daily rt on rt.app_id = r.app_id and rt.country = ${q.country} and rt.snapshot_date = ${date}
    left join app_rating_daily ry on ry.app_id = r.app_id and ry.country = ${q.country} and ry.snapshot_date = ${date}::date - 1
    left join app_money mo on mo.app_id = r.app_id and mo.country = ${q.country}
    left join app_markets x on x.app_id = r.app_id left join markets k on k.id = x.market_id and k.kind not in ('company', 'other')
    order by r.rank`);
  return { date, historyDays: h?.n ?? 0, rows: [...rows] };
});
