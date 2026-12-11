/**
 * 机会的每日序列（不调 AI）：每个机会在每个国家每天有几个成员在榜、最好名次、评分数合计和近 7 天新增。
 * 成员以现在的事件为准，往回套到过去的日子上（看得到它们触发前的走势）；成员会变，所以每次把近 60 天整段重算。
 * 名次只看各品类榜（不含总榜）。
 */
import { sql } from "@app-radar/shared/orm";
import { log, recordStep, type RunCtx } from "./runner.ts";

const DAYS = 60;

export async function runTrends(ctx: RunCtx) {
  const started = new Date();
  const n = await ctx.db.transaction(async (tx) => {
    await tx.execute(sql`delete from opportunity_daily`);
    const rows = await tx.execute(sql`
      with mem as (select distinct opportunity_id opp, country, app_id from opportunity_events where opportunity_id is not null),
      days as (select distinct country, snapshot_date d from chart_snapshots where snapshot_date > current_date - ${DAYS}::int),
      ranks as (
        select m.opp, m.country, cs.snapshot_date d, m.app_id, cs.genre_id, cs.chart_type, u.rk::int rk
        from chart_snapshots cs cross join lateral unnest(cs.app_ids) with ordinality u(app_id, rk)
        join mem m on m.app_id = u.app_id and m.country = cs.country
        where cs.snapshot_date > current_date - ${DAYS}::int and cs.genre_id <> 0),
      rk as (
        select opp, country, d, count(distinct app_id)::int on_chart, min(rk) best_rank,
               (array_agg(genre_id || ':' || chart_type order by rk))[1] best_chart,
               min(rk) filter (where chart_type = 'paid') paid_best, min(rk) filter (where chart_type = 'grossing') grossing_best
        from ranks group by 1, 2, 3),
      rt as (
        select m.opp, m.country, dy.d, count(*)::int apps, sum(r.rating_count)::int ratings,
               sum(r.rating_count - p.rating_count) filter (where p.rating_count is not null and r.rating_count is not null)::int ratings_7d
        from mem m join days dy on dy.country = m.country
        left join lateral (select rating_count from app_rating_daily x where x.app_id = m.app_id and x.country = m.country
                             and x.snapshot_date <= dy.d and x.rating_count is not null order by x.snapshot_date desc limit 1) r on true
        left join lateral (select rating_count from app_rating_daily x where x.app_id = m.app_id and x.country = m.country
                             and x.snapshot_date between dy.d - 10 and dy.d - 7 and x.rating_count is not null order by x.snapshot_date desc limit 1) p on true
        group by 1, 2, 3)
      insert into opportunity_daily (opportunity_id, country, snapshot_date, apps, on_chart, best_rank, best_chart, paid_best, grossing_best, ratings, ratings_7d)
      select rt.opp, rt.country, rt.d, rt.apps, coalesce(rk.on_chart, 0), rk.best_rank, rk.best_chart, rk.paid_best, rk.grossing_best, rt.ratings, rt.ratings_7d
      from rt left join rk using (opp, country, d)
      returning 1`);
    return (rows as unknown as unknown[]).length;
  });
  log("trends", `机会每日序列重算完：${n} 行`);
  await recordStep(ctx, "trends", started, { rows: n }, "ok");
  return n;
}
