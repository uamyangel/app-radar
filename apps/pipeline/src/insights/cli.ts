/**
 * 本地 AI 流水线（手动运行，可多次运行：每一步只处理还没做的，中断后接着上次）。
 *
 *   pnpm insights status
 *   pnpm insights auto    # 定时运行用：检查电源和待办，有活才按 config.yaml 的 insights.auto 跑默认步骤
 *   pnpm insights run --provider claude|cursor|codex [--model 模型名]   # 不指定模型时用 config.yaml 的 insights.default_models [--model-extract …] [--model-scenes …]
 *                     [--cards-provider … --model-cards …]   # 写卡片默认用 config.yaml 的 insights.card_writer，不跟 --provider 走
 *                     [--steps devs,events,checks,scenes,group,oppcards,trends,market,mechanisms,digest]   # 默认全部（docs/opportunity-method.md） [--opps 12,15 只写这几个机会的卡片]
 *                     [--max-searches 120 市场分母这次最多搜几次] [--force-mechanisms 不管到没到期都重建机制] [--force-digest 重新生成本周摘要并发送]
 *                     [--steps extract]  # 从评论提取提法（机会卡片的换用证据），需要时显式指定 [--country us,jp] [--genre 6007,6013]
 *                     [--max-calls 50] [--concurrency 3] [--redo-extract-since 2026-11-01]
 */
import { parseArgs } from "node:util";
import { COUNTRY_CODES, GENRES } from "@app-radar/shared";
import { loadConfig } from "@app-radar/shared/config";
import { createDb } from "@app-radar/shared/db";
import { sql } from "@app-radar/shared/orm";
import { acquireSingleton, notify, pendingWork, powerOk, recordOutcome, startWatchdog } from "./auto.ts";
import { runDevs } from "./devs.ts";
import { runChecks, runEvents } from "./events.ts";
import { runGroup, runOppCards } from "./opps.ts";
import { runTrends } from "./trends.ts";
import { runMarket } from "./market.ts";
import { loadPriority, passesTop } from "@app-radar/shared/priority";
import { weekDigest } from "@app-radar/shared/digest";
import { runAlerts } from "./alerts.ts";
import { runFit } from "./fit.ts";
import { runMechanisms } from "./mechanisms.ts";
import { runRegroup } from "./regroup.ts";
import { runDigest } from "./digest.ts";
import { runExtract } from "./extract.ts";
import { PROVIDERS, type Provider, CURSOR_DEFAULT_MODEL, checkCursorModel } from "./providers.ts";
import { LockBusy, log, withLock, type RunCtx } from "./runner.ts";
import { runScenes } from "./scenes.ts";

// 默认跑机会事件（docs/opportunity-method.md）。extract 需要时显式指定
// 按代码里的固定顺序执行：先找事件，再给事件里的新 App 标场景，再归成机会、写卡片；
// 然后算机会的每日序列和市场分母，到期时重建机制、生成每周摘要（这几步自己判断要不要做）
const STEPS = ["devs", "extract", "events", "checks", "scenes", "group", "regroup", "oppcards", "fit", "trends", "market", "mechanisms", "digest", "alerts"] as const;
/** 新机会的先后分到这个数才发通知 */
const DEFAULT_STEPS = ["devs", "events", "checks", "scenes", "group", "regroup", "oppcards", "fit", "trends", "market", "mechanisms", "digest"];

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
      "force-mechanisms": { type: "boolean", default: false },
      "force-regroup": { type: "boolean", default: false },
      "force-digest": { type: "boolean", default: false },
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
  const { db, client } = createDb(url, { max: 2 });

  try {
    if (cmd === "status") return await status(db, cfg.insights.pipeline.window_days);
    if (cmd !== "run" && !auto) throw new Error(`未知命令 ${cmd}（可选：status、run、auto）`);
    if (auto) {
      // 竞品提醒只查库、不调 AI，每次都跑
      await runAlerts({ cfg, db, provider: "cursor", countries: cfg.countries, genres: null, maxCalls: 0, concurrency: 1, calls: 0, costUsd: 0, stopped: null } as RunCtx);
      const w = await pendingWork(db, cfg);
      if (!w.any) { log("auto", "没有待办，这次不跑"); return; }
      log("auto", `${w.events_stale ? "有新的评分数据，要重新找事件；" : ""}待归并的事件 ${w.ungrouped}，待写卡片的机会 ${w.cards}，待复核 ${w.checks}，待查市场分母 ${w.markets}${w.mechanisms ? "，机制要重建" : ""}${w.digest ? "，要生成本周摘要" : ""}`);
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

    const ctx: RunCtx = {
      cfg, db, provider, model: values.model, countries, genres,
      maxCalls: Number(values["max-calls"]), concurrency: Math.max(1, Math.min(8, Number(values.concurrency))), calls: 0, costUsd: 0, stopped: null,
    };
    const models = (["extract", "scenes"] as const).map((k) => `${k}=${modelFor(k) ?? (provider === "cursor" ? CURSOR_DEFAULT_MODEL : "默认")}`).join(" ");
    log("run", `订阅 ${provider}，模型 ${models}，写卡片 ${cardProvider}/${cardModel ?? "默认"}，步骤 ${steps.join(" → ")}，国家 ${countries.join(",")}${genres ? `，品类 ${genres.map((g) => GENRES[g]?.zh).join(",")}` : ""}，最多调用 ${ctx.maxCalls} 次`);

    const fresh: { id: number; title: string }[] = [];
    await withLock(db, async () => {
      const use = (m: string | undefined) => { ctx.model = m; };
      if (steps.includes("devs") && !ctx.stopped) { use(modelFor("extract")); await runDevs(ctx); }
      if (steps.includes("extract") && !ctx.stopped) { use(modelFor("extract")); await runExtract(ctx, { redoSince: values["redo-extract-since"] ?? null }); }
      // 找事件和复核不调用 AI，额度停下也照跑
      if (steps.includes("events")) await runEvents(ctx);
      if (steps.includes("checks")) await runChecks(ctx);
      if (steps.includes("scenes") && !ctx.stopped) { use(modelFor("scenes")); await runScenes(ctx); }
      // 归并和标场景是同一类工作（按目录归类），用同一个模型
      if (steps.includes("group") && !ctx.stopped) { use(modelFor("scenes")); await runGroup(ctx); }
      // 每周回头查一次归并：重复的机会合并、放错的成员挪走（成员变了，后面的卡片步骤会重写）
      if (steps.includes("regroup") && !ctx.stopped) { use(modelFor("scenes")); await runRegroup(ctx, { force: values["force-regroup"] }); }
      if (steps.includes("oppcards") && !ctx.stopped) {
        ctx.provider = cardProvider;
        use(cardModel);
        const r = await runOppCards(ctx, values.opps ? values.opps.split(",").map(Number) : undefined);
        fresh.push(...r.fresh);
      }
      if (steps.includes("fit") && !ctx.stopped) { ctx.provider = provider; use(modelFor("scenes")); await runFit(ctx); }
      // 每日序列不调 AI，额度停下也照跑
      if (steps.includes("trends")) await runTrends(ctx);
      if (steps.includes("market") && !ctx.stopped) {
        ctx.provider = provider;
        use(modelFor("scenes"));
        await runMarket(ctx, { maxSearches: Number(values["max-searches"] ?? (auto ? 120 : 400)) });
      }
      // 机制和摘要的导语用写卡片的模型（要综合全部卡片，质量差距大）
      if (steps.includes("mechanisms") && !ctx.stopped) {
        ctx.provider = cardProvider;
        use(cardModel);
        await runMechanisms(ctx, { force: values["force-mechanisms"] });
      }
      if (steps.includes("digest") && !ctx.stopped) {
        ctx.provider = cardProvider;
        use(cardModel);
        await runDigest(ctx, { force: values["force-digest"], siteUrl: cfg.insights.digest.site_url });
      }
      // 自动运行时在开头已经跑过；手动指定才在这里跑
      if (steps.includes("alerts") && !auto) await runAlerts(ctx);
    });
    if (auto) {
      recordOutcome(true, "");
      // 新机会进了本周页的「先看」（和首页同一套门槛和排序）才打扰你；固定分数线过线的最高也到不了，等于永远不响。每周摘要另外通知（digest 步骤）
      if (fresh.length) {
        const d = await weekDigest(db, { days: 7, watch: cfg.watch.filter((w) => w.rival), genreName: (g) => GENRES[g]?.zh ?? String(g) });
        const inTop = new Set(d.top.map((t) => t.id));
        const prio = await loadPriority(db, fresh.map((f) => f.id), (g) => GENRES[g]?.zh ?? String(g));
        const hit = fresh.map((f) => ({ ...f, p: prio.get(f.id) })).filter((f) => inTop.has(f.id) && passesTop(f.p))
          .sort((a, b) => b.p!.score! - a.p!.score!);
        if (hit.length) notify(`新机会 ${hit[0]!.p!.score} 分${hit.length > 1 ? `（另有 ${hit.length - 1} 个）` : ""}：${hit[0]!.title.slice(0, 60)}｜${hit[0]!.p!.reasons.slice(0, 2).join("；")}`);
      }
    }
    log("run", `结束：调用 ${ctx.calls} 次${ctx.costUsd ? `，按 API 价折算约 $${ctx.costUsd.toFixed(3)}（订阅内不额外扣费）` : ""}${ctx.stopped ? `；提前停止：${ctx.stopped}。再次运行会接着做` : ""}`);
  } finally {
    await client.end();
  }
}

async function status(db: ReturnType<typeof createDb>["db"], windowDays: number) {
  const [r] = await db.execute<Record<string, number>>(sql`
    select
      (select count(*) from review_extractions)::int extracted,
      (select count(*) from review_statements)::int statements,
      (select count(*) from scenes)::int scenes,
      (select count(*) from app_scenes)::int labeled`);
  console.log(`近 ${windowDays} 天的数据：
  已提取评论 ${r?.extracted}，提法 ${r?.statements}
  场景 ${r?.scenes}（已标场景的 App ${r?.labeled}）`);
  const [ev] = await db.execute<Record<string, number>>(sql`
    select count(*)::int total, count(*) filter (where kind = 'paid_new')::int paid_new, count(*) filter (where card is not null)::int carded,
           count(*) filter (where card->>'verdict' = 'follow')::int follow, count(*) filter (where card->>'verdict' = 'watch')::int watch,
           count(*) filter (where status = 'skip')::int skip, count(*) filter (where status = 'held')::int held, count(*) filter (where status = 'faded')::int faded
    from opportunity_events`);
  console.log(`机会事件 ${ev?.total}，其中付费新品 ${ev?.paid_new}（已写卡片 ${ev?.carded}）：值得跟进 ${ev?.follow}，观察 ${ev?.watch}，噪声 ${ev?.skip}；复核后站住 ${ev?.held}，没站住 ${ev?.faded}`);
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
  if (e instanceof LockBusy && process.argv.includes("auto")) { log("auto", `${msg}；这次跳过`); process.exit(0); }
  console.error(msg);
  if (process.argv.includes("auto")) recordOutcome(false, msg);
  process.exit(1);
});
