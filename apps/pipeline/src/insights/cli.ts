/**
 * 赛道流水线（docs/market-method.md）。可多次运行：每一步只处理还没做的，中断后接着上次。
 *
 *   pnpm insights status
 *   pnpm insights auto    # 定时运行用：检查电源和待办，有活才按 config.yaml 的 insights.auto 跑
 *   pnpm insights run [--steps money,markets] [--provider cursor|claude|codex] [--model 模型名]   # 不指定就用 config.yaml 的
 *                     [--writer-provider … --writer-model …]   # 写简报、核对开发者、复查归类用的，默认 insights.writer，不跟 --provider 走
 *                     [--max-calls 100] [--concurrency 1] [--if-new-data 上次算完以后没有新采的数据，就只跑 health]
 *                     [--max-searches 120 商店搜索最多几次] [--markets-top 150 查前几个赛道的供给] [--briefs-top 100 写前几个赛道的简报]
 *                     [--markets 12,15 只写这几个赛道的简报] [--force-weekly 重新生成本周摘要并发送]
 *
 * 步骤，按执行的先后（不写 --steps 就全跑，alerts 除外：auto 每次都单独跑它）：
 *   devs      标开发者类型
 *   label     给 App 归赛道
 *   money     名次折算收入（不调 AI）
 *   makers    新人的开发者是个人，还是有大公司、大额融资撑着
 *   presence  掉榜的还在不在商店（不调 AI）
 *   describe  品牌名和一句话说明
 *   markets   赛道汇总（不调 AI）
 *   supply    近一年上架了多少同类
 *   refile    对着搜索结果复查归类
 *   briefs    赛道简报
 *   weekly    每周摘要（不调 AI）
 *   alerts    竞品和关注的赛道有动静就发通知（不调 AI）
 *   health    自检：数据齐不齐、页面上的话和数字对不对得上、有没有步骤一直失败（不调 AI）
 */
import { parseArgs } from "node:util";
import { loadConfig } from "@app-radar/shared/config";
import { createDb } from "@app-radar/shared/db";
import { sql } from "@app-radar/shared/orm";
import { acquireSingleton, BRIEFS_TOP, collectCharts, LOGIN_OUT, loginNotice, newData, notifyDaily, pendingWork, powerOk, recordOutcome, startWatchdog, stepsFor, SUPPLY_TOP } from "./auto.ts";
import { runHealth } from "./health.ts";
import { runDevs, runMakers } from "./devs.ts";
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
import { PROVIDERS, type Provider, CURSOR_DEFAULT_MODEL, checkCursorModel, claudeLogin } from "./providers.ts";
import { LockBusy, log, makeCtx, withLock, type RunCtx } from "./runner.ts";

const STEPS = ["devs", "label", "money", "makers", "presence", "describe", "markets", "supply", "refile", "briefs", "weekly", "alerts", "health"] as const;
type Step = (typeof STEPS)[number];

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      provider: { type: "string" },
      model: { type: "string" },
      "writer-provider": { type: "string" },
      "writer-model": { type: "string" },
      steps: { type: "string", default: STEPS.filter((s) => s !== "alerts").join(",") },
      "if-new-data": { type: "boolean", default: false },
      "max-calls": { type: "string", default: "100" },
      concurrency: { type: "string", default: "1" },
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
    if (values["if-new-data"] && !(await newData(db))) { log("run", "上次算完以后没有新采的数据，只做自检"); values.steps = "health"; }
    if (auto) {
      await collectCharts(db, cfg);
      // 竞品提醒只查库、不调 AI，每次都跑
      await runAlerts(makeCtx({ cfg, db, provider: "cursor", model: undefined, maxCalls: 0, concurrency: 1 }));
      // 登录快到期、已失效的，提前说；失效了就不去试，其余步骤照跑
      const login = claudeLogin(), notice = loginNotice(login);
      if (notice && notifyDaily(notice.key, notice.text)) log("auto", notice.text);
      if (login && !login.ok) claudeOut = "没有登录";
      const w = await pendingWork(db, cfg), steps = stepsFor(w, !claudeOut);
      // 没有待办也算跑通：竞品提醒和查待办都连上数据库了。不清零的话，零散几次失败中间隔着正常运行，也会被算成「连续 3 次」
      if (!steps.length) { log("auto", claudeOut && w.briefs ? `有 ${w.briefs} 篇简报要写，等 Claude 登录` : "没有待办，这次不跑"); recordOutcome(true, ""); return; }
      values.steps = steps.join(",");
      log("auto", [w.stale && "有新采的数据", w.unlabeled && `待归赛道的 App ${w.unlabeled}`, w.undescribed && `待写名字和说明的 App ${w.undescribed}`, w.supply && `待查供给的赛道 ${w.supply}`, w.briefs && `要写的简报 ${w.briefs}`, w.weekly && "要生成本周摘要"].filter(Boolean).join("，"));
      startWatchdog();
    }

    const provider = (values.provider ?? cfg.insights.auto.provider) as Provider;
    if (!PROVIDERS.includes(provider)) throw new Error(`--provider 必须是 ${PROVIDERS.join(" / ")} 之一`);
    const steps = values.steps.split(",").map((s) => s.trim());
    for (const s of steps) if (!(STEPS as readonly string[]).includes(s)) throw new Error(`未知步骤 ${s}（可选：${STEPS.join(",")}）`);

    // 每一步的模型：--model > config.yaml 的 insights.default_models
    const defaults = cfg.insights.default_models[provider] ?? {};
    const modelFor = (step: "devs" | "label") => values.model ?? defaults[step];
    const writerProvider = (values["writer-provider"] ?? cfg.insights.writer.provider) as Provider;
    if (!PROVIDERS.includes(writerProvider)) throw new Error(`--writer-provider 必须是 ${PROVIDERS.join(" / ")} 之一`);
    const writerModel = values["writer-model"] ?? (values["writer-provider"] ? undefined : cfg.insights.writer.model);
    // 开跑前就检查模型，避免跑到一半才发现
    if (provider === "cursor") for (const k of ["devs", "label"] as const) checkCursorModel(modelFor(k));
    if (writerProvider === "cursor") checkCursorModel(writerModel);

    const ctx: RunCtx = makeCtx({
      cfg, db, provider, model: values.model,
      maxCalls: Number(values["max-calls"]), concurrency: Math.max(1, Math.min(8, Number(values.concurrency))),
    });
    if (claudeOut) ctx.halts.claude = { kind: "login", reason: claudeOut };
    const models = (["devs", "label"] as const).map((k) => modelFor(k) ?? (provider === "cursor" ? CURSOR_DEFAULT_MODEL : "默认模型"));
    log("run", `${provider}（${[...new Set(models)].join("、")}），写简报 ${writerProvider}/${writerModel ?? "默认模型"}，步骤 ${steps.join(" → ")}，最多调用 ${ctx.maxCalls} 次`);

    await withLock(db, async () => {
      const use = (m: string | undefined) => { ctx.model = m; };
      const write = async (fn: () => Promise<unknown>) => { ctx.provider = writerProvider; use(writerModel); await fn(); ctx.provider = provider; };
      const on = (s: Step) => steps.includes(s), writer = () => !ctx.halts.all && !ctx.halts[writerProvider]; // 写简报那个订阅还能不能用：Cursor 用不了，Claude 的步骤照跑
      if (on("devs") && !ctx.stopped) { use(modelFor("devs")); await runDevs(ctx); }
      if (on("label") && !ctx.stopped) { use(modelFor("label")); await runLabel(ctx); }
      // 折算收入和汇总赛道只做算术，额度停下也照跑
      if (on("money")) await runMoney(ctx);
      // 融资、关联公司要靠知识判断，用写简报的那个模型；判成大公司的，新人要重算
      if (on("makers") && writer()) { let changed = 0; await write(async () => { changed = await runMakers(ctx); }); if (changed && on("money")) await runMoney(ctx); }
      if (on("presence")) await runPresence(ctx);
      if (on("describe") && !ctx.stopped) { use(modelFor("label")); await runDescribe(ctx); }
      // 赛道一重算，就按新数字列出哪些简报要写：不管是云端还是本机算的，本机看这份名单决定跑不跑
      const briefsTop = Number(values["briefs-top"] ?? BRIEFS_TOP), remarket = async () => { await runMarkets(ctx); await noteBriefsDue(ctx, briefsTop); };
      if (on("markets")) await remarket();
      if (on("supply") && !ctx.stopped) {
        use(modelFor("label"));
        await runSupply(ctx, { maxSearches: Number(values["max-searches"] ?? (auto ? 120 : 1500)), markets: Number(values["markets-top"] ?? SUPPLY_TOP) });
      }
      if (on("refile") && writer()) { let moved = 0; await write(async () => { moved = await runRefile(ctx); }); if (moved && on("markets")) await remarket(); }
      if (on("briefs") && writer()) await write(() => runBriefs(ctx, { markets: briefsTop, only: values.markets?.split(",").map(Number) }));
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
