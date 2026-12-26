/**
 * 定时自动运行的前置检查和收尾（pnpm insights auto，由 launchd 每 30 分钟、开机和醒来时触发）。
 *
 * 合盖不出错、打开能继续，靠的是：
 *   - 每一批处理完立刻在事务里写库，中断只丢正在处理的那一批，下次只做剩下的（流水线本身的设计）
 *   - 合盖时进程被挂起，打开后接着跑；如果休眠期间连接断了，这次运行失败退出，30 分钟内下一次触发会接着做
 *   - 看门狗只计醒着的时间：醒着时 25 分钟没有任何进展才判定卡死并退出，合盖多久都不会误杀
 *     （Node 的 performance.now 在 macOS 上会把休眠时间算进去，2026-11-23 实测合盖时被误杀过，所以自己检测休眠）
 *   - 同一时间只跑一个（PID 文件 + 数据库锁）
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { todayInTz } from "@app-radar/shared";
import type { Config } from "@app-radar/shared/config";
import type { Db } from "@app-radar/shared/db";
import { sql } from "@app-radar/shared/orm";
import { BRIEF_VERSION, BRIEFS_DUE } from "./briefs.ts";
import { undescribed } from "./describe.ts";
import { unlabeled } from "./label.ts";
import { log, onProgress } from "./runner.ts";
import { REFRESH_DAYS, supplyTargets } from "./supply.ts";
import { weeklyDue } from "./weekly.ts";

const STATE_DIR = join(homedir(), "Library", "Application Support", "app-radar");
const PID_FILE = join(STATE_DIR, "insights-auto.pid");
const FAIL_FILE = join(STATE_DIR, "insights-auto.failures");
const STALL_MS = 25 * 60_000;

export function notify(text: string) {
  try {
    execFileSync("osascript", ["-e", `display notification ${JSON.stringify(text)} with title "App Radar"`], { stdio: "ignore", timeout: 10_000 });
  } catch { /* 通知失败不影响运行 */ }
}

const TOLD_FILE = join(STATE_DIR, "insights-auto.told.json");
/** 同一件事一天只提醒一次。返回这次有没有提醒 */
export function notifyDaily(key: string, text: string, today = new Date().toLocaleDateString("sv")): boolean {
  let told: Record<string, string> = {};
  try { told = JSON.parse(readFileSync(TOLD_FILE, "utf8")) as Record<string, string>; } catch { /* 还没有，或者写坏了：当成都没提醒过 */ }
  if (told[key] === today) return false;
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(TOLD_FILE, JSON.stringify({ ...Object.fromEntries(Object.entries(told).filter(([, d]) => d === today)), [key]: today }));
  notify(text);
  return true;
}

/** 快到期、已失效、是哪个订阅，各记各的：当天提醒过快到期，失效时还要再说 */
export const LOGIN_OUT = (provider: string) => `login:${provider}:out`;
/** 登录还剩这么久就开始提醒，一天一次 */
const LOGIN_WARN_H = 72;
const at = (d: Date) => `${d.getMonth() + 1}月${d.getDate()}日${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
/** Claude 登录要人处理时该说的话；不用处理是 null。写简报、判断开发者、复查归类都靠它 */
export function loginNotice(x: { ok: boolean; expires: Date | null } | null, now = Date.now()): { key: string; text: string } | null {
  if (!x) return null;
  const left = x.expires ? (x.expires.getTime() - now) / 3_600_000 : Infinity;
  if (!x.ok || left <= 0) return { key: LOGIN_OUT("claude"), text: "Claude 登录已失效，赛道简报停在旧的。在终端运行 claude auth login 重新登录" };
  return left <= LOGIN_WARN_H ? { key: "login:claude:soon", text: `Claude 登录${at(x.expires!)}到期，到时赛道简报会停更。在终端运行 claude auth login 重新登录` } : null;
}

/** 上一次还在跑就返回 false；否则占住 PID 文件，进程退出时释放 */
export function acquireSingleton(): boolean {
  mkdirSync(STATE_DIR, { recursive: true });
  if (existsSync(PID_FILE)) {
    const pid = Number(readFileSync(PID_FILE, "utf8"));
    try { if (pid && pid !== process.pid) { process.kill(pid, 0); return false; } } catch { /* 进程已不存在：上次异常退出，接管 */ }
  }
  writeFileSync(PID_FILE, String(process.pid));
  process.on("exit", () => { try { if (readFileSync(PID_FILE, "utf8") === String(process.pid)) rmSync(PID_FILE); } catch { /* 已删除 */ } });
  return true;
}

/** 没插电源且电量低于阈值时不跑 */
export function powerOk(minBattery: number): { ok: boolean; desc: string } {
  try {
    const out = execFileSync("pmset", ["-g", "batt"], { encoding: "utf8" });
    const ac = out.includes("AC Power");
    const pct = Number(/(\d+)%/.exec(out)?.[1] ?? 100);
    return { ok: ac || pct >= minBattery, desc: ac ? `电源，电量 ${pct}%` : `电池 ${pct}%` };
  } catch {
    return { ok: true, desc: "未知（台式机）" };
  }
}

/**
 * 今天（北京时间）一张榜都还没采到的国家，在本机先采榜单和新 App 的详情，约 10 分钟。
 * GitHub 的定时任务常晚几个小时（11-20 到 12-26 每天开始采的时刻从 03:01 到 23:40），12-03 整天没跑，榜单过了当天就补不回来。
 * 采了一半的不管，云端下次触发会补；这里没采成也只记一笔，后面的步骤照跑
 */
export async function collectCharts(db: Db, cfg: Config) {
  const got = await db.execute<{ cc: string }>(sql`select distinct country cc from chart_snapshots where snapshot_date = ${todayInTz()}`);
  const missing = (cfg.countries as string[]).filter((cc) => !got.some((g) => g.cc === cc));
  if (!missing.length) return;
  log("auto", `今天的榜单还没采到（${missing.join("、")}），在本机先采`);
  try {
    execFileSync("pnpm", ["-s", "pipeline", "run", "--stage", "charts,apps", "--country", missing.join(","), "--resume", "--max-minutes", "25"], { stdio: "inherit", timeout: 30 * 60_000 });
  } catch (e) { log("auto", `本机没采成，等云端：${(e instanceof Error ? e.message : String(e)).slice(0, 200)}`); }
}

/** 查供给、写简报各管前多少个赛道 */
export const SUPPLY_TOP = 150, BRIEFS_TOP = 100;

/** 采到了新的一天（App 详情、评论各算一次），收入或赛道还停在旧的 */
export async function newData(db: Db): Promise<boolean> {
  const [x] = await db.execute<{ stale: boolean }>(sql`
    select coalesce(least(max(finished_at) filter (where stage = 'insights:money' and status = 'ok'), max(finished_at) filter (where stage = 'insights:markets' and status = 'ok')) < max(finished_at) filter (where stage in ('apps', 'reviews') and status in ('ok', 'partial')), true) stale from job_runs`);
  return x?.stale ?? true;
}

/**
 * 有没有待办。每一项都数真正没做的事，不拿「上次什么时候跑过」猜：
 * 2026-12-24 的教训是云端每次重算赛道，本机都以为简报要改，整套步骤白跑一遍。
 * briefs 是重算赛道时按最新数字算出来要写的（noteBriefsDue）。
 */
export async function pendingWork(db: Db, cfg: Config) {
  const countries = `{${(cfg.countries as string[]).join(",")}}`;
  const [x] = await db.execute<{ unlabeled: number; undescribed: number; supply: number; briefs: number }>(sql`
    select (select count(*) from (${unlabeled(cfg)}) u)::int unlabeled,
           (select count(*) from (${undescribed}) u)::int undescribed,
           (select count(*) from (${supplyTargets(SUPPLY_TOP)}) t where exists (select 1 from unnest(${countries}::text[]) cc(cc)
              where not exists (select 1 from market_supply p where p.market_id = t.id and p.country = cc.cc and p.checked_on > current_date - ${REFRESH_DAYS}::int)))::int supply,
           coalesce((select case when value->>'version' = ${BRIEF_VERSION} then jsonb_array_length(value->'ids') end from insight_cache where key = ${BRIEFS_DUE}), 1)::int briefs`);
  return { stale: await newData(db), ...(x ?? { unlabeled: 0, undescribed: 0, supply: 0, briefs: 0 }), weekly: (await weeklyDue(db)) !== null };
}
export type Pending = Awaited<ReturnType<typeof pendingWork>>;

/** 这次跑哪些步骤；没有要做的是空。claude 用不了时，只剩它才能做的活不算待办，免得每 30 分钟白跑一遍 */
export function stepsFor(w: Pending, claude: boolean): string[] {
  const briefs = claude && w.briefs > 0;
  if (!w.stale && !w.unlabeled && !w.undescribed && !w.supply && !briefs && !w.weekly) return [];
  const data = w.stale || w.unlabeled > 0 || w.undescribed > 0;
  return [
    // 归类或数据变了，收入和赛道才要重算
    ...(data ? ["devs", "label", "money", "makers", "presence", "describe", "markets"] : []),
    ...(data || w.supply ? ["supply", "refile"] : []),
    ...(data || briefs ? ["briefs"] : []),
    "weekly", "health",
  ];
}

/**
 * 看门狗：每 30 秒检查一次；两次检查间隔超过 2 分钟说明电脑睡过，这段时间不算。
 * 醒着的时间累计 25 分钟没有任何进展（日志）才退出。
 */
export function startWatchdog() {
  const TICK = 30_000;
  let prev = Date.now();
  let idle = 0; // 自上次进展以来醒着的毫秒数
  onProgress(() => { idle = 0; });
  const t = setInterval(() => {
    const now = Date.now();
    const gap = now - prev;
    prev = now;
    if (gap > 4 * TICK) { log("auto", `电脑休眠了约 ${Math.round(gap / 60_000)} 分钟，醒来继续`); return; }
    idle += gap;
    if (idle > STALL_MS) {
      log("auto", `醒着的 ${STALL_MS / 60_000} 分钟内没有任何进展，判定卡住，退出；下次触发会接着做`);
      recordOutcome(false, "运行卡住");
      process.exit(2); // exit 时会结束子进程（providers.ts）
    }
  }, TICK);
  t.unref();
}

const NOTIFY_AFTER = 3;

/**
 * 连续失败计数：偶尔一次中断（比如合盖断网）不打扰，连续 3 次才通知；
 * 通知过失败之后，第一次跑通再通知一次恢复，免得还要自己去查好了没有
 */
export function nextFailures(prev: number, ok: boolean, message: string): { n: number; notice: string | null } {
  if (ok) return { n: 0, notice: prev >= NOTIFY_AFTER ? `自动分析恢复正常（之前连续失败 ${prev} 次）` : null };
  const n = prev + 1;
  return { n, notice: n === NOTIFY_AFTER ? `自动分析连续 ${NOTIFY_AFTER} 次失败：${message.slice(0, 120)}。日志在 ~/Library/Logs/app-radar/insights.log` : null };
}

export function recordOutcome(ok: boolean, message: string) {
  const prev = existsSync(FAIL_FILE) ? Number(readFileSync(FAIL_FILE, "utf8")) || 0 : 0;
  const { n, notice } = nextFailures(prev, ok, message);
  writeFileSync(FAIL_FILE, String(n));
  if (notice) notify(notice);
}
