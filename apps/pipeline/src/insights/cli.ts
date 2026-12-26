/**
 * 本地 AI 流水线（手动运行，可多次运行：每一步只处理还没做的，中断后接着上次）。
 *
 *   pnpm insights status
 *   pnpm insights auto    # 定时运行用：检查电源和待办，有活才按 config.yaml 的 insights.auto 跑默认步骤
 *   pnpm insights run --provider claude|cursor|codex [--model 模型名]   # 不指定模型时用 config.yaml 的 insights.default_models
 *                     [--cards-provider … --model-cards …]   # 写赛道简报默认用 config.yaml 的 insights.card_writer，不跟 --provider 走
 *                     [--max-calls 50] [--concurrency 3]
 *
 * 默认步骤（docs/market-method.md）：
 *   devs 标开发者类型 → label 给 App 归赛道 → money 名次折算收入 → makers 新人的开发者是个人还是有大公司、大额融资撑着 → presence 掉榜的还在不在商店 → describe 品牌名和一句话说明 → markets 赛道汇总 → supply 近一年上架多少同类 → refile 对着搜索结果复查归类 → briefs 赛道简报
 *   → events、checks、trends 机会事件的发现和复核（docs/opportunity-method.md，不调 AI，2026-12-28 第一次正式复核后决定去留）→ weekly 每周摘要
 *   → health 自检：数据齐不齐、页面上的话和数字对不对得上、有没有步骤一直失败（health.ts）
 *     [--max-searches 120 商店搜索最多几次] [--markets-top 150 查前几个赛道的供给] [--briefs-top 100 写前几个赛道的简报] [--markets 12,15 只写这几个赛道的简报] [--force-weekly 重新生成本周摘要并发送]
 * 要显式指定的旧步骤：extract、scenes、group、oppcards（[--opps 12,15]）、alerts（auto 每次都跑）
 */
import { parseArgs } from "node:util";
import { COUNTRY_CODES, GENRES } from "@app-radar/shared";
import { loadConfig } from "@app-radar/shared/config";
import { createDb } from "@app-radar/shared/db";
import type { ControlRow, ScoreRow } from "@app-radar/shared/digest";
import { sql } from "@app-radar/shared/orm";
import { acquireSingleton, BRIEFS_TOP, LOGIN_OUT, loginNotice, notifyDaily, pendingWork, powerOk, recordOutcome, startWatchdog, stepsFor, SUPPLY_TOP } from "./auto.ts";
import { runHealth } from "./health.ts";
import { runDevs, runMakers } from "./devs.ts";
import { runChecks, runEvents } from "./events.ts";
import { runGroup, runOppCards } from "./opps.ts";
import { runTrends } from "./trends.ts";
import { runAlerts } from "./alerts.ts";
import { runWeekly } from "./weekly.ts";
import { runDescribe } from "./describe.ts";
import { runLabel } from "./label.ts";
import { runMoney } from "./money.ts";
import { runMarkets } from "./markets.ts";
import { runRefile } from "./refile.ts";
import { runSupply } from "./supply.ts";
import { noteBriefsDue, runBriefs } from "./briefs.ts";
import { runPresence } from "./presence.ts";
import { runExtract } from "./extract.ts";
import { PROVIDERS, type Provider, CURSOR_DEFAULT_MODEL, checkCursorModel, claudeLogin } from "./providers.ts";
import { LockBusy, log, makeCtx, withLock, type RunCtx } from "./runner.ts";
import { runScenes } from "./scenes.ts";

// 按代码里的固定顺序执行，和这里写的先后一致
const STEPS = ["devs", "label", "money", "makers", "presence", "describe", "markets", "supply", "refile", "briefs", "events", "checks", "trends", "extract", "scenes", "group", "oppcards", "weekly", "alerts", "health"] as const;
const DEFAULT_STEPS = ["devs", "label", "money", "makers", "presence", "describe", "markets", "supply", "refile", "briefs", "events", "checks", "trends", "weekly", "health"];

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      provider: { type: "string" },
      model: { type: "string" },
      "model-extract": { type: "string" }, // 每一步可单独指定模型，不指定就用 --model
      "model-scenes": { type: "string" },
      "model-cards": { type: "string" },
      "cards-provider": { type: "string" },
      steps: { type: "string", default: DEFAULT_STEPS.join(",") },
      country: { type: "string" },
      genre: { type: "string" },
      "max-calls": { type: "string", default: "100" },
      concurrency: { type: "string", default: "1" },
      "redo-extract-since": { type: "string" },
      opps: { type: "string" },
      "max-searches": { type: "string" },
      "markets-top": { type: "string" },
      "briefs-top": { type: "string" },
      markets: { type: "string" }, // 只写这几个赛道的简报
      "force-weekly": { type: "boolean", default: false },
      config: { type: "string", default: "config.yaml" },
    },
  });
  const cmd = positionals[0] ?? "status";
  const cfg = loadConfig(values.config);
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("缺少环境变量 DATABASE_URL");

  const auto = cmd === "auto";
  if (auto) {
    if (!acquireSingleton()) { log("auto", "上一次自动运行还没结束，这次跳过"); return; }
    const power = powerOk(cfg.insights.auto.min_battery);
    if (!power.ok) { log("auto", `${power.desc}，低于 ${cfg.insights.auto.min_battery}%，这次不跑`); return; }
    values.provider ??= cfg.insights.auto.provider;
    values["max-calls"] = String(cfg.insights.auto.max_calls);
    values.concurrency = String(cfg.insights.auto.concurrency);
  }
  const { db, client } = createDb(url, { max: 2, keepAlive: true });
  let claudeOut: string | null = null;

  try {
    if (cmd === "status") return await status(db);
    if (cmd !== "run" && !auto) throw new Error(`未知命令 ${cmd}（可选：status、run、auto）`);
    if (auto) {
      // 竞品提醒只查库、不调 AI，每次都跑
      await runAlerts(makeCtx({ cfg, db, provider: "cursor", model: undefined, countries: cfg.countries, genres: null, maxCalls: 0, concurrency: 1 }));
      // 登录快到期、已失效的，提前说；失效了就不去试，其余步骤照跑
      const login = claudeLogin(), notice = loginNotice(login);
      if (notice && notifyDaily(notice.key, notice.text)) log("auto", notice.text);
      if (login && !login.ok) claudeOut = "没有登录";
      const w = await pendingWork(db, cfg), steps = stepsFor(w, !claudeOut);
      // 没有待办也算跑通：竞品提醒和查待办都连上数据库了。不清零的话，零散几次失败中间隔着正常运行，也会被算成「连续 3 次」
      if (!steps.length) { log("auto", claudeOut && w.briefs ? `有 ${w.briefs} 篇简报要写，等 Claude 登录` : "没有待办，这次不跑"); recordOutcome(true, ""); return; }
      values.steps = steps.join(",");
      log("auto", [w.stale && "有新采的数据", w.unlabeled && `待归赛道的 App ${w.unlabeled}`, w.undescribed && `待写名字和说明的 App ${w.undescribed}`, w.supply && `待查供给的赛道 ${w.supply}`, w.briefs && `要写的简报 ${w.briefs}`, w.checks && `待复核 ${w.checks}`, w.weekly && "要生成本周摘要"].filter(Boolean).join("，"));
      startWatchdog();
    }

    const provider = values.provider as Provider;
    if (!PROVIDERS.includes(provider)) throw new Error(`--provider 必须是 ${PROVIDERS.join(" / ")} 之一`);
    const steps = values.steps!.split(",").map((s) => s.trim());
    for (const s of steps) if (!(STEPS as readonly string[]).includes(s)) throw new Error(`未知步骤 ${s}（可选：${STEPS.join(",")}）`);
    const countries = values.country ? values.country.split(",") : (cfg.countries as string[]);
    for (const c of countries) if (!COUNTRY_CODES.includes(c as never)) throw new Error(`未知国家 ${c}`);
    const genres = values.genre ? values.genre.split(",").map(Number) : null;
    for (const g of genres ?? []) if (!cfg.insights.include_genres.includes(g)) throw new Error(`品类 ${g} 不在 insights.include_genres 白名单里`);

    // 每一步的模型：--model-<步骤> > --model > config.yaml 的 insights.default_models
    const defaults = cfg.insights.default_models[provider] ?? {};
    const modelFor = (step: "extract" | "scenes") => values[`model-${step}`] ?? values.model ?? defaults[step];
    // 写卡片单独定订阅和模型（质量差距大，见 config.yaml 的 card_writer）
    const cardProvider = (values["cards-provider"] ?? cfg.insights.card_writer.provider) as Provider;
    if (!PROVIDERS.includes(cardProvider)) throw new Error(`--cards-provider 必须是 ${PROVIDERS.join(" / ")} 之一`);
    const cardModel = values["model-cards"] ?? cfg.insights.card_writer.model;
    // 开跑前就检查模型，避免跑到一半才发现
    if (provider === "cursor") for (const k of ["extract", "scenes"] as const) checkCursorModel(modelFor(k));
    if (cardProvider === "cursor") checkCursorModel(cardModel);

    const ctx: RunCtx = makeCtx({
      cfg, db, provider, model: values.model, countries, genres,
      maxCalls: Number(values["max-calls"]), concurrency: Math.max(1, Math.min(8, Number(values.concurrency))),
    });
    if (claudeOut) ctx.halts.claude = { kind: "login", reason: claudeOut };
    const models = (["extract", "scenes"] as const).map((k) => `${k}=${modelFor(k) ?? (provider === "cursor" ? CURSOR_DEFAULT_MODEL : "默认")}`).join(" ");
    log("run", `订阅 ${provider}，模型 ${models}，写卡片 ${cardProvider}/${cardModel ?? "默认"}，步骤 ${steps.join(" → ")}，国家 ${countries.join(",")}${genres ? `，品类 ${genres.map((g) => GENRES[g]?.zh).join(",")}` : ""}，最多调用 ${ctx.maxCalls} 次`);

    await withLock(db, async () => {
      const use = (m: string | undefined) => { ctx.model = m; };
      const write = async (fn: () => Promise<unknown>) => { ctx.provider = cardProvider; use(cardModel); await fn(); ctx.provider = provider; };
      const on = (s: (typeof STEPS)[number]) => steps.includes(s), writer = () => !ctx.halts.all && !ctx.halts[cardProvider]; // 写简报那个订阅还能不能用：Cursor 用不了，Claude 的步骤照跑
      if (on("devs") && !ctx.stopped) { use(modelFor("extract")); await runDevs(ctx); }
      if (on("label") && !ctx.stopped) { use(modelFor("scenes")); await runLabel(ctx); }
      // 折算收入和汇总赛道只做算术，额度停下也照跑
      if (on("money")) await runMoney(ctx);
      // 融资、关联公司要靠知识判断，用写简报的那个模型；判成大公司的，新人要重算
      if (on("makers") && writer()) { let changed = 0; await write(async () => { changed = await runMakers(ctx); }); if (changed && on("money")) await runMoney(ctx); }
      if (on("presence")) await runPresence(ctx);
      if (on("describe") && !ctx.stopped) { use(modelFor("scenes")); await runDescribe(ctx); }
      // 赛道一重算，就按新数字列出哪些简报要写：不管是云端还是本机算的，本机看这份名单决定跑不跑
      const briefsTop = Number(values["briefs-top"] ?? BRIEFS_TOP), remarket = async () => { await runMarkets(ctx); await noteBriefsDue(ctx, briefsTop); };
      if (on("markets")) await remarket();
      if (on("supply") && !ctx.stopped) {
        use(modelFor("scenes"));
        await runSupply(ctx, { maxSearches: Number(values["max-searches"] ?? (auto ? 120 : 1500)), markets: Number(values["markets-top"] ?? SUPPLY_TOP) });
      }
      if (on("refile") && writer()) { let moved = 0; await write(async () => { moved = await runRefile(ctx); }); if (moved && on("markets")) await remarket(); }
      if (on("briefs") && writer()) await write(() => runBriefs(ctx, { markets: briefsTop, only: values.markets?.split(",").map(Number) }));
      // 找事件、复核和每日序列不调 AI，额度停下也照跑
      if (on("events")) await runEvents(ctx);
      if (on("checks")) await runChecks(ctx);
      if (on("trends")) await runTrends(ctx);
      if (on("extract") && !ctx.stopped) { use(modelFor("extract")); await runExtract(ctx, { redoSince: values["redo-extract-since"] ?? null }); }
      if (on("scenes") && !ctx.stopped) { use(modelFor("scenes")); await runScenes(ctx); }
      if (on("group") && !ctx.stopped) { use(modelFor("scenes")); await runGroup(ctx); }
      if (on("oppcards") && writer()) await write(() => runOppCards(ctx, values.opps ? values.opps.split(",").map(Number) : undefined));
      if (on("weekly")) await runWeekly(ctx, { force: values["force-weekly"], siteUrl: cfg.insights.digest.site_url });
      // 自动运行时在开头已经跑过；手动指定才在这里跑
      if (on("alerts") && !auto) await runAlerts(ctx);
      if (on("health")) for (const x of await runHealth(ctx)) {
        // 云端跑的，查出问题就让任务失败，GitHub 会发邮件；本机跑的，发通知，一天一次
        if (process.env.CI) process.exitCode = 1; else if (auto) notifyDaily(x.key, x.text);
      }
    });
    if (auto) {
      const halts = Object.entries(ctx.halts).filter(([k]) => k !== "all");
      // 跑到一半才发现登录失效的（本机状态说登录着，服务端不认；Cursor 只有调用时才知道）
      for (const [k, h] of halts) if (h.kind === "login") notifyDaily(LOGIN_OUT(k), `${k} 登录已失效，靠它做的步骤停了。在终端运行 ${k === "claude" ? "claude auth login" : k === "cursor" ? "cursor-agent login" : `${k} login`} 重新登录`);
      // 额度用完过几个小时自己会恢复，不算失败；一直不恢复的，自检会说
      recordOutcome(!halts.some(([, h]) => h.kind === "down"), halts.map(([k, h]) => `${k} ${h.reason}`).join("；"));
    }
    log("run", `结束：调用 ${ctx.calls} 次${ctx.costUsd ? `，按 API 价折算约 $${ctx.costUsd.toFixed(3)}（订阅内不额外扣费）` : ""}${Object.entries(ctx.halts).map(([k, h]) => `；${k === "all" ? "提前停止" : `${k} 停用`}：${h.reason}`).join("")}`);
  } finally {
    await client.end();
  }
}

async function status(db: ReturnType<typeof createDb>["db"]) {
  const [r] = await db.execute<Record<string, number | string>>(sql`
    select (select count(*) from app_markets)::int apps, (select count(*) from market_stats)::int markets, (select max(as_of)::text from market_stats) as_of,
      (select count(distinct market_id) from market_supply)::int supply, (select count(*) from market_briefs)::int briefs, (select count(*) from market_marks where mark = 'follow')::int follow`);
  console.log(`赛道：${r?.markets} 个有收入（数据到 ${r?.as_of}），已归类 App ${r?.apps}，查过供给 ${r?.supply}，写了简报 ${r?.briefs}，关注 ${r?.follow}`);
  const [ev] = await db.execute<Record<string, number>>(sql`
    select count(*)::int total, count(*) filter (where status = 'held')::int held, count(*) filter (where status = 'faded')::int faded from opportunity_events`);
  console.log(`机会事件 ${ev?.total}：复核后站住 ${ev?.held}，没站住 ${ev?.faded}`);
  const [sc] = await db.execute<{ value: { scorecard: ScoreRow[]; control: ControlRow[] } }>(sql`select value from insight_cache where key = 'scorecard'`);
  const zh: Record<string, string> = { follow: "值得看", watch: "观察", skip: "噪声" };
  for (const x of sc?.value.scorecard ?? []) console.log(`  ${zh[x.verdict] ?? x.verdict}：${x.events} 个，站住 ${x.held}（其中满 30 天的 ${x.formal} 个，站住 ${x.formalHeld}）`);
  for (const x of sc?.value.control ?? []) console.log(`  对照组 ${x.kind}：${x.n} 个，站住 ${x.held}`);
  const runs = await db.execute<{ stage: string; status: string; at: string; stats: Record<string, unknown> }>(sql`
    select stage, status, to_char(finished_at at time zone 'Asia/Shanghai', 'MM-DD HH24:MI') at, stats
    from job_runs where stage like 'insights:%' order by id desc limit 8`);
  if (runs.length) {
    console.log("最近的运行：");
    for (const x of runs) console.log(`  ${x.at} ${x.stage} ${x.status} ${x.stats.provider}/${x.stats.model}${x.stats.stopped ? ` 停止原因：${x.stats.stopped}` : ""}`);
  }
}

main().catch((e) => {
  // drizzle 的查询错误：message 是整条 SQL 加参数（可能几百 KB），数据库给的原因在 cause 里
  const cause = e instanceof Error && e.cause instanceof Error ? `：${e.cause.message}` : "";
  const msg = (e instanceof Error ? e.message : String(e)).slice(0, 300) + cause;
  // 定时运行碰上手动运行（比如长时间的重建）：这次跳过，不算失败
  // GitHub Actions 里也一样：本机正在跑的话，它会把收入和赛道一起算好
  if (e instanceof LockBusy && (process.argv.includes("auto") || process.env.CI)) { log("auto", `${msg}；这次跳过`); process.exit(0); }
  console.error(msg);
  if (process.argv.includes("auto")) recordOutcome(false, msg);
  process.exit(1);
});
