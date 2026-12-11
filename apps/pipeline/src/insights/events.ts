/**
 * 机会事件（docs/opportunity-method.md）。
 *   events      找事件（不调 AI），两类：
 *                 rising   起量且赚钱：上架两年内、在本品类畅销榜上、近 7 天日均评分增速在本国领先
 *                 paid_new 付费新品：上架四个月内、评分还少，但稳定占住本品类付费榜或畅销榜前列
 *   checks      复核（不调 AI）：触发后第 30 / 90 天，起量看增速有没有保持，付费新品看还在不在榜上
 * 事件再归成机会、写卡片，见 opps.ts。
 */
import { GENRES, opportunityEvents } from "@app-radar/shared";
import { computeScorecard } from "@app-radar/shared/digest";
import { computePriorityBacktestAuto } from "@app-radar/shared/priority";
import { sql } from "@app-radar/shared/orm";
import { pgTextArray } from "../stages/scope.ts";
import { log, recordStep, type RunCtx } from "./runner.ts";

export const EVENT_KINDS = ["rising", "paid_new"] as const;
export type EventKind = (typeof EVENT_KINDS)[number];
export const KIND_ZH: Record<EventKind, string> = { rising: "起量且赚钱", paid_new: "付费新品" };

/** 榜单数字都是近 7 天、各品类榜（不含总榜）里的最好名次和在榜天数 */
export type Metrics = {
  age: number; ratings: number; per_day: number; per_day_7d: number | null; rank: number;
  rating_avg: number | null; best_rank: number | null; best_chart: string | null; suspicious: boolean | null; older_apps: string[];
  paid_best?: number | null; paid_days?: number; grossing_best?: number | null; grossing_days?: number;
};

const intArray = (xs: number[]) => `{${xs.join(",")}}`;
const CHART_ZH: Record<string, string> = { free: "免费榜", paid: "付费榜", grossing: "畅销榜" };
/** "6007:free" → "效率免费榜"；0 是总榜 */
export const chartZh = (c: unknown) => {
  if (typeof c !== "string" || !c.includes(":")) return c ?? null;
  const [g, t] = c.split(":");
  return `${Number(g) === 0 ? "总" : GENRES[Number(g)]?.zh ?? g}${CHART_ZH[t!] ?? t}`;
};
/** 给模型看的指标：榜单写中文，付费榜和畅销榜名次带上说明 */
export const metricsZh = (m: Metrics) => {
  const { paid_best, paid_days, grossing_best, grossing_days, ...rest } = m;
  return {
    ...rest, best_chart: chartZh(m.best_chart),
    近7天本品类付费榜: paid_best ? `最好第 ${paid_best}，在榜 ${paid_days} 天` : "不在榜",
    近7天本品类畅销榜: grossing_best ? `最好第 ${grossing_best}，在榜 ${grossing_days} 天` : "不在榜",
  };
};

/** 近 7 天每个 App 在各品类付费榜、畅销榜的名次（按天取最好的），供两类事件共用 */
const chartWindow = (countries: string[], paidTop: number, grossingTop: number) => sql`
  c as (select max(snapshot_date) d from chart_snapshots),
  daily as (
    select cs.country, u.app_id, cs.snapshot_date,
           min(u.rk) filter (where cs.chart_type = 'paid') paid, min(u.rk) filter (where cs.chart_type = 'grossing') gross
    from chart_snapshots cs cross join c cross join lateral unnest(cs.app_ids) with ordinality u(app_id, rk)
    where cs.snapshot_date > c.d - 7 and cs.genre_id <> 0 and cs.country = any(${pgTextArray(countries)}::text[])
    group by 1, 2, 3),
  ch as (select country, app_id, min(paid)::int paid_best, count(paid)::int paid_days, min(gross)::int grossing_best, count(gross)::int grossing_days,
                count(*) filter (where paid <= ${paidTop} or gross <= ${grossingTop})::int top_days -- 付费新品：在付费榜或畅销榜前列的天数
         from daily group by 1, 2)`;

/** 找事件：两类各自筛选、各自排名，新出现的插入，已有的更新 latest_metrics */
export async function runEvents(ctx: RunCtx) {
  const started = new Date();
  const s = { found: 0, new: 0, rising: 0, paid_new: 0 };
  for (const kind of EVENT_KINDS) {
    const rows = await findEvents(ctx, kind);
    s[kind] = rows.length;
    s.found += rows.length;
    for (const r of rows) {
      const m: Metrics = {
        age: r.age, ratings: r.ratings, per_day: r.per_day, per_day_7d: r.per_day_7d, rank: r.rank, rating_avg: r.rating_avg,
        best_rank: r.best_rank, best_chart: r.best_chart, suspicious: r.suspicious, older_apps: r.older_apps,
        paid_best: r.paid_best, paid_days: r.paid_days, grossing_best: r.grossing_best, grossing_days: r.grossing_days,
      };
      const [x] = await ctx.db.insert(opportunityEvents)
        .values({ kind, appId: r.app_id, country: r.country, detectedOn: r.on, firstMetrics: m, latestOn: r.on, latestMetrics: m })
        .onConflictDoUpdate({
          target: [opportunityEvents.kind, opportunityEvents.appId, opportunityEvents.country],
          set: { latestOn: r.on, latestMetrics: m },
        })
        .returning({ fresh: sql<boolean>`xmax = 0` });
      if (x?.fresh) {
        s.new++;
        const why = kind === "rising" ? `近 7 天日均 +${r.per_day_7d}，畅销榜最好第 ${r.grossing_best}` : `付费榜最好第 ${r.paid_best ?? "-"}，畅销榜最好第 ${r.grossing_best ?? "-"}`;
        log("events", `新事件 ${KIND_ZH[kind]} ${r.country} #${r.rank} ${r.name}（上架 ${r.age} 天，${r.ratings} 条评分，${why}）`);
      }
    }
  }
  log("events", `本次名单：起量且赚钱 ${s.rising} 个，付费新品 ${s.paid_new} 个，其中新事件 ${s.new} 个`);
  await recordStep(ctx, "events", started, s, "ok");
  return s;
}

type Found = { country: string; app_id: number; name: string; on: string; paid_best: number | null; paid_days: number; grossing_best: number | null; grossing_days: number } & Omit<Metrics, "paid_best" | "paid_days" | "grossing_best" | "grossing_days">;

async function findEvents(ctx: RunCtx, kind: EventKind) {
  const genres = ctx.genres ?? ctx.cfg.insights.include_genres;
  const r = ctx.cfg.insights.events.rising;
  const p = ctx.cfg.insights.events.paid_new;
  const age = kind === "rising" ? r : p;
  // 起量：评分够多、在畅销榜上，按近 7 天日均评分增速排；付费新品：评分少、稳定占住付费榜或畅销榜前列，按在榜天数和名次排
  const pick = kind === "rising"
    ? sql`rc >= ${r.min_ratings} and coalesce(grossing_days, 0) >= ${r.min_grossing_days} and per_day_7d > 0`
    : sql`coalesce(rc, 0) < ${p.max_ratings} and top_days >= ${p.min_days}`;
  const order = kind === "rising"
    ? sql`per_day_7d desc`
    : sql`coalesce(paid_best, 999), coalesce(grossing_best, 999), age`;
  const limit = kind === "rising" ? r.top_per_country : p.top_per_country;
  return ctx.db.execute<Found>(sql`
    with d as (select max(snapshot_date) d from app_rating_daily),
    last as (select r.app_id, r.country, r.rating_count rc, r.rating_avg from app_rating_daily r, d where r.snapshot_date = d.d),
    -- 基准取 7 天前；那天缺数据（采集漏跑过）就往前找，最多 10 天前，按实际相隔天数折算
    prev as (select distinct on (r.app_id, r.country) r.app_id, r.country, r.rating_count rc, r.snapshot_date pd
             from app_rating_daily r, d where r.snapshot_date between d.d - 10 and d.d - 7 and r.rating_count is not null
             order by r.app_id, r.country, r.snapshot_date desc),
    sig as (select distinct on (app_id, country) app_id, country, best_rank, best_chart, suspicious from app_signals order by app_id, country, snapshot_date desc),
    ${chartWindow(ctx.countries, p.paid_top, p.grossing_top)},
    base as (
      select a.country, a.app_id, a.name, a.developer_id, a.release_date::date rel, d.d,
             (d.d - a.release_date::date) age, l.rc, l.rating_avg,
             coalesce(l.rc, 0)::numeric / greatest(d.d - a.release_date::date, 1) per_day,
             (l.rc - pv.rc)::numeric / (d.d - pv.pd) per_day_7d,
             s.best_rank, s.best_chart, s.suspicious, ch.paid_best, coalesce(ch.paid_days, 0) paid_days, ch.grossing_best, coalesce(ch.grossing_days, 0) grossing_days, coalesce(ch.top_days, 0) top_days
      from apps a cross join d
      left join last l using (app_id, country) left join prev pv using (app_id, country)
      left join developers dv on dv.developer_id = a.developer_id
      left join sig s using (app_id, country)
      left join ch using (app_id, country)
      where a.release_date >= d.d - ${age.max_age_days}::int and a.release_date <= d.d - ${age.min_age_days}::int
        and a.primary_genre_id = any(${intArray(genres)}::int[])
        and a.country = any(${pgTextArray(ctx.countries)}::text[])
        and coalesce(dv.type, 'normal') = 'normal'
    ),
    ranked as (select b.*, row_number() over (partition by country order by ${order}) rk from base b where ${pick})
    select r.country, r.app_id::float8 app_id, r.name, r.d::text "on", r.age, coalesce(r.rc, 0) ratings, r.rating_avg::float8 rating_avg,
           round(r.per_day, 1)::float8 per_day, round(r.per_day_7d, 1)::float8 per_day_7d, r.rk::int rank,
           r.best_rank, r.best_chart, r.suspicious, r.paid_best, r.paid_days, r.grossing_best, r.grossing_days,
           coalesce((select array_agg(distinct o.name) from apps o where o.developer_id = r.developer_id and o.app_id <> r.app_id
                       and o.release_date < r.rel - 30 and o.rating_count >= 1000), '{}') older_apps
    from ranked r where rk <= ${limit} order by country, rk`);
}

/**
 * 复核：触发后第 N 天（check_days），结果写进 checks，状态改为 held / faded。
 *   rising   触发以来的日均评分增速 ≥ 触发时近 7 天日均增速 × held_ratio，算还在涨
 *   paid_new 复核那天还在本品类付费榜前 held_paid_top 或畅销榜前 held_grossing_top，算站住了
 * 同一标准每天还给触发满 7 天的事件算一次「今天的状态」写进 live，本周页拿它按卡片的首次结论（first_verdict）
 * 统计站住率，不用等到第 30 天才知道卡片的判断准不准。
 * 机会相关的 App 掉出榜单后每天仍会查评分（apps 阶段的 trackedIds），所以起量事件一周以上没有评分数据，说明已下架或查不到。
 */
export async function runChecks(ctx: RunCtx) {
  const started = new Date();
  const e = ctx.cfg.insights.events;
  const s = { checked: 0, held: 0, faded: 0, live: 0, live_held: 0 };
  const rows = await ctx.db.execute<CheckRow>(sql`
    with d as (select max(snapshot_date) d from app_rating_daily), c as (select max(snapshot_date) d from chart_snapshots)
    select ev.id::float8 id, ev.kind, ev.first_metrics first, ev.detected_on::text detected_on, ev.status, ev.checks, l.rating_count rc, l.snapshot_date::text "on",
           (select best_rank from app_signals x where x.app_id = ev.app_id and x.country = ev.country order by snapshot_date desc limit 1) best_rank,
           d.d::text today, (d.d - ev.detected_on)::int age, k.paid, k.gross, coalesce(k.charted, false) charted
    from opportunity_events ev cross join d cross join c
    left join lateral (select rating_count, snapshot_date from app_rating_daily r where r.app_id = ev.app_id and r.country = ev.country and r.rating_count is not null
                       order by snapshot_date desc limit 1) l on true
    left join lateral (
      select min(u.rk) filter (where cs.chart_type = 'paid')::int paid, min(u.rk) filter (where cs.chart_type = 'grossing')::int gross, count(*) > 0 charted
      from chart_snapshots cs cross join lateral unnest(cs.app_ids) with ordinality u(app_id, rk)
      where cs.snapshot_date = c.d and cs.country = ev.country and cs.genre_id <> 0 and u.app_id = ev.app_id) k on true
    where ev.detected_on <= d.d - 7 and ev.country = any(${pgTextArray(ctx.countries)}::text[])`);
  for (const ev of rows) {
    const check = evaluate(ev, e);
    const due = e.check_days.filter((n) => ev.age >= n && !(String(n) in (ev.checks ?? {})));
    let patch = sql`live = ${JSON.stringify({ ...check, age: ev.age })}::jsonb`;
    for (const n of due) {
      patch = sql`${patch}, checks = checks || jsonb_build_object(${String(n)}::text, ${JSON.stringify(check)}::jsonb)`;
      s.checked++;
      if (check.held) s.held++; else s.faded++;
    }
    if (due.length) patch = sql`${patch}, status = ${ev.status === "skip" ? "skip" : check.held ? "held" : "faded"}`;
    await ctx.db.execute(sql`update opportunity_events set ${patch} where id = ${ev.id}`);
    s.live++;
    if (check.held) s.live_held++;
  }
  log("checks", `正式复核 ${s.checked} 个：站住 ${s.held}，没站住 ${s.faded}；今天的状态 ${s.live} 个，其中站住 ${s.live_held}`);
  // 复核成绩和对照组（约 15 秒），算好存起来给本周页读
  const sc = await computeScorecard(ctx.db);
  await ctx.db.execute(sql`insert into insight_cache (key, value, computed_at) values ('scorecard', ${JSON.stringify(sc)}::jsonb, now())
    on conflict (key) do update set value = excluded.value, computed_at = excluded.computed_at`);
  // 先后分回测：14 天前（数据不够就 10、7 天）打的分，和今天的结果比；对照是只按当天名次排
  const bt = await computePriorityBacktestAuto(ctx.db, (g) => GENRES[g]?.zh ?? String(g));
  if (bt) await ctx.db.execute(sql`insert into insight_cache (key, value, computed_at) values ('priority_backtest', ${JSON.stringify(bt)}::jsonb, now())
    on conflict (key) do update set value = excluded.value, computed_at = excluded.computed_at`);
  const f = sc.scorecard.find((r) => r.verdict === "follow");
  if (f) log("checks", `复核成绩：值得看 ${f.events} 个事件，还在榜 ${f.held}（对照组折算 ${f.baseHeld}），畅销榜更靠前 ${f.better}（对照组折算 ${f.baseBetter}）`);
  await recordStep(ctx, "checks", started, s, "ok");
  return s;
}

type CheckRow = {
  id: number; kind: EventKind; first: Metrics; detected_on: string; status: string; checks: Record<string, unknown> | null;
  rc: number | null; on: string | null; best_rank: number | null; today: string; age: number; paid: number | null; gross: number | null; charted: boolean;
};
export type EventCheck = {
  on: string; ratings: number | null; per_day_since: number | null; best_rank: number | null;
  paid_rank: number | null; grossing_rank: number | null; dropped: boolean; held: boolean;
};

/** 复核和「今天的状态」共用的判断 */
export function evaluate(ev: Omit<CheckRow, "id" | "status" | "checks" | "age">, e: RunCtx["cfg"]["insights"]["events"]): EventCheck {
  const since = (Date.parse(ev.today) - Date.parse(ev.detected_on)) / 86_400_000;
  const perDay = ev.rc === null ? null : Math.round(((ev.rc - ev.first.ratings) / Math.max(since, 1)) * 10) / 10;
  let dropped: boolean, held: boolean;
  if (ev.kind === "paid_new") {
    dropped = !ev.charted;
    held = (ev.paid ?? 999) <= e.paid_new.held_paid_top || (ev.gross ?? 999) <= e.paid_new.held_grossing_top;
  } else {
    dropped = ev.on === null || Date.parse(ev.today) - Date.parse(ev.on) > 7 * 86_400_000;
    const base = ev.first.per_day_7d ?? ev.first.per_day;
    held = !dropped && perDay !== null && perDay >= base * e.rising.held_ratio;
  }
  return { on: ev.today, ratings: ev.rc, per_day_since: perDay, best_rank: ev.best_rank, paid_rank: ev.paid, grossing_rank: ev.gross, dropped, held };
}
