/**
 * 掉出榜单的新人还在不在商店（docs/market-method.md 第 5 节）：没人付钱了和被下架，对选方向是相反的结论，榜单上看起来一样。
 * 用 iTunes lookup 批量查，不调 AI。查不到就是在那个国家的商店里下架了；每天重查一次，重新上架的会改回来。
 */
import { storePresence } from "@app-radar/shared";
import type { Cc } from "@app-radar/shared/markets";
import { NEAR_DAYS } from "@app-radar/shared/markets";
import { sql } from "@app-radar/shared/orm";
import { lookupUrl, parseLookup } from "../apple.ts";
import { HttpClient } from "../http.ts";
import { log, recordStep, type RunCtx } from "./runner.ts";

/** 最高一天折成一个月不到这个数的不查：露过一面的小 App，下没下架都不说明问题 */
const PEAK = 1000;
const BATCH = 150;

export async function runPresence(ctx: RunCtx) {
  const started = new Date();
  const [t] = await ctx.db.execute<{ d: string }>(sql`select (now() at time zone 'Asia/Shanghai')::date::text d`);
  const today = t!.d;
  const rows = await ctx.db.execute<{ id: number; cc: Cc }>(sql`
    select m.app_id::float8 id, m.country cc from app_money m left join store_presence p on p.app_id = m.app_id and p.country = m.country
    where m.newcomer and m.last_on < m.as_of - ${NEAR_DAYS}::int and (select max(x) from unnest(m.series) x) >= ${PEAK} and (p.checked_on is null or p.checked_on < ${today}::date)`);
  const http = new HttpClient({ defaultIntervalMs: 3000, maxRetries: 3, timeoutMs: 30_000 }), s = { checked: 0, gone: 0, failed: 0 };
  for (const [cc, xs] of Map.groupBy(rows, (r) => r.cc)) for (let i = 0; i < xs.length; i += BATCH) {
    const ids = xs.slice(i, i + BATCH).map((x) => x.id);
    let on: Set<number>;
    try { const r = await http.get(lookupUrl(cc, ids)); if (!r.ok) throw new Error(`HTTP ${r.status}`); on = new Set(parseLookup(r.text).apps.map((a) => a.appId)); } catch (e) { s.failed += ids.length; log("presence", `${cc} 失败：${String(e).slice(0, 120)}`); continue; }
    // 一整批一个都没有，是接口出了问题，不是都下架了
    if (!on.size && ids.length >= 10) { s.failed += ids.length; continue; }
    await ctx.db.insert(storePresence).values(ids.map((id) => ({ appId: id, country: cc, alive: on.has(id), checkedOn: today, goneOn: on.has(id) ? null : today })))
      .onConflictDoUpdate({ target: [storePresence.appId, storePresence.country], set: { alive: sql`excluded.alive`, checkedOn: sql`excluded.checked_on`, goneOn: sql`case when excluded.alive then null else coalesce(store_presence.gone_on, excluded.gone_on) end` } });
    s.checked += ids.length; s.gone += ids.filter((id) => !on.has(id)).length;
  }
  log("presence", `查了 ${s.checked} 个掉出榜单的新人，${s.gone} 个已经下架${s.failed ? `，${s.failed} 个没查成` : ""}`);
  await recordStep(ctx, "presence", started, s, s.failed ? "partial" : "ok");
}
