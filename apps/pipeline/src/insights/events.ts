/**
 * 机会事件（docs/opportunity-method.md）。
 *   events      找事件（不调 AI），两类：
 *                 rising   起量且赚钱：上架两年内、在本品类畅销榜上、近 7 天日均评分增速在本国领先
 *                 paid_new 付费新品：上架四个月内、评分还少，但稳定占住本品类付费榜或畅销榜前列
 *   checks      复核（不调 AI）：触发后第 30 / 90 天，起量看增速有没有保持，付费新品看还在不在榜上
 *   eventcards  拆解（调 AI）：按「钱在哪、进得去吗、什么在变、赢家为什么赢、我们的切口」写卡片
 */
import { GENRES, opportunityEvents } from "@app-radar/shared";
import { sql } from "@app-radar/shared/orm";
import { z } from "zod";
import { pgTextArray } from "../stages/scope.ts";
import { ask, log, recordStep, type RunCtx } from "./runner.ts";

export const EVENT_CARD_VERSION = "event-card-v3"; // v3：简报，不写切口和放弃条件；v2：正文不出现评论 id 和字段名

export const EVENT_KINDS = ["rising", "paid_new"] as const;
export type EventKind = (typeof EVENT_KINDS)[number];
const KIND_ZH: Record<EventKind, string> = { rising: "起量且赚钱", paid_new: "付费新品" };

/** 榜单数字都是近 7 天、各品类榜（不含总榜）里的最好名次和在榜天数 */
type Metrics = {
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
const metricsZh = (m: Metrics) => {
  const { paid_best, paid_days, grossing_best, grossing_days, ...rest } = m;
  return {
    ...rest, best_chart: chartZh(m.best_chart),
    近7天本品类付费榜: paid_best ? `最好第 ${paid_best}，在榜 ${paid_days} 天` : "不在榜",
    近7天本品类畅销榜: grossing_best ? `最好第 ${grossing_best}，在榜 ${grossing_days} 天` : "不在榜",
  };
};
const withChartZh = <T extends Record<string, unknown>>(rows: T[]) => rows.map((r) => ({ ...r, best_chart: chartZh(r.best_chart) }));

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
 * 复核：触发后第 N 天。
 *   rising   触发以来的日均评分增速 ≥ 触发时近 7 天日均增速 × held_ratio，算还在涨
 *   paid_new 复核那天还在本品类付费榜前 held_paid_top 或畅销榜前 held_grossing_top，算站住了
 */
export async function runChecks(ctx: RunCtx) {
  const started = new Date();
  const e = ctx.cfg.insights.events;
  const s = { checked: 0, held: 0, faded: 0 };
  for (const days of e.check_days) {
    const due = await ctx.db.execute<{ id: number; kind: EventKind; first: Metrics; detected_on: string; status: string; rc: number | null; on: string | null; best_rank: number | null; today: string; paid: number | null; gross: number | null; charted: boolean }>(sql`
      with d as (select max(snapshot_date) d from app_rating_daily), c as (select max(snapshot_date) d from chart_snapshots)
      select ev.id::float8 id, ev.kind, ev.first_metrics first, ev.detected_on::text detected_on, ev.status, l.rating_count rc, l.snapshot_date::text "on",
             (select best_rank from app_signals x where x.app_id = ev.app_id and x.country = ev.country order by snapshot_date desc limit 1) best_rank,
             d.d::text today, k.paid, k.gross, k.charted
      from opportunity_events ev cross join d cross join c
      left join lateral (select rating_count, snapshot_date from app_rating_daily r where r.app_id = ev.app_id and r.country = ev.country
                         order by snapshot_date desc limit 1) l on true
      left join lateral (
        select min(u.rk) filter (where cs.chart_type = 'paid')::int paid, min(u.rk) filter (where cs.chart_type = 'grossing')::int gross, count(*) > 0 charted
        from chart_snapshots cs cross join lateral unnest(cs.app_ids) with ordinality u(app_id, rk)
        where cs.snapshot_date = c.d and cs.country = ev.country and cs.genre_id <> 0 and u.app_id = ev.app_id) k on true
      where ev.detected_on <= d.d - ${days}::int and not ev.checks ? ${String(days)}
        and ev.country = any(${pgTextArray(ctx.countries)}::text[])`);
    for (const ev of due) {
      const since = (Date.parse(ev.today) - Date.parse(ev.detected_on)) / 86_400_000;
      const perDay = ev.rc === null ? null : Math.round(((ev.rc - ev.first.ratings) / Math.max(since, 1)) * 10) / 10;
      let dropped: boolean, held: boolean;
      if (ev.kind === "paid_new") {
        dropped = !ev.charted;
        held = (ev.paid ?? 999) <= e.paid_new.held_paid_top || (ev.gross ?? 999) <= e.paid_new.held_grossing_top;
      } else {
        // 一周以上没有评分数据，说明已经掉出我们跟踪的榜单
        dropped = ev.on === null || Date.parse(ev.today) - Date.parse(ev.on) > 7 * 86_400_000;
        const base = ev.first.per_day_7d ?? ev.first.per_day;
        held = !dropped && perDay !== null && perDay >= base * e.rising.held_ratio;
      }
      const check = { on: ev.today, ratings: ev.rc, per_day_since: perDay, best_rank: ev.best_rank, paid_rank: ev.paid, grossing_rank: ev.gross, dropped, held };
      const status = ev.status === "skip" ? "skip" : held ? "held" : "faded";
      await ctx.db.execute(sql`
        update opportunity_events set checks = checks || jsonb_build_object(${String(days)}::text, ${JSON.stringify(check)}::jsonb), status = ${status}
        where id = ${ev.id}`);
      s.checked++;
      if (held) s.held++; else s.faded++;
    }
  }
  log("checks", `复核 ${s.checked} 个：站住 ${s.held}，没站住 ${s.faded}`);
  await recordStep(ctx, "checks", started, s, "ok");
  return s;
}

const text = z.string().catch("").transform((t) => t.trim());
export const EVENT_VERDICTS = ["follow", "watch", "skip"] as const;
/** 简报（v3）：只写事实和看得清的原因，不替你出主意；没有真内容的字段留空 */
export const EventCardSchema = z.object({
  verdict: z.string().transform((v) => {
    const x = v.trim().toLowerCase();
    return (x.includes("follow") || x.includes("值得") ? "follow" : x.includes("watch") || x.includes("观察") ? "watch" : "skip") as (typeof EVENT_VERDICTS)[number];
  }),
  verdict_reason: z.string().min(4).transform((t) => t.trim()),
  headline: z.string().min(4).transform((t) => t.trim().slice(0, 60)),
  brief: text,
  money: text,
  why: text,
  scene: text,
  doubts: z.array(z.string()).catch([]).transform((xs) => xs.map((x) => x.trim()).filter(Boolean).slice(0, 3)),
  quote_ids: z.array(z.coerce.string()).catch([]),
});
export type EventCard = z.infer<typeof EventCardSchema>;

const SYSTEM = `你是给老板写简报的幕僚。老板在找值得自己做的 App 产品，每天看你挑出来的应用市场动态，自己判断要不要跟。你的工作是把一个数据事件讲清楚：发生了什么，可信不可信，为什么会这样。不要替老板出主意。

事件（event）是下面两类之一：
- 起量且赚钱：上架两年内的 App，在本品类畅销榜上，近 7 天日均评分增速在这个国家排在前列。
- 付费新品：上架四个月内、评分还很少的 App，近 7 天稳定占住本品类付费榜或畅销榜前列，多数是个人或小团队做的。评分少是这一类的常态。付费榜前列在中国区小品类可能每天只要几单，只能说明有人付钱，不能推断收入。

输入还有：商店信息（app）、近两周每天的评分数（ratings_daily）、评论（reviews）、同细分场景的其他 App（scene_apps）、场景开放度（openness）、同场景提到换用或竞品的评论（switching）、别国情况（other_markets）、同一开发者更早的产品（event.older_apps）。评分数大致随下载量增长，但各 App 比例差很多；畅销榜名次代表在赚钱，免费榜名次代表下载多。不要换算成下载量或收入金额。

先分档 verdict：
- follow（值得看）：信号是真的（真在起量，或真有人持续付钱），起量的原因从输入里看得清，而且不靠大公司资源（硬件、品牌、线下渠道、母产品导流）
- watch（观察）：信号是真的，但原因看不清，或者刚冒头、要看能不能持续
- skip（噪声）：刷量或激励换评分、灰色或违规（盗版、规避监管）、诱导扣费、大公司或成熟品牌的新产品、继承老版本评分的重新上架、纯买量换皮

只输出 JSON（简体中文）：
{
  "verdict": "follow / watch / skip",
  "verdict_reason": "为什么是这一档，一句话，具体到这个 App",
  "headline": "一句结论，40 字以内：什么产品、做给谁、到了什么位置。例：「按常去超市把一周晚餐压进预算，上架 4 个月进美国美食畅销榜第 4」",
  "brief": "2–3 句。第一句说清它是什么、给谁用；后面只写老板最该知道的事实和判断",
  "money": "怎么收钱（免费加订阅、买断、价格、试用），以及有什么证据说明真有人在付钱。一两句",
  "why": "为什么现在起量。只写输入里有证据的原因（评论原话、商店页、版本更新、评分曲线），并点明证据；看不出就留空字符串，不要猜",
  "scene": "同场景里谁在前面、新老、大小，这个 App 处在什么位置。别国有同类在赚钱或没人做，只在这点重要时写。一两句",
  "doubts": ["0–3 条让这个信号打折的具体疑点，如评分曲线异常、集中的扣费投诉、核心功能不稳、只有几个评分；没有就空数组"],
  "quote_ids": ["2–4 个最能说明问题的评论 id，来自 reviews 或 switching"]
}

写法要求：
- 用完整、通顺的句子，像写给人读的简报；不要电报体，不要把短句和数字堆在一起。
- 结论先行。每句都要有信息量：换成别的 App 也成立的话、空泛形容（「需求是真的」「值得关注」）一律删掉。
- 同一个事实只说一次：名次和评分数在 headline 里说过，brief 和 money 不再重复。
- 不写建议，不写「小团队可以」「切口」「我们」。获客方式只在评论或商店页有证据时写。
- 数字只放改变判断的，写成「美食畅销榜第 4」「近 7 天每天新增约 85 条评分」这样的中文。
- skip 只写 verdict_reason、headline、brief（说清它靠什么拿到名次、为什么是噪声），其余字段留空。
- 字段没有真内容就留空字符串。全卡正文（不含 quote_ids）不超过 350 字。
- 只依据输入，不编造；quote_ids 只能用输入里出现过的 id。正文不出现评论 id、字段名和内部代号，引用评论就写原话要点。`;
export const eventCardBench = { SYSTEM };

type EventRow = { id: number; kind: EventKind; app_id: number; country: string; first: Metrics; latest: Metrics; detected_on: string };

/** 写卡片的输入 */
export async function eventCardInput(db: RunCtx["db"], ev: EventRow) {
  const [app] = await db.execute<Record<string, unknown> & { developer_id: number | null; genre: number }>(sql`
    select a.name, a.developer, a.developer_id::float8 developer_id, coalesce(dv.type, 'normal') dev_type, a.price::float8 price, a.currency,
           a.rating_avg::float8 rating, a.rating_count, a.release_date::date::text released, a.version_date::date::text updated,
           a.primary_genre_id genre, left(a.description, 1500) description, left(a.release_notes, 300) release_notes
    from apps a left join developers dv on dv.developer_id = a.developer_id
    where a.app_id = ${ev.app_id} and a.country = ${ev.country}`);
  const [scene] = await db.execute<{ name: string; description: string | null }>(sql`
    select s.name, s.description from app_scenes x join scenes s on s.id = x.scene_id where x.app_id = ${ev.app_id}`);
  const ratingsDaily = await db.execute<{ d: string; n: number }>(sql`
    select snapshot_date::text d, rating_count n from app_rating_daily
    where app_id = ${ev.app_id} and country = ${ev.country} order by snapshot_date desc limit 14`);

  // 同场景（按场景名，跨品类）的 App；other_markets 同理
  const peers = (cc: string, limit: number) => scene ? db.execute<Record<string, unknown>>(sql`
    select a.app_id::float8 app_id, a.name, a.developer, coalesce(dv.type, 'normal') dev_type, a.price::float8 price, a.rating_avg::float8 rating,
           a.rating_count, extract(year from a.release_date)::int released_year, s.best_rank, s.best_chart, s.days_since_update
    from app_scenes x join scenes sc on sc.id = x.scene_id
    join apps a on a.app_id = x.app_id and a.country = ${cc}
    left join developers dv on dv.developer_id = a.developer_id
    left join lateral (select * from app_signals y where y.app_id = a.app_id and y.country = a.country order by snapshot_date desc limit 1) s on true
    where sc.name = ${scene.name} and a.app_id <> ${ev.app_id}
    order by s.best_rank nulls last, a.rating_count desc nulls last limit ${limit}`) : Promise.resolve([]);
  const sceneApps = withChartZh(await peers(ev.country, 10));
  const [openness] = scene ? await db.execute<Record<string, number>>(sql`
    select count(*)::int "收录的同场景 App",
           count(*) filter (where s.best_rank <= 50)::int "进过榜单前 50 的",
           count(*) filter (where s.best_rank <= 50 and a.release_date >= current_date - 730)::int "其中近两年上架的"
    from app_scenes x join scenes sc on sc.id = x.scene_id join apps a on a.app_id = x.app_id and a.country = ${ev.country}
    left join lateral (select best_rank from app_signals y where y.app_id = a.app_id and y.country = a.country order by snapshot_date desc limit 1) s on true
    where sc.name = ${scene.name}`) : [];
  const otherMarkets: Record<string, unknown> = {};
  for (const cc of ["us", "jp", "cn"].filter((c) => c !== ev.country)) {
    const [self] = await db.execute<{ best_rank: number | null; rating_count: number | null }>(sql`
      select (select best_rank from app_signals y where y.app_id = a.app_id and y.country = a.country order by snapshot_date desc limit 1) best_rank, a.rating_count
      from apps a where a.app_id = ${ev.app_id} and a.country = ${cc}`);
    otherMarkets[cc] = { this_app: self ?? "不在这个国家的榜单上", scene_apps: withChartZh(await peers(cc, 5)) };
  }

  // 这个 App 的评论：最近的、最低分的、最多人点有用的，去重后最多 30 条
  const reviews = await db.execute<{ id: string; stars: number; date: string; text: string }>(sql`
    with r as (
      select review_id id, rating::int stars, reviewed_at::date::text date, left(coalesce(title || '：', '') || content, 280) text,
             row_number() over (order by reviewed_at desc) by_recent, row_number() over (order by rating, reviewed_at desc) by_low,
             row_number() over (order by vote_sum desc nulls last) by_votes
      from reviews where app_id = ${ev.app_id} and country = ${ev.country})
    select id, stars, date, text from r where by_recent <= 15 or by_low <= 8 or by_votes <= 7 order by date desc limit 30`);
  // 同场景里提到换用或竞品的评论摘录：谁的用户在流失、流向哪里
  const switching = scene ? await db.execute<{ id: string; app: string; stars: number; statement: string; competitor: string | null }>(sql`
    select st.review_id id, a.name app, st.rating::int stars, st.text statement, st.competitor
    from review_statements st join app_scenes x on x.app_id = st.app_id join scenes sc on sc.id = x.scene_id
    join apps a on a.app_id = st.app_id and a.country = st.country
    where sc.name = ${scene.name} and st.country = ${ev.country} and (st.churn or st.competitor is not null)
    order by st.reviewed_at desc limit 15`) : [];

  const input = {
    event: {
      kind: KIND_ZH[ev.kind], country: ev.country, detected_on: ev.detected_on,
      at_detection: metricsZh(ev.first), latest: metricsZh(ev.latest),
    },
    app: { ...app, genre: GENRES[app?.genre ?? 0]?.zh, developer_id: undefined },
    scene, ratings_daily: ratingsDaily, scene_apps: sceneApps, openness, switching, other_markets: otherMarkets, reviews,
  };
  return { input, quoteIds: new Set([...reviews.map((r) => r.id), ...switching.map((r) => r.id)]), name: String(app?.name ?? ev.app_id) };
}

/** 给还没有卡片（或提示词版本变了）的事件写卡片；按触发时的名次先后 */
export async function runEventCards(ctx: RunCtx) {
  const started = new Date();
  const s = { candidates: 0, written: 0, failed: 0, follow: 0, watch: 0, skip: 0 };
  const todo = await ctx.db.execute<EventRow>(sql`
    select id::float8 id, kind, app_id::float8 app_id, country, first_metrics first, latest_metrics latest, detected_on::text detected_on
    from opportunity_events
    where (card is null or card_version <> ${EVENT_CARD_VERSION}) and country = any(${pgTextArray(ctx.countries)}::text[])
    order by detected_on desc, (latest_metrics->>'rank')::int`);
  s.candidates = todo.length;
  let next = 0;
  const write = async (ev: EventRow) => {
    const { input, quoteIds, name } = await eventCardInput(ctx.db, ev);
    const out = await ask(ctx, EventCardSchema, SYSTEM, JSON.stringify(input));
    if (!out) { if (!ctx.stopped) s.failed++; return; }
    out.quote_ids = out.quote_ids.filter((id) => quoteIds.has(id)).slice(0, 4);
    await ctx.db.execute(sql`
      update opportunity_events set card = ${JSON.stringify(out)}::jsonb, card_version = ${EVENT_CARD_VERSION},
        card_provider = ${ctx.provider}, card_model = ${ctx.model ?? "(默认)"}, card_at = now(),
        status = case when ${out.verdict} = 'skip' then 'skip' when status = 'skip' then 'watching' else status end
      where id = ${ev.id}`);
    s.written++;
    s[out.verdict]++;
    log("eventcards", `${ev.country} ${name}：[${out.verdict}] ${out.headline}（调用 ${ctx.calls}）`);
  };
  const worker = async () => { while (!ctx.stopped && next < todo.length) await write(todo[next++]!); };
  await Promise.all(Array.from({ length: Math.min(ctx.concurrency, todo.length) }, worker));
  await recordStep(ctx, "eventcards", started, s, ctx.stopped ? "partial" : "ok");
  return s;
}
