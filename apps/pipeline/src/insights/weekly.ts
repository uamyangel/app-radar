/**
 * 每周摘要：周一榜单采完后，把这周的变化拼成一段文字，存进 digests、发本机通知；
 * 设了环境变量 DIGEST_EMAIL 时发一封邮件给自己。全部是查库和拼句子，不调 AI。
 *   新人：这周第一次冲进畅销榜的  赛道：这周刚冒出第二家的  关注：关注的赛道和竞品所在的赛道
 */
import { digests } from "@app-radar/shared";
import { baits, usdText, type MarketData } from "@app-radar/shared/markets";
import { sql } from "@app-radar/shared/orm";
import { notify } from "./auto.ts";
import { sendMailViaClaude } from "./providers.ts";
import { log, recordStep, type RunCtx } from "./runner.ts";

const CC: Record<string, string> = { us: "美国", jp: "日本", cn: "中国" };
type M = { id: number; name: string; headline: string | null; by: Partial<Record<string, string>> | null; followed: boolean; rival: boolean; asOf: string; data: MarketData };
type Line = { text: string; url?: string };
export type Weekly = { from: string; to: string; fresh: Line[]; two: Line[]; /** 刚冒出第二家的一共几个，two 只列前几个 */ twoN: number; mine: Line[] };

const pct = (now: number, prev: number | null) => { if (!prev || Math.max(now, prev) < 2000) return ""; const p = Math.round((now / prev - 1) * 100); return Math.abs(p) < 8 ? "，和三周前持平" : `，比三周前${p > 0 ? "涨" : "跌"}${Math.abs(p)}%`; };

/** 这周（周一开始）的摘要还没生成，且最新一天的榜单就是今天：返回本周一的日期，否则 null */
export async function weeklyDue(db: RunCtx["db"]): Promise<string | null> {
  const [x] = await db.execute<{ week: string; ready: boolean; done: boolean }>(sql`
    with t as (select (now() at time zone 'Asia/Shanghai')::date d, date_trunc('week', now() at time zone 'Asia/Shanghai')::date w)
    select t.w::text week, (select max(as_of) from market_stats) >= t.d ready, exists (select 1 from digests where week_start = t.w) done from t`);
  return x && x.ready && !x.done ? x.week : null;
}

export async function buildWeekly(ctx: RunCtx): Promise<Weekly | null> {
  const rivals = ctx.cfg.watch.filter((w) => w.rival).map((w) => w.id);
  const ms = await ctx.db.execute<M>(sql`
    select m.id::float8 id, m.name, b.brief->>'headline' headline, b.brief->'by' "by", coalesce(k.mark = 'follow', false) followed, s.as_of::text "asOf", s.data,
           (select count(*) from app_markets x where x.market_id = m.id and x.app_id = any(${`{${rivals.join(",")}}`}::bigint[])) >= 3 rival
    from market_stats s join markets m on m.id = s.market_id left join market_briefs b on b.market_id = m.id left join market_marks k on k.market_id = m.id
    where m.kind = 'consumer' and m.merged_into is null and coalesce(k.mark, '') <> 'drop'`);
  if (!ms.length) return null;
  const to = ms[0]!.asOf, from = new Date(Date.parse(to) - 6 * 86_400_000).toISOString().slice(0, 10);
  const first = new Map((await ctx.db.execute<{ id: number; f: string }>(sql`select app_id::float8 id, min(first_on)::text f from app_money where newcomer group by 1 having min(first_on) >= ${from}::date`)).map((r) => [r.id, r.f]));
  const fresh = ms.flatMap((m) => m.data.apps.filter((a) => first.has(a.id) && !baits(a.reviews)).map((a) => ({ a, m }))).filter(({ a }) => a.usdSum > 0).sort((x, y) => y.a.usdSum - x.a.usdSum).slice(0, 8)
    .map(({ a, m }) => ({ text: `${a.name}（${m.name}）：${Object.keys(a.usd).map((c) => CC[c]).join("、")}，每月约${usdText(a.usdSum)}${a.about ? `。${a.about}` : ""}`, url: `/app/${a.id}?country=${Object.entries(a.usd).sort((x, y) => y[1] - x[1])[0]![0]}` }));
  const risen = ms.flatMap((m) => (m.data.total.just ? [{ ...m, two: m.data.total.just }] : [])).sort((a, b) => b.two.usd - a.two.usd);
  const two = risen.slice(0, 6).map((m) => ({ text: `${m.name}（${CC[m.two.cc]}）：${m.two.week >= 500 ? `第二家是${m.two.name}，月收入一周里从${usdText(m.two.week)}涨到${usdText(m.two.usd)}` : `第二家是${m.two.name}，每月${usdText(m.two.usd)}`}${(m.by?.[m.two.cc] ?? m.headline) ? `。${m.by?.[m.two.cc] ?? m.headline}` : ""}`, url: `/m/${m.id}?cc=${m.two.cc}` }));
  const mine = ms.filter((m) => m.followed || m.rival).map((m) => {
    const t = m.data.total, news = m.data.apps.filter((a) => first.has(a.id) && a.usdSum > 0).map((a) => a.name);
    // 这周算没了收入的新人：最后一次在榜在 7 到 13 天前
    const lost = m.data.apps.filter((a) => a.indie && !a.usdSum && Object.values(a.by).some((s) => Date.parse(to) - Date.parse(s.last) < 14 * 86_400_000)).map((a) => `${a.name}${Object.values(a.by).some((s) => s.gone) ? "（已下架）" : ""}`);
    return { text: `${m.name}：整个赛道每月约${usdText(t.usd)}${pct(t.usd, t.prev)}，站稳的新人${t.steady}个${news.length ? `，这周新上榜${news.slice(0, 3).join("、")}` : ""}${lost.length ? `，最近看不见收入的有${lost.slice(0, 3).join("、")}` : ""}`, url: `/m/${m.id}` };
  });
  return { from, to, fresh, two, twoN: risen.length, mine };
}

export const leadOf = (w: Weekly): string => {
  const parts = [w.two[0] && `${w.twoN}个赛道刚冒出第二家：${w.two.slice(0, 3).map((x) => x.text.split(/[：（]/)[0]).join("、")}`, w.fresh[0] && `新上榜最多的是${w.fresh[0].text}`].filter(Boolean);
  return parts.length ? parts.join("。") : "这周没有新赛道、新人冒头";
};

export function weeklyBody(w: Weekly, site: string): string {
  const sec = (title: string, xs: Line[]) => (xs.length ? [title, ...xs.map((x) => `- ${x.text}${x.url ? `\n  ${site}${x.url}` : ""}`), ""] : []);
  return [...sec("这周刚冒出第二家的赛道", w.two), ...sec("这周第一次上榜的新人", w.fresh), ...sec("你关注的赛道", w.mine), `全部赛道：${site}/`, "收入按畅销榜名次估算，美国误差约1.6倍，日本和中国可能到3倍。"].join("\n");
}

export async function runWeekly(ctx: RunCtx, opts: { force?: boolean; siteUrl: string }) {
  const started = new Date();
  const week = opts.force ? (await ctx.db.execute<{ w: string }>(sql`select date_trunc('week', now() at time zone 'Asia/Shanghai')::date::text w`))[0]!.w : await weeklyDue(ctx.db);
  if (!week) return null;
  const w = await buildWeekly(ctx);
  if (!w) return null;
  const lead = leadOf(w), v = { lead, stats: w, provider: "none", model: "none", createdAt: started, rivals: null, topNotes: null };
  await ctx.db.insert(digests).values({ weekStart: week, ...v }).onConflictDoUpdate({ target: digests.weekStart, set: v });
  notify(`本周：${lead}`.slice(0, 180));
  await ctx.db.execute(sql`update digests set notified_at = now() where week_start = ${week}::date`);
  const to = process.env.DIGEST_EMAIL?.trim();
  let emailed = false;
  if (to) {
    try {
      await sendMailViaClaude(to, `App Radar 本周（${w.from.slice(5)}到${w.to.slice(5)}）：${lead}`.slice(0, 140), weeklyBody(w, opts.siteUrl));
      await ctx.db.execute(sql`update digests set emailed_at = now() where week_start = ${week}::date`);
      emailed = true;
    } catch (e) { log("weekly", `邮件没发出去：${String(e).slice(0, 200)}`); }
  }
  log("weekly", `${week}：${lead}`);
  await recordStep(ctx, "weekly", started, { week, fresh: w.fresh.length, two: w.two.length, mine: w.mine.length, emailed }, "ok");
  return lead;
}
