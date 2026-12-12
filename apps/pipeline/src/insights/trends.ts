/**
 * 机会的每日序列（不调 AI）：每个机会在每个国家每天有几个成员在榜、最好名次、评分数合计和近 7 天新增。
 * 成员以现在的事件为准，往回套到过去的日子上（看得到它们触发前的走势）；成员会变，所以每次把近 60 天整段重算。
 * 名次只看各品类榜（不含总榜）。另外算一张品类规模参照表（category_scale）。
 */
import { GENRES } from "@app-radar/shared";
import { loadPriority } from "@app-radar/shared/priority";
import { sql } from "@app-radar/shared/orm";
import { log, recordStep, type RunCtx } from "./runner.ts";

const DAYS = 60;

export async function runTrends(ctx: RunCtx) {
  const started = new Date();
  const n = await ctx.db.transaction(async (tx) => {
    await tx.execute(sql`delete from opportunity_daily`);
    const rows = await tx.execute(sql`
      with mem as (select distinct opportunity_id opp, country, app_id from opportunity_events where opportunity_id is not null),
      -- 只算抓全了的日子：和抓取同时跑时，当天的榜只写了一部分，成员会被误判成「今天不在榜」（12-12 就这样把钩针卡算成了不在榜）
      days as (select country, d from (select country, snapshot_date d, count(*) c, max(count(*)) over (partition by country) mx
                                       from chart_snapshots where snapshot_date > current_date - ${DAYS}::int group by 1, 2) z where c >= mx * 0.95),
      ranks as (
        select m.opp, m.country, cs.snapshot_date d, m.app_id, cs.genre_id, cs.chart_type, u.rk::int rk
        from chart_snapshots cs cross join lateral unnest(cs.app_ids) with ordinality u(app_id, rk)
        join mem m on m.app_id = u.app_id and m.country = cs.country
        where cs.snapshot_date > current_date - ${DAYS}::int and cs.genre_id <> 0),
      rk as (
        select opp, country, d, count(distinct app_id)::int on_chart, min(rk) best_rank,
               (array_agg(genre_id || ':' || chart_type order by rk))[1] best_chart,
               min(rk) filter (where chart_type = 'paid') paid_best, min(rk) filter (where chart_type = 'grossing') grossing_best,
               (array_agg(genre_id order by rk) filter (where chart_type = 'paid'))[1] paid_genre,
               (array_agg(genre_id order by rk) filter (where chart_type = 'grossing'))[1] grossing_genre,
               -- 给出名次的成员：有畅销榜名次的取畅销榜最好的，否则付费榜最好的，否则任一榜最好的
               coalesce((array_agg(app_id order by rk) filter (where chart_type = 'grossing'))[1],
                        (array_agg(app_id order by rk) filter (where chart_type = 'paid'))[1], (array_agg(app_id order by rk))[1]) lead_app
        from ranks group by 1, 2, 3),
      ar as (
        select m.opp, m.country, dy.d, m.app_id, r.rating_count rc,
               case when p.rating_count is not null and r.rating_count is not null then r.rating_count - p.rating_count end r7
        from mem m join days dy on dy.country = m.country
        left join lateral (select rating_count from app_rating_daily x where x.app_id = m.app_id and x.country = m.country
                             and x.snapshot_date <= dy.d and x.rating_count is not null order by x.snapshot_date desc limit 1) r on true
        left join lateral (select rating_count from app_rating_daily x where x.app_id = m.app_id and x.country = m.country
                             and x.snapshot_date between dy.d - 10 and dy.d - 7 and x.rating_count is not null order by x.snapshot_date desc limit 1) p on true),
      rt as (
        select opp, country, d, count(*)::int apps, sum(rc)::int ratings, sum(r7)::int ratings_7d, max(r7)::int ratings_7d_max
        from ar group by 1, 2, 3)
      insert into opportunity_daily (opportunity_id, country, snapshot_date, apps, on_chart, best_rank, best_chart, paid_best, grossing_best, paid_genre, grossing_genre, ratings, ratings_7d, ratings_7d_max, lead_app, lead_ratings, lead_ratings_7d)
      select rt.opp, rt.country, rt.d, rt.apps, coalesce(rk.on_chart, 0), rk.best_rank, rk.best_chart, rk.paid_best, rk.grossing_best, rk.paid_genre, rk.grossing_genre, rt.ratings, rt.ratings_7d, rt.ratings_7d_max,
             rk.lead_app, la.rc, la.r7
      from rt left join rk using (opp, country, d)
      left join ar la on la.opp = rt.opp and la.country = rt.country and la.d = rt.d and la.app_id = rk.lead_app
      returning 1`);
    return (rows as unknown as unknown[]).length;
  });
  log("trends", `机会每日序列重算完：${n} 行`);
  const scale = await runCategoryScale(ctx);
  // 先后分每天存一份，以后拿来检验：高分的机会后来是不是真的比低分的好
  const ids = (await ctx.db.execute<{ id: number }>(sql`select id::float8 id from opportunities where card->>'verdict' in ('follow', 'watch')`)).map((r) => r.id);
  const prio = await loadPriority(ctx.db, ids, (g) => GENRES[g]?.zh ?? String(g));
  const snap = Object.fromEntries([...prio].filter(([, p]) => p.score !== null).map(([id, p]) => [id, { score: p.score, parts: p.parts, main: p.main }]));
  await ctx.db.execute(sql`insert into insight_cache (key, value, computed_at)
    values ('priority:' || (now() at time zone 'Asia/Shanghai')::date::text, ${JSON.stringify(snap)}::jsonb, now())
    on conflict (key) do update set value = excluded.value, computed_at = excluded.computed_at`);
  await recordStep(ctx, "trends", started, { rows: n, scale, priority: Object.keys(snap).length }, "ok");
  return n;
}

/**
 * 品类规模参照（不调 AI）：最新一天，每国每品类，畅销榜和付费榜各名次段 App 的近 7 天新增评分中位数。
 * 我们没有下载量和收入，不估绝对值；拿机会成员的评分增速和这些中位数比，能看出它在这个品类里算大还是小、各国市场差多少。
 */
export async function runCategoryScale(ctx: RunCtx): Promise<number> {
  return ctx.db.transaction(async (tx) => {
    await tx.execute(sql`delete from category_scale`);
    const rows = await tx.execute(sql`
      with d as (select country, max(d) d from (select country, snapshot_date d, count(*) c, max(count(*)) over (partition by country) mx
                                                from chart_snapshots where snapshot_date > current_date - 30 group by 1, 2) z where c >= mx * 0.95 group by 1),
      r as (
        select cs.country, d.d, cs.genre_id, cs.chart_type, u.rk::int rk, u.app_id
        from chart_snapshots cs join d on d.country = cs.country and d.d = cs.snapshot_date
        cross join lateral unnest(cs.app_ids) with ordinality u(app_id, rk)
        where cs.genre_id <> 0 and cs.chart_type in ('grossing', 'paid')),
      v as (
        select r.*, now_.rating_count - prev.rating_count v7 from r
        join lateral (select rating_count from app_rating_daily x where x.app_id = r.app_id and x.country = r.country
                        and x.snapshot_date <= r.d and x.rating_count is not null order by x.snapshot_date desc limit 1) now_ on true
        join lateral (select rating_count from app_rating_daily x where x.app_id = r.app_id and x.country = r.country
                        and x.snapshot_date between r.d - 10 and r.d - 7 and x.rating_count is not null order by x.snapshot_date desc limit 1) prev on true),
      curve as (
        select g.country, g.genre_id, array_agg(v.v7 order by s.rk)::int[] c
        from (select distinct country, genre_id from v where chart_type = 'grossing') g cross join generate_series(1, 100) s(rk)
        left join v on v.country = g.country and v.genre_id = g.genre_id and v.chart_type = 'grossing' and v.rk = s.rk
        group by 1, 2),
      -- 品类体量：近 7 天每天本品类畅销榜里有几个 App 也在总畅销榜前 100，取平均
      ov as (
        select c.country, c.genre_id, round(avg(c.n))::int n from (
          select cs.country, cs.genre_id, cs.snapshot_date,
            (select count(*) from unnest(cs.app_ids) a(app_id) where a.app_id = any(o.app_ids))::int n
          from chart_snapshots cs join d on d.country = cs.country
          join chart_snapshots o on o.country = cs.country and o.snapshot_date = cs.snapshot_date and o.genre_id = 0 and o.chart_type = 'grossing'
          where cs.genre_id <> 0 and cs.chart_type = 'grossing' and cs.snapshot_date > d.d - 7) c
        group by 1, 2)
      insert into category_scale (country, genre_id, snapshot_date, grossing_10, grossing_50, grossing_100, paid_10, paid_50, grossing_curve, overall_top100)
      select country, genre_id, max(d),
        percentile_disc(0.5) within group (order by v7) filter (where chart_type = 'grossing' and rk <= 10),
        percentile_disc(0.5) within group (order by v7) filter (where chart_type = 'grossing' and rk between 11 and 50),
        percentile_disc(0.5) within group (order by v7) filter (where chart_type = 'grossing' and rk between 51 and 100),
        percentile_disc(0.5) within group (order by v7) filter (where chart_type = 'paid' and rk <= 10),
        percentile_disc(0.5) within group (order by v7) filter (where chart_type = 'paid' and rk between 11 and 50),
        (select c from curve where curve.country = v.country and curve.genre_id = v.genre_id),
        (select n from ov where ov.country = v.country and ov.genre_id = v.genre_id)
      from v group by country, genre_id
      returning 1`);
    const k = (rows as unknown as unknown[]).length;
    log("trends", `品类规模参照：${k} 个国家 × 品类`);
    return k;
  });
}
