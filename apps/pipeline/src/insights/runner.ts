/** 本地 AI 运行的公共部分：调用计数、JSON 校验重试、job_runs 记录、并发锁 */
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Config } from "@app-radar/shared/config";
import type { Db } from "@app-radar/shared/db";
import { jobRuns } from "@app-radar/shared";
import { sql } from "@app-radar/shared/orm";
import type { z } from "zod";
import { CallFailed, complete, extractJson, LoginExpired, QuotaExceeded, type Provider } from "./providers.ts";

export type RunCtx = {
  cfg: Config;
  db: Db;
  provider: Provider;
  model: string | undefined; // 当前步骤用的模型（由 CLI 按 --model-<步骤> 切换）
  countries: string[];
  genres: number[] | null; // null = 白名单全部
  maxCalls: number; // 本次运行所有 AI 步骤合计最多调用多少次
  concurrency: number; // 提取时同时发出几个调用（太大容易撞订阅的频率上限）
  calls: number;
  costUsd: number; // claude 会报告按 API 价格折算的费用（订阅内不实际扣费，仅供参考用量）
  /** 停下的原因，按订阅分开：Claude 用不了，Cursor 的步骤照跑。all 是达到调用上限，都停 */
  halts: Partial<Record<Provider | "all", Halt>>;
  /** 每个订阅连着几次没调通 */
  fails: Partial<Record<Provider, number>>;
  /** 这一步里问了没得到能用的回答的次数，记进 job_runs 后清零 */
  missed: number;
  /** 现在用的这个订阅还能不能用：能用是 null，不能用是原因 */
  readonly stopped: string | null;
};
export type Halt = { kind: "login" | "quota" | "down" | "max"; reason: string };

export function makeCtx(x: Omit<RunCtx, "calls" | "costUsd" | "halts" | "fails" | "missed" | "stopped">): RunCtx {
  return { ...x, calls: 0, costUsd: 0, halts: {}, fails: {}, missed: 0, get stopped() { return (this.halts.all ?? this.halts[this.provider])?.reason ?? null; } };
}

const progressListeners: (() => void)[] = [];
/** 每打一行日志算一次进展（定时运行的看门狗用） */
export const onProgress = (fn: () => void) => { progressListeners.push(fn); };
export const log = (step: string, msg: string) => {
  console.log(`${new Date().toISOString().slice(11, 19)} [insights:${step}] ${msg}`);
  for (const fn of progressListeners) fn();
};

/** 同一个订阅连着这么多次没调通，就当它现在用不了：不认得的报错也拦得住，不会把几百次调用逐个试一遍 */
const DOWN_AFTER = 6;

/**
 * 调用一次并按 schema 校验；不合格重试一次。没得到能用的回答返回 null，并记在 ctx.missed 里，这一步就不算 ok。
 * 登录失效、额度用完、连续调不通：这个订阅这次运行不再用（ctx.halts）
 */
export const ask = async <S extends z.ZodTypeAny>(ctx: RunCtx, schema: S, system: string, user: string, timeoutMs?: number, call = complete): Promise<z.infer<S> | null> => (await tryAsk(ctx, schema, system, user, timeoutMs, call)).value;
/** 同上，没得到回答时说明原因：call 是没调通（下次再试就行），format 是回答了两次都不合格式 */
export async function tryAsk<S extends z.ZodTypeAny>(ctx: RunCtx, schema: S, system: string, user: string, timeoutMs?: number, call = complete): Promise<{ value: z.infer<S>; why?: undefined } | { value: null; why: "call" | "format" }> {
  const out = { value: null, why: "call" } as const;
  let why: "call" | "format" = "call";
  const provider = ctx.provider, halt = (kind: Halt["kind"], reason: string) => { if (!ctx.halts[provider]) { ctx.halts[provider] = { kind, reason }; log("ask", `${provider} 这次不再用：${reason}`); } };
  for (let attempt = 0; attempt < 2; attempt++) {
    if (ctx.stopped) return out;
    if (ctx.calls >= ctx.maxCalls) { ctx.halts.all = { kind: "max", reason: `达到本次调用上限 ${ctx.maxCalls}` }; return out; }
    ctx.calls++;
    let text: string | null = null;
    try {
      const r = await call(provider, ctx.model, system, user, timeoutMs);
      ctx.fails[provider] = 0;
      ctx.costUsd += r.costUsd ?? 0;
      text = r.text;
      const parsed = schema.safeParse(extractJson(r.text));
      if (parsed.success) return { value: parsed.data };
      why = "format";
      log("ask", `返回格式不对（第 ${attempt + 1} 次）：${parsed.error.issues.slice(0, 2).map((i) => `${i.path.join(".")} ${i.message}`).join("；")}${saveBad(ctx, text)}`);
    } catch (e) {
      if (e instanceof LoginExpired) { halt("login", `登录失效：${e.message.slice(0, 200)}`); return out; }
      if (e instanceof QuotaExceeded) { halt("quota", `订阅额度或频率上限：${e.message.slice(0, 200)}`); return out; }
      if (e instanceof CallFailed && (ctx.fails[provider] = (ctx.fails[provider] ?? 0) + 1) >= DOWN_AFTER) { halt("down", `连着 ${DOWN_AFTER} 次没调通：${e.message.slice(0, 200)}`); return out; }
      why = text === null ? "call" : "format";
      log("ask", `调用失败（第 ${attempt + 1} 次）：${String(e).slice(0, 300)}${text === null ? "" : saveBad(ctx, text)}`);
    }
  }
  ctx.missed++;
  return { value: null, why };
}

/** 模型返回了却解析不了时，把原文存下来（只留最近 50 个），日志里给出文件名，方便查是哪里坏了 */
const badDir = () => process.env.INSIGHTS_BAD_DIR ?? join(homedir(), "Library", "Logs", "app-radar", "bad-outputs");
function saveBad(ctx: RunCtx, text: string): string {
  try {
    const BAD_DIR = badDir();
    mkdirSync(BAD_DIR, { recursive: true });
    const file = join(BAD_DIR, `${new Date().toISOString().replace(/[:.]/g, "-")}-${ctx.provider}-${ctx.model ?? "default"}.txt`);
    writeFileSync(file, text);
    for (const old of readdirSync(BAD_DIR).sort().slice(0, -50)) rmSync(join(BAD_DIR, old), { force: true });
    return `；原文：${file}`;
  } catch {
    return "";
  }
}

/** 另一个运行（手动或定时）正占着锁 */
export class LockBusy extends Error {
  constructor() { super("另一个 insights 运行正在进行（或上次异常退出的连接还没断开），稍后再试"); }
}

/** 同一时间只允许一个本地运行（Postgres advisory lock，连接断开自动释放；所以连接要用 keepAlive 开，不能中途被换掉） */
export async function withLock<T>(db: Db, fn: () => Promise<T>): Promise<T> {
  const [r] = await db.execute<{ ok: boolean }>(sql`select pg_try_advisory_lock(hashtext('app-radar-insights')) ok`);
  if (!r?.ok) throw new LockBusy();
  try {
    return await fn();
  } finally {
    await db.execute(sql`select pg_advisory_unlock(hashtext('app-radar-insights'))`);
  }
}

/**
 * 每个步骤记一条 job_runs（stage = insights:步骤名）。
 * 调 AI 的步骤不传 status，按实际结果定：订阅停用了、有没得到回答的、有没写成的，都不是 ok。
 * 不调 AI 的自己报：不能因为订阅停用了就记成没做完，待办是按 ok 的时间算的，那样会反复重跑
 */
export async function recordStep(ctx: RunCtx, step: string, started: Date, stats: Record<string, unknown>, status?: "ok" | "partial" | "failed") {
  const missed = ctx.missed;
  ctx.missed = 0;
  await ctx.db.insert(jobRuns).values({
    startedAt: started, finishedAt: new Date(), stage: `insights:${step}`, status: status ?? stepStatus({ stopped: ctx.stopped, missed, failed: Number(stats.failed ?? 0) }),
    stats: { ...stats, provider: ctx.provider, model: ctx.model ?? "(默认)", ...(status ? {} : { stopped: ctx.stopped }), ...(missed ? { missed } : {}) },
  });
}
export const stepStatus = (x: { stopped: string | null; missed: number; failed: number }) => (x.stopped || x.missed || x.failed ? "partial" : "ok");
