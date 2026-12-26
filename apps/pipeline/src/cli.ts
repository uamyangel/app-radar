/**
 * 采集（不调 AI）。用法：
 *   pnpm pipeline run [--stage charts|apps|store|reviews，逗号分隔，默认全部] [--country us,jp] [--genre 0,6007] [--chart free]
 *                     [--dry-run] [--max-minutes 330] [--limit N] [--ids 1,2] [--resume]
 *   --resume：只补今天（北京时间）还没采完的，都采完了就直接退出。给一天触发多次的定时任务用
 *   pnpm pipeline report      打印各表行数、体积和最近的 job_runs
 */
import { parseArgs } from "node:util";
import { CHART_TYPES, todayInTz, type ChartType, type Country } from "@app-radar/shared";
import { loadConfig } from "@app-radar/shared/config";
import { createDb } from "@app-radar/shared/db";
import type { Ctx } from "./context.ts";
import { HttpClient } from "./http.ts";
import { STAGES, unfinished, type Stage } from "./plan.ts";
import { runApps } from "./stages/apps.ts";
import { runCharts } from "./stages/charts.ts";
import { runReviews } from "./stages/reviews.ts";
import { runStore } from "./stages/store.ts";
import { report } from "./report.ts";

const RUN = { charts: runCharts, apps: runApps, store: runStore, reviews: runReviews };

function list<T extends string | number>(raw: string | undefined, all: readonly T[], parse: (s: string) => T, name: string): T[] {
  if (!raw) return [...all];
  const xs = raw.split(",").map((s) => parse(s.trim()));
  const bad = xs.filter((x) => !all.includes(x));
  if (bad.length) throw new Error(`--${name} 不在配置范围内：${bad.join(",")}（可选：${all.join(",")}）`);
  return xs;
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      stage: { type: "string" },
      country: { type: "string" },
      genre: { type: "string" },
      chart: { type: "string" },
      "dry-run": { type: "boolean", default: false },
      "max-minutes": { type: "string", default: "330" },
      limit: { type: "string" },
      ids: { type: "string" },
      resume: { type: "boolean", default: false },
      config: { type: "string", default: "config.yaml" },
    },
  });
  const cmd = positionals[0] ?? "run";
  const cfg = loadConfig(values.config);
  const dryRun = values["dry-run"];
  const url = process.env.DATABASE_URL;

  if (cmd === "report") {
    if (!url) throw new Error("缺少环境变量 DATABASE_URL");
    const { db, client } = createDb(url);
    try { await report(db); } finally { await client.end(); }
    return;
  }
  if (cmd !== "run") throw new Error(`未知命令 ${cmd}`);
  if (!dryRun && !url) throw new Error("缺少环境变量 DATABASE_URL（或使用 --dry-run）");

  let stages = list(values.stage, STAGES, (s) => s as Stage, "stage");
  const conn = !dryRun && url ? createDb(url) : null;
  const ctx: Ctx = {
    cfg,
    db: conn?.db ?? null,
    http: new HttpClient({
      defaultIntervalMs: Math.ceil(1000 / cfg.http.requests_per_second),
      maxRetries: cfg.http.max_retries,
      timeoutMs: cfg.http.timeout_ms,
    }),
    date: todayInTz(),
    countries: list(values.country, cfg.countries as Country[], (s) => s as Country, "country"),
    genres: list(values.genre, cfg.genres, Number, "genre"),
    charts: list(values.chart, cfg.charts as ChartType[], (s) => s as ChartType, "chart").filter((c) => CHART_TYPES.includes(c)),
    dryRun,
    resume: values.resume,
    deadline: Date.now() + Number(values["max-minutes"]) * 60_000,
    limit: values.limit ? Number(values.limit) : null,
    ids: values.ids ? values.ids.split(",").map(Number) : null,
    full: !values.genre && !values.chart && !values.limit && !values.ids,
    mem: {},
  };

  let failed = false;
  try {
    if (ctx.resume && ctx.db) {
      const left = await unfinished(ctx);
      stages = stages.filter((s) => left.includes(s));
      console.log(`${ctx.date} ${ctx.countries.join(",")} ${stages.length ? `还差 ${stages.join("、")}` : "已经采完，这次跳过"}`);
    }
    for (const st of stages) {
      try {
        const status = await RUN[st](ctx);
        if (status === "failed") failed = true;
      } catch (e) {
        // 阶段内部没兜住的异常：记进 job_runs 并标记失败，继续跑后面的阶段（各阶段相互独立、幂等）
        failed = true;
        const job = ctx.current;
        if (job && job.stage === st) {
          const cause = (e as { cause?: unknown }).cause;
          // 原因放前面：drizzle 的 message 是整条 SQL（批量插入时几千字），放后面会被截掉（2026-11-30 那次就只剩 SQL）
          const msg = e instanceof Error ? e.message.split("\n")[0]! : String(e);
          const why = cause ? String((cause as Error).message ?? cause) : "";
          job.error(`未处理的异常：${why ? `${why} ← ` : ""}${msg}`.slice(0, 800));
          await job.finish("failed").catch(() => {});
        } else {
          console.error(e);
        }
      }
    }
  } finally {
    await conn?.client.end();
  }
  if (failed) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
