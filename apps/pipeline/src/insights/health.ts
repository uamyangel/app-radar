/**
 * 自检：每次算完赛道就查一遍，不调 AI。查的是「程序照常跑完、页面却是错的」这一类，步骤自己报错的不归这里管。
 * 云端查出问题让任务失败，GitHub 会发邮件；本机查出问题发通知，一天一次（cli.ts）。
 */
import { COUNTRIES, type Country } from "@app-radar/shared";
import { spotOf, whyNot, EARN, baits, type Brief, type MarketData } from "@app-radar/shared/markets";
import { sql } from "@app-radar/shared/orm";
import { BRIEF_VERSION, BRIEFS_DUE, dated, textsOf } from "./briefs.ts";
import { log, recordStep, type RunCtx } from "./runner.ts";

export type Problem = { key: string; text: string };
export type Facts = {
  /** 北京时间的今天 */ today: string;
  /** 每国每天采到几张榜、榜上一共几个 App，近 9 天 */ charts: { cc: string; day: string; lists: number; apps: number }[];
  /** 每天采到几个 App 的评分 */ ratings: { day: string; n: number }[];
  /** 收入、赛道各算到哪天 */ moneyOn: string | null; marketsOn: string | null;
  markets: { id: number; name: string; data: MarketData; /** 只查现在的写法、近 3 天写的：更早的写的时候查过，App 改了名反而会误报；老写法的在等着重写，由 briefs 管 */ brief: Brief | null }[];
  /** 每个步骤近 7 天的结果，新的在前。stopped 是中途停下的原因 */ steps: { stage: string; runs: { status: string; stopped: string | null; /** 几小时前 */ ago: number }[] }[];
  /** 有几篇简报要写，最早的一篇等了几天 */ briefs: { due: number; days: number };
};
/** 额度每 5 小时恢复一次，停得比这久才算有问题 */
const STUCK_H = 6;
/** 简报等了这么多天还没写 */
const DUE_DAYS = 4;

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] ?? 0; };
const some = (xs: string[]) => `${xs.slice(0, 3).join("、")}${xs.length > 3 ? `等${xs.length}个` : ""}`;

/** 数据齐不齐 */
function data(f: Facts, day: string): Problem[] {
  const out: Problem[] = [], lag = (d: string | null) => (d ? Math.round((Date.parse(f.today) - Date.parse(d)) / 86_400_000) : 99);
  // 少一成以上：平时每天的个数上下不到半成
  const short = (at: number | undefined, before: number[]) => before.length >= 3 && (at ?? 0) < median(before) * 0.9;
  for (const [cc, xs] of Map.groupBy(f.charts, (x) => x.cc)) {
    const last = xs.map((x) => x.day).sort().at(-1)!, at = xs.find((x) => x.day === day), before = xs.filter((x) => x.day < day);
    if (lag(last) > 1) out.push({ key: `charts:${cc}`, text: `${COUNTRIES[cc as Country].name}的榜单停在${last}` });
    else if (short(at?.lists, before.map((x) => x.lists)) || short(at?.apps, before.map((x) => x.apps))) out.push({ key: `charts:${cc}`, text: `${COUNTRIES[cc as Country].name}${day}的榜单不全：${at?.lists ?? 0}张、${at?.apps ?? 0}个App` });
  }
  const last = f.ratings.map((x) => x.day).sort().at(-1) ?? null, at = f.ratings.find((x) => x.day === day);
  if (lag(last) > 1) out.push({ key: "ratings", text: `评分停在${last ?? "没有数据"}` });
  else if (short(at?.n, f.ratings.filter((x) => x.day < day).map((x) => x.n))) out.push({ key: "ratings", text: `${day}只采到${at?.n ?? 0}个App的评分` });
  if (lag(f.moneyOn) > 1 || lag(f.marketsOn) > 1) out.push({ key: "stale", text: `收入算到${f.moneyOn}，赛道算到${f.marketsOn}，没跟上榜单` });
  return out;
}

/** 一个赛道的数字自己对不对得上：页面上的个数、合计、走势图是从不同的字段来的 */
export function marketFlaw(d: MarketData, asOf: string): string | null {
  const t = d.total, earn = d.apps.filter((a) => a.indie && !baits(a.reviews) && a.usdSum >= EARN), held = earn.filter((a) => whyNot(spotOf(a.by, "all")!, asOf) === null).length;
  if (t.held !== held) return `站稳的写着${t.held}个，按名单数是${held}个`;
  if (t.steady > t.held || t.held > t.newEarn) return "站稳的比在赚钱的还多";
  if (t.newUsd + t.baitUsd > t.usd * 1.01 + 10) return "新人的钱比整个赛道还多";
  const week = d.daily.all.usd.slice(-7), avg = week.reduce((a, b) => a + b, 0) / Math.max(1, week.length);
  if (t.usd >= 1000 && Math.abs(avg / t.usd - 1) > 0.03) return "走势图的最后一周和写的月收入对不上";
  return null;
}

/** 查出来的问题，一件一句话。day 是查哪天的采集：云端刚采完查当天，本机可能正采到一半，查前一天 */
export function problems(f: Facts, day: string): Problem[] {
  const out = data(f, day);
  const off = f.markets.flatMap((m) => { const w = marketFlaw(m.data, f.marketsOn!); return w ? [`${m.name}（${w}）`] : []; });
  if (off.length) out.push({ key: "markets", text: `赛道的数字自相矛盾：${some(off)}` });
  const old = f.markets.filter((m) => m.brief && textsOf(m.brief).some((x) => dated(x, [...m.data.apps, ...m.data.trying].map((a) => a.name)).length)).map((m) => m.name);
  if (old.length) out.push({ key: "briefs", text: `简报里写了每天会变的东西：${some(old)}` });
  // 登录失效另有提醒（auto.ts），达到调用上限是正常的分批
  const stuck = f.steps.filter(({ runs }) => {
    const ok = runs.findIndex((r) => r.status !== "failed" && (!r.stopped || /登录|调用上限/.test(r.stopped))), bad = ok < 0 ? runs : runs.slice(0, ok);
    return bad.length >= 3 && bad.at(-1)!.ago - bad[0]!.ago >= STUCK_H;
  }).map((s) => s.stage.replace("insights:", ""));
  if (stuck.length) out.push({ key: "steps", text: `一直没跑成的步骤：${some(stuck)}` });
  if (f.briefs.due > 0 && f.briefs.days >= DUE_DAYS) out.push({ key: "briefs-due", text: `${f.briefs.due}篇赛道简报等着写，最早的等了${f.briefs.days}天` });
  return out;
}

export async function runHealth(ctx: RunCtx): Promise<Problem[]> {
  const started = new Date(), q = <T extends Record<string, unknown>>(x: ReturnType<typeof sql>) => ctx.db.execute<T>(x);
  const [[now], charts, ratings, markets, steps, [due]] = await Promise.all([
    q<{ today: string; yesterday: string; money: string | null; markets: string | null }>(sql`
      select (now() at time zone 'Asia/Shanghai')::date::text today, ((now() at time zone 'Asia/Shanghai')::date - 1)::text yesterday, (select max(as_of) from app_money)::text money, (select max(as_of) from market_stats)::text markets`),
    q<Facts["charts"][number]>(sql`select country cc, snapshot_date::text "day", count(*)::int lists, sum(cardinality(app_ids))::int apps from chart_snapshots where snapshot_date > current_date - 9 group by 1, 2`),
    q<Facts["ratings"][number]>(sql`select snapshot_date::text "day", count(*)::int n from app_rating_daily where snapshot_date > current_date - 9 group by 1`),
    q<Facts["markets"][number]>(sql`select m.id::float8 id, m.name, s.data, b.brief from market_stats s join markets m on m.id = s.market_id left join market_briefs b on b.market_id = m.id and b.version = ${BRIEF_VERSION} and b.created_at > now() - interval '3 days' where m.kind = 'consumer' and m.merged_into is null`),
    q<Facts["steps"][number]>(sql`
      select stage, json_agg(json_build_object('status', status, 'stopped', stats->>'stopped', 'ago', extract(epoch from now() - finished_at) / 3600) order by finished_at desc) runs
      from job_runs where stage like 'insights:%' and finished_at > now() - interval '7 days' group by 1`),
    q<{ due: number; days: number }>(sql`
      select count(*)::int due, coalesce(floor(extract(epoch from now() - min(s.value::timestamptz)) / 86400), 0)::int days
      from insight_cache c cross join lateral jsonb_each_text(c.value->'since') s where c.key = ${BRIEFS_DUE} and c.value->>'version' = ${BRIEF_VERSION}`),
  ]);
  const f: Facts = { today: now!.today, charts, ratings, moneyOn: now!.money, marketsOn: now!.markets, markets, steps, briefs: due! };
  const found = problems(f, process.env.CI ? charts.map((c) => c.day).sort().at(-1) ?? now!.today : now!.yesterday);
  for (const x of found) log("health", `⚠️ ${x.text}`);
  if (!found.length) log("health", `没有问题：${markets.length} 个赛道、${markets.filter((m) => m.brief).length} 篇简报`);
  await recordStep(ctx, "health", started, { problems: found.map((x) => x.text) }, found.length ? "partial" : "ok");
  return found;
}
