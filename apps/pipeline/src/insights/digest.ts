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
const LEAD_SYSTEM = `你给一位连续创业者写每周摘要的第一句话。输入是这一周应用市场数据里的变化（新机会、已有机会的新成员和走势、复核结果、复核成绩、竞品动态、定价变化）。
用一句话（60 字以内）说出这周最值得他知道的一件事，要具体到市场或 App；如果复核成绩说明卡片的结论有用或没用，优先说这个。
不写「本周」「总的来说」这类开头，不写建议。只输出 JSON：{"lead":"..."}`;

export async function runDigest(ctx: RunCtx, opts: { force?: boolean; siteUrl: string }) {
  const started = new Date();
  const week = opts.force ? (await weekOf(ctx)) : await digestDue(ctx.db);
  if (!week) { log("digest", "这周的摘要已经生成过，或今天的榜单还没采完"); return null; }
  const d = await weekDigest(ctx.db, { days: 7, watch: ctx.cfg.watch, genreName: (id) => GENRES[id]?.zh ?? String(id) });
  const out = await ask(ctx, LeadOut, LEAD_SYSTEM, JSON.stringify(compact(d)));
  const lead = out?.lead ?? fallbackLead(d);
  const stats = {
    from: d.from, to: d.to, new_follow: d.newOpps.filter((o) => o.verdict === "follow").length, new_watch: d.newOpps.filter((o) => o.verdict === "watch").length,
    joined: d.joined.length, moves: d.moves.length, checks: d.checks.length, watch: d.watch.length, pricing: d.pricing.length,
  };
  await ctx.db.insert(digests).values({ weekStart: week, lead, stats, provider: ctx.provider, model: ctx.model ?? "(默认)", createdAt: new Date() })
    .onConflictDoUpdate({ target: digests.weekStart, set: { lead, stats, createdAt: new Date() } });
  log("digest", `${week}：${lead}`);

  notify(`本周：${lead}`);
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
    新机会: d.newOpps.map((o) => `[${VERDICT[o.verdict]}] ${o.title}`),
    新成员: d.joined.map((j) => `${j.title}：${j.apps.map((a) => `${a.name}（${CC[a.country]}）`).join("、")}`),
    走势: d.moves.slice(0, 10).map((m) => `${m.title}：${m.text}`),
    复核: d.checks.map((c) => `${c.app.name}（${CC[c.app.country]}，卡片当时判${VERDICT[c.firstVerdict ?? ""] ?? "未知"}）第 ${c.day} 天：${c.held ? "站住" : "没站住"}，${c.detail}`),
    复核成绩: d.scorecard.map((s) => `${VERDICT[s.verdict]}：今天状态 ${s.liveHeld}/${s.live} 站住；正式复核 ${s.formalHeld}/${s.formal}`),
    竞品: d.watch.slice(0, 10).map((w) => `${w.app.name}（${CC[w.app.country]}）${w.text}`),
    定价: d.pricing.slice(0, 10).map((p) => `${p.app.name}（${CC[p.app.country]}）${p.texts.join("；")}`),
  };
}

function fallbackLead(d: WeekDigest) {
  const f = d.newOpps.filter((o) => o.verdict === "follow");
  return f[0] ? f[0].title.slice(0, 60) : `${d.newOpps.length} 个新机会，${d.moves.length} 个机会有明显走势`;
}

const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "–");

/** 邮件正文：纯文字，每节只列最重要的几条，全文在网页上 */
export function mailBody(d: WeekDigest, lead: string, site: string): string {
  const L: string[] = [lead, "", `${d.from} 到 ${d.to} 的变化。完整内容：${site}/`, ""];
  const follow = d.newOpps.filter((o) => o.verdict === "follow");
  const watch = d.newOpps.filter((o) => o.verdict === "watch");
  if (follow.length || watch.length) {
    L.push(`新机会：值得看 ${follow.length}，观察 ${watch.length}`);
    for (const o of [...follow, ...watch].slice(0, 6)) L.push(`- [${VERDICT[o.verdict]}] ${o.title}`);
    L.push("");
  }
  if (d.joined.length) {
    L.push("已有机会里的新成员");
    for (const j of d.joined.slice(0, 5)) L.push(`- ${j.name}：${j.apps.map((a) => `${a.name}（${CC[a.country]}）`).join("、")}`);
    L.push("");
  }
  if (d.moves.length) {
    L.push("走势");
    for (const m of d.moves.slice(0, 6)) L.push(`- ${m.direction === "up" ? "↑" : "↓"} ${m.name}：${m.text}`);
    L.push("");
  }
  const sc = d.scorecard.filter((s) => s.live > 0);
  if (sc.length) {
    L.push("复核成绩（按卡片第一次的结论，事件现在还站不站得住）");
    for (const s of sc) L.push(`- ${VERDICT[s.verdict]}：${s.liveHeld}/${s.live}（${pct(s.liveHeld, s.live)}）${s.formal ? `；第 30 天正式复核 ${s.formalHeld}/${s.formal}` : ""}`);
    L.push("");
  }
  if (d.watch.length) {
    L.push("竞品");
    for (const w of d.watch.slice(0, 6)) L.push(`- ${w.app.name}（${CC[w.app.country]}）${w.text.slice(0, 100)}`);
    L.push("");
  }
  if (d.pricing.length) {
    L.push("定价和定位变化");
    for (const p of d.pricing.slice(0, 5)) L.push(`- ${p.app.name}（${CC[p.app.country]}）${p.texts.join("；").slice(0, 120)}`);
  }
  return L.join("\n").trim();
}
