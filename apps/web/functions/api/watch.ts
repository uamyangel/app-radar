import { sql } from "@app-radar/shared/orm";
import { z } from "zod";
import { api, Country } from "../_lib/api.ts";
import type { WatchApp, WatchFeedItem, WatchResp } from "../_lib/types.ts";

const iso = (col: ReturnType<typeof sql>) => sql`to_char(${col} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;
const FEED_DAYS = 30;

const Q = z.object({
  country: Country,
  // 追踪名单在 config.yaml，构建时注入前端，由前端传进来
  ids: z.string().regex(/^\d+(,\d+){0,199}$/).transform((s) => s.split(",").map(Number)),
});

/**
 * 追踪名单：每个 App 的评分增量、今天的最好名次和 7 天前的对比，
 * 加上近 30 天的动态（新版本和评论），按时间倒序混在一起。
 */
export const onRequestGet = api(Q, async (q, db): Promise<WatchResp> => {
  const ids = sql`${`{${q.ids.join(",")}}`}::bigint[]`;
  const apps = await db.execute<WatchApp>(sql`
    with d as (select max(snapshot_date) d from chart_snapshots where country = ${q.country})
    select a.app_id::float8 "appId", coalesce(am.brand, a.name) "name", am.about, a.developer, a.icon_url "iconUrl", a.price::float8 price, a.currency,
      a.rating_avg::float8 "ratingAvg", a.rating_count "ratingCount", ${iso(sql`a.release_date`)} "releaseDate",
      a.version, ${iso(sql`a.version_date`)} "versionDate",
      -- 评分增量：和 7 天前比（缺数据最多往前找到 14 天前；追踪不满 7 天的用最早一天），附上实际相隔天数
      a.rating_count - coalesce(b7.rating_count, b0.rating_count) "ratingsAdded",
      (d.d - coalesce(b7.snapshot_date, b0.snapshot_date))::int "addedDays",
      r.rank "bestRank", r.genre_id "bestGenreId", r.chart_type "bestChart",
      r7.rank "rank7d", r7.snapshot_date is not null "had7d",
      (select count(*)::int from reviews v where v.app_id = a.app_id and v.country = a.country and v.reviewed_at > now() - interval '7 days') "reviews7d",
      mo.usd, mo.usd_prev prev, (select avg(x) filter (where x >= 0) from unnest(mo.series[22:28]) x)::float8 week, mo.days, mo.last_on::text last, mo.paid_rank paid
    from apps a cross join d
    left join app_markets am on am.app_id = a.app_id
    left join app_money mo on mo.app_id = a.app_id and mo.country = a.country
    left join lateral (
      select rating_count, snapshot_date from app_rating_daily x
      where x.app_id = a.app_id and x.country = a.country and x.rating_count is not null and x.snapshot_date between d.d - 14 and d.d - 7
      order by snapshot_date desc limit 1
    ) b7 on true
    left join lateral (
      select rating_count, snapshot_date from app_rating_daily x
      where x.app_id = a.app_id and x.country = a.country and x.rating_count is not null and x.snapshot_date > d.d - 7 and x.snapshot_date < d.d
      order by snapshot_date limit 1
    ) b0 on true
    left join lateral (
      select array_position(app_ids, a.app_id) rank, genre_id, chart_type from chart_snapshots
      where country = a.country and snapshot_date = d.d and a.app_id = any(app_ids) order by 1 limit 1
    ) r on true
    left join lateral (
      -- 7 天前同一个榜（那天缺数据就用之前最近的一天，最多到 10 天前）；不在那天的榜上 rank 为 null
      select array_position(app_ids, a.app_id) rank, snapshot_date from chart_snapshots
      where country = a.country and genre_id = r.genre_id and chart_type = r.chart_type
        and snapshot_date between d.d - 10 and d.d - 7
      order by snapshot_date desc limit 1
    ) r7 on true
    where a.country = ${q.country} and a.app_id = any(${ids})
    order by mo.usd desc nulls last, "ratingsAdded" desc nulls last, a.rating_count desc nulls last`);
  const feed = await db.execute<WatchFeedItem>(sql`
    select * from (
      select 'version' kind, v.app_id::float8 "appId", ${iso(sql`v.version_date`)} at, v.version, v.release_notes text,
             null::int rating, null title, null lang
      from app_versions v
      where v.country = ${q.country} and v.app_id = any(${ids}) and v.version_date > now() - make_interval(days => ${FEED_DAYS})
      union all
      select 'review', r.app_id::float8, ${iso(sql`r.reviewed_at`)}, r.app_version, r.content, r.rating::int, r.title, r.lang
      from reviews r
      where r.country = ${q.country} and r.app_id = any(${ids}) and r.reviewed_at > now() - make_interval(days => ${FEED_DAYS})
    ) x order by at desc limit 300`);
  const [market] = await db.execute<{ id: number; name: string }>(sql`
    select m.id::float8 id, m.name from app_markets x join markets m on m.id = x.market_id join market_stats s on s.market_id = m.id
    where x.app_id = any(${ids}) group by m.id, m.name having count(*) >= 3 order by count(*) desc limit 1`);
  return { apps, feed, market: market ?? null };
});
