/**
 * 每周摘要：周一（北京时间）当天的榜单采完后，生成一句导语，写进 digests，发本机通知；
 * 设了环境变量 DIGEST_EMAIL 的话，再用本机 Claude Code 的 Gmail 连接器发一封邮件给自己。
 * 内容和网页的本周页是同一份查询（packages/shared/src/digest.ts），这里只把它压成一段短文字。
 */
import { digests, GENRES } from "@app-radar/shared";
import { weekDigest, type WeekDigest } from "@app-radar/shared/digest";
import { sql } from "@app-radar/shared/orm";
import { z } from "zod";
import { notify } from "./auto.ts";
import { sendMailViaClaude } from "./providers.ts";
import { ask, log, recordStep, type RunCtx } from "./runner.ts";

const CC: Record<string, string> = { us: "美", jp: "日", cn: "中" };
const VERDICT: Record<string, string> = { follow: "值得看", watch: "观察", skip: "噪声" };

/** 这周（周一开始）的摘要还没生成，且最新一天的榜单就是今天：返回本周一的日期，否则 null */
export async function digestDue(db: RunCtx["db"]): Promise<string | null> {
  const [x] = await db.execute<{ week: string; ready: boolean; exists: boolean }>(sql`
    with t as (select (now() at time zone 'Asia/Shanghai')::date d)
    select (t.d - ((extract(isodow from t.d)::int + 6) % 7))::text week,
           (select max(snapshot_date) from chart_snapshots) >= t.d ready,
           exists (select 1 from digests where week_start = t.d - ((extract(isodow from t.d)::int + 6) % 7)) "exists"
    from t`);
  return x && x.ready && !x.exists ? x.week : null;
}

const LeadOut = z.object({ lead: z.string().min(6).transform((t) => t.trim().slice(0, 120)) });
const LEAD_SYSTEM = `你给一位连续创业者写每周摘要的第一句话。他自己做 iOS App，在找下一个能做的产品，同时在做一款拍照构图相机，「竞品」是这款相机的对手。
输入是这一周应用市场数据里的变化：新机会（已按值得看在前排好）、已有机会的新成员、走势（和 7 天前比的名次和评分增速）、竞品动态、定价变化。
用一到两句话（80 字以内）说出这周最值得他知道的一两件事。从这几类里挑信号最强的：新出现的「值得看」机会、走势里变化最大的机会、竞品冲榜或改价。
要具体到 App、国家、名次或价格，不要概括成「多个机会在涨」。复核成绩页面上单独有，不写。不写「本周」「总的来说」这类开头，不写建议。只输出 JSON：{"lead":"..."}`;

const RIVALS_SYSTEM = `你是一位做 iOS App 的创业者的竞品分析助手。输入是他盯的竞品这两周的数据（rivals）和他正在做的产品（project）。
每个竞品有：各国的评分数和近 7 天新增评分、今天和 14 天前的最好品类名次、价格、副标题和内购、新版本和更新说明、近 30 天的 1–3 星评论（gist 是一句话概括）、同一开发者其他在榜的 App。

写 3–5 条结论，每条一到两句：
- 先写发生了什么，具体到 App、国家、名次、价格或评分数；名次变化要结合评分量判断，评分很少时名次靠前可能只是几单，要点明
- 再写可能的原因，只写输入里有证据的：新版本加了什么、改了收费或付费页、同一开发者导流、节日、差评集中；没有证据就写「原因看不出」
- 最后写对他的产品意味着什么，具体到功能、定价、付费墙或获客
其中一条写竞品差评里共同的主题：至少两个 App 都有的，写主题、涉及哪些 App、各几条。
不写套话，不写「建议持续关注」「值得关注」。简体中文。只输出 JSON：{"points":[{"text":"","app_ids":[123]}]}`;
const RivalsOut = z.object({
  points: z.array(z.object({ text: z.string().min(8), app_ids: z.array(z.coerce.number()).catch([]) })).min(1),
});

/** 竞品结论的输入：追踪名单里每个 App 各国的量、名次、版本、商店页、差评和同开发者在榜的 App */
export async function rivalsInput(ctx: RunCtx, to: string) {
  const pairs = ctx.cfg.watch.flatMap((w) => w.countries.map((c) => `(${w.id},'${c.replace(/[^a-z]/g, "")}')`));
  if (!pairs.length) return [];
  const rows = await ctx.db.execute<Record<string, unknown> & { app_id: number; country: string; developer_id: number | null }>(sql`
    with w(app_id, country) as (values ${sql.raw(pairs.join(","))}),
    pos as (
      select w.app_id, w.country, cs.snapshot_date d, cs.genre_id, cs.chart_type, u.rk::int rk
      from w join chart_snapshots cs on cs.country = w.country and cs.genre_id <> 0
        and cs.snapshot_date in (${to}::date, ${to}::date - 14)
      cross join lateral unnest(cs.app_ids) with ordinality u(app_id, rk) where u.app_id = w.app_id)
    select w.app_id::float8 app_id, w.country, a.name, a.developer, a.developer_id::float8 developer_id, a.price::float8 price, a.currency,
      a.rating_count ratings, a.rating_count - (select x.rating_count from app_rating_daily x where x.app_id = w.app_id and x.country = w.country
        and x.snapshot_date between ${to}::date - 10 and ${to}::date - 7 and x.rating_count is not null order by x.snapshot_date desc limit 1) ratings_7d,
      a.subtitle, (select jsonb_agg(i) from (select jsonb_array_elements(a.iap) i limit 6) z) iap,
      (select (array_agg(rk || ' ' || chart_type order by rk))[1] from pos p where p.app_id = w.app_id and p.country = w.country and p.d = ${to}::date) rank_now,
      (select (array_agg(rk || ' ' || chart_type order by rk))[1] from pos p where p.app_id = w.app_id and p.country = w.country and p.d = ${to}::date - 14) rank_14d_ago,
      (select jsonb_agg(jsonb_build_object('version', v.version, 'on', v.first_seen, 'notes', left(v.release_notes, 300)) order by v.first_seen desc)
         from app_versions v where v.app_id = w.app_id and v.country = w.country and v.first_seen > ${to}::date - 14) versions,
      (select jsonb_agg(jsonb_build_object('stars', r.rating, 'on', r.reviewed_at::date, 'text', left(coalesce(r.gist, r.content_zh, r.content), 120)) order by r.reviewed_at desc)
         from (select * from reviews r where r.app_id = w.app_id and r.country = w.country and r.rating <= 3 and r.reviewed_at > ${to}::date - 30
               order by r.reviewed_at desc limit 8) r) complaints
    from w join apps a on a.app_id = w.app_id and a.country = w.country`);
  // 同一开发者其他今天在榜的 App（自有流量的线索）
  const devs = [...new Set(rows.map((r) => r.developer_id).filter((x): x is number => x !== null))];
  const sibs = devs.length ? await ctx.db.execute<{ developer_id: number; country: string; name: string; rk: number; chart: string }>(sql`
    select a.developer_id::float8 developer_id, a.country, a.name, (array_agg(u.rk::int order by u.rk))[1] rk, (array_agg(cs.chart_type order by u.rk))[1] chart
    from chart_snapshots cs cross join lateral unnest(cs.app_ids) with ordinality u(app_id, rk)
    join apps a on a.app_id = u.app_id and a.country = cs.country
    where cs.snapshot_date = ${to}::date and cs.genre_id <> 0 and a.developer_id = any(${`{${devs.join(",")}}`}::bigint[])
      and a.app_id <> all(${`{${ctx.cfg.watch.map((w) => w.id).join(",")}}`}::bigint[])
    group by 1, 2, 3`) : [];
  return rows.map(({ developer_id, ...r }) => ({ ...r, same_developer_on_charts: sibs.filter((x) => x.developer_id === developer_id && x.country === r.country).map(({ developer_id: _, ...x }) => x) }));
}

export async function runDigest(ctx: RunCtx, opts: { force?: boolean; siteUrl: string }) {
  const started = new Date();
  const week = opts.force ? (await weekOf(ctx)) : await digestDue(ctx.db);
  if (!week) { log("digest", "这周的摘要已经生成过，或今天的榜单还没采完"); return null; }
  const d = await weekDigest(ctx.db, { days: 7, watch: ctx.cfg.watch, genreName: (id) => GENRES[id]?.zh ?? String(id) });
  // 竞品结论先写（本周页和邮件都用），再写导语
  const rivalsIn = await rivalsInput(ctx, d.to);
  const rv = rivalsIn.length ? await ask(ctx, RivalsOut, RIVALS_SYSTEM, JSON.stringify({ project: ctx.cfg.insights.owner.project, rivals: rivalsIn }), 10 * 60_000) : null;
  const rivals = rv ? rv.points.map((p) => ({ text: p.text, appIds: p.app_ids })) : null;
  if (rivals) d.rivals = { week, points: rivals };
  const out = await ask(ctx, LeadOut, LEAD_SYSTEM, JSON.stringify(compact(d)));
  const lead = out?.lead ?? fallbackLead(d);
  const stats = {
    from: d.from, to: d.to, new_follow: d.newOpps.filter((o) => o.verdict === "follow").length, new_watch: d.newOpps.filter((o) => o.verdict === "watch").length,
    joined: d.joined.length, moves: d.moves.length, checks: d.checks.length, watch: d.watch.length, pricing: d.pricing.length,
  };
  await ctx.db.insert(digests).values({ weekStart: week, lead, stats, rivals, provider: ctx.provider, model: ctx.model ?? "(默认)", createdAt: new Date() })
    .onConflictDoUpdate({ target: digests.weekStart, set: { lead, stats, rivals, createdAt: new Date() } });
  for (const p of rivals ?? []) log("digest", `竞品：${p.text}`);
  log("digest", `${week}：${lead}`);

  notify(`本周：${lead}${d.top[0] ? `　先看：${d.top[0].title.slice(0, 40)}` : ""}`);
  await ctx.db.execute(sql`update digests set notified_at = now() where week_start = ${week}::date`);
  const to = process.env.DIGEST_EMAIL?.trim();
  let emailed = false;
  if (to) {
    try {
      await sendMailViaClaude(to, `App Radar 本周（${d.from.slice(5)}–${d.to.slice(5)}）：${lead}`.slice(0, 140), mailBody(d, lead, opts.siteUrl));
      await ctx.db.execute(sql`update digests set emailed_at = now() where week_start = ${week}::date`);
      emailed = true;
      log("digest", "邮件已发出");
    } catch (e) {
      log("digest", `邮件没发出去：${String(e).slice(0, 200)}`);
    }
  }
  await recordStep(ctx, "digest", started, { week, ...stats, emailed }, "ok");
  return lead;
}

async function weekOf(ctx: RunCtx) {
  const [x] = await ctx.db.execute<{ week: string }>(sql`
    with t as (select (now() at time zone 'Asia/Shanghai')::date d) select (t.d - ((extract(isodow from t.d)::int + 6) % 7))::text week from t`);
  return x!.week;
}

/** 给模型看的：去掉图标和 id，只留文字 */
function compact(d: WeekDigest) {
  return {
    新机会: d.newOpps.map((o) => `[${VERDICT[o.verdict]}] ${o.title}：${o.reason}`),
    新成员: d.joined.map((j) => `${j.title}：${j.apps.map((a) => `${a.name}（${CC[a.country]}）`).join("、")}`),
    走势: d.moves.slice(0, 10).map((m) => `${m.title}：${m.text}`),
    竞品: d.watch.slice(0, 15).map((w) => `${w.app.name}（${w.countries.map((c) => CC[c] ?? c).join("")}）${w.text.slice(0, 80)}`),
    定价: d.pricing.slice(0, 10).map((p) => `${p.app.name}（${CC[p.app.country]}）${p.texts.join("；")}`),
  };
}

function fallbackLead(d: WeekDigest) {
  const f = d.newOpps.filter((o) => o.verdict === "follow");
  return f[0] ? f[0].title.slice(0, 60) : `${d.newOpps.length} 个新机会，${d.moves.length} 个机会有明显走势`;
}


/** 邮件正文：纯文字，每节只列最重要的几条，全文在网页上 */
export function mailBody(d: WeekDigest, lead: string, site: string): string {
  const L: string[] = [lead, "", `${d.from} 到 ${d.to}。完整内容：${site}/`, ""];
  if (d.top.length) {
    L.push("先看这几个");
    for (const t of d.top) L.push(`- ${t.title}`, `  ${t.reasons.join("；")}`, `  ${site}/opps?ids=${t.id}`);
    L.push("");
  }
  if (d.rivals?.points.length) {
    L.push("竞品");
    for (const p of d.rivals.points) L.push(`- ${p.text}`);
    L.push("");
  }
  const follow = d.newOpps.filter((o) => o.verdict === "follow");
  const watch = d.newOpps.filter((o) => o.verdict === "watch");
  if (follow.length || watch.length) {
    L.push(`其他新机会：值得看 ${follow.length}，观察 ${watch.length}`);
    for (const o of [...follow, ...watch].filter((o) => !d.top.some((t) => t.id === o.id)).slice(0, 5)) L.push(`- [${VERDICT[o.verdict]}] ${o.title}`);
    L.push("");
  }
  const f = d.scorecard.find((x) => x.verdict === "follow");
  if (f && f.baseHeld !== null) {
    L.push(`卡片判得准不准：值得看的 ${f.events} 个事件，今天还在榜 ${f.held} 个（同期对照组折算 ${f.baseHeld}），畅销榜更靠前 ${f.better} 个（对照 ${f.baseBetter}）`);
  }
  return L.join("\n").trim();
}
