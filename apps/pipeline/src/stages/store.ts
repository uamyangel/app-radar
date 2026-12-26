import { appStoreChanges, apps, GAMES_GENRE_ID, type Country } from "@app-radar/shared";
import { EARN } from "@app-radar/shared/markets";
import { and, eq, sql } from "@app-radar/shared/orm";
import { parseWebApp, WEB_HEADERS, webAppUrl, type StorePage } from "../apple.ts";
import { Job, log, type Ctx } from "../context.ts";
import { trackedIds, watchIds } from "./apps.ts";

/** 赛道页要比价格的 App：在赚钱的新人，加上新人赚得最多的 120 个赛道里每个赛道的前 5 名。价格不常变，每个 App 一周抓一次 */
const MARKETS = 120, PER_MARKET = 5, MARKET_EVERY_DAYS = 7, MARKET_PER_DAY = 250;
async function marketIds(ctx: Ctx, cc: Country): Promise<number[]> {
  if (!ctx.db) return [];
  const rows = await ctx.db.execute<{ id: number }>(sql`
    with top as (
      select s.market_id from market_stats s join markets k on k.id = s.market_id where k.kind = 'consumer'
      order by (s.data->'total'->>'newUsd')::float8 desc limit ${MARKETS}),
    ranked as (
      select m.app_id, m.usd, m.newcomer, coalesce(k.merged_into, k.id) in (select market_id from top) hot,
             row_number() over (partition by coalesce(k.merged_into, k.id) order by m.usd desc) rn
      from app_money m join app_markets x on x.app_id = m.app_id join markets k on k.id = x.market_id where m.country = ${cc})
    select r.app_id::float8 id from ranked r join apps a on a.app_id = r.app_id and a.country = ${cc}
    where ((r.newcomer and r.usd >= ${EARN}) or (r.hot and r.rn <= ${PER_MARKET}))
      and (a.store_checked_on is null or a.store_checked_on <= ${ctx.date}::date - ${MARKET_EVERY_DAYS}::int)
    order by a.store_checked_on nulls first, r.usd desc limit ${ctx.limit ?? MARKET_PER_DAY}`);
  return rows.map((r) => r.id);
}

/** 标定付费榜要用的：同时在付费榜和畅销榜上、还没查过有没有内购的。没有内购，畅销榜折出来的收入就全是下载费，能反推付费榜的名次一天卖多少份 */
const PAIRS_PER_DAY = 120;
async function pairIds(ctx: Ctx, cc: Country): Promise<number[]> {
  if (!ctx.db) return [];
  const rows = await ctx.db.execute<{ id: number }>(sql`
    with on_chart as (
      select c.chart_type t, u.id from chart_snapshots c, unnest(c.app_ids) u(id)
      where c.country = ${cc} and c.chart_type in ('paid', 'grossing') and c.genre_id > 0 and c.genre_id <> ${GAMES_GENRE_ID} and c.snapshot_date > ${ctx.date}::date - 35)
    select a.app_id::float8 id from (select id from on_chart group by id having count(distinct t) = 2) p join apps a on a.app_id = p.id and a.country = ${cc}
    where a.price > 0 and a.store_checked_on is null order by a.rating_count desc nulls last limit ${ctx.limit ?? PAIRS_PER_DAY}`);
  return rows.map((r) => r.id);
}

/**
 * 商店页阶段：机会相关的 App（事件 App、卡片里的老大）和追踪名单，每天抓一次商店页的副标题和内购价格表；赛道成员每周轮一遍；标定付费榜用的只抓一次。
 * 这是「变现」那一问的直接证据（周、年、终身各卖多少），也是以后补不回来的历史：定位和价格一变，就在 app_store_changes 记一行。
 * 和评论共用 apps.apple.com 的限流间隔；放在评论之前，评论阶段超时也不会挤掉它。今天已经抓过的跳过（可重复运行）。
 */
export async function runStore(ctx: Ctx) {
  const job = await new Job(ctx, "store").start();
  ctx.http.setHostInterval("apps.apple.com", ctx.cfg.reviews.web_min_interval_ms);
  const s = { apps: 0, fetched: 0, skipped_today: 0, not_found: 0, failed: 0, changed: 0, with_iap: 0 };
  for (const cc of ctx.countries) {
    const ids = ctx.ids ?? [...new Set([...watchIds(ctx.cfg, cc), ...(await trackedIds(ctx, cc)), ...(await pairIds(ctx, cc)), ...(await marketIds(ctx, cc))])];
    const done = ctx.db ? new Set((await ctx.db.execute<{ id: number }>(sql`
      select app_id::float8 id from apps where country = ${cc} and store_checked_on = ${ctx.date}::date`)).map((r) => r.id)) : new Set<number>();
    const todo = ids.filter((id) => !done.has(id)).slice(0, ctx.limit ?? Infinity);
    s.apps += ids.length;
    s.skipped_today += ids.length - todo.length;
    for (const id of todo) {
      if (Date.now() > ctx.deadline) { job.error("超过时间上限，提前结束"); break; }
      const r = await ctx.http.get(webAppUrl(cc, id), { headers: WEB_HEADERS, maxRetries: 3 });
      if (r.status === 404) { s.not_found++; await mark(ctx, cc, id, null); continue; }
      if (!r.ok) { s.failed++; job.error(`${cc}/${id} 商店页 HTTP ${r.status}`); continue; }
      let page: StorePage;
      try { page = parseWebApp(r.text); } catch (e) { s.failed++; job.error(`${cc}/${id} 商店页解析失败：${String(e).slice(0, 200)}`); continue; }
      s.fetched++;
      if (page.iap.length) s.with_iap++;
      if (await mark(ctx, cc, id, page)) s.changed++;
    }
    log("store", `${cc} 完成：${ids.length} 个 App（今天已抓 ${done.size}）`);
  }
  job.stats = s;
  return job.finish(s.fetched === 0 && s.apps - s.skipped_today > 0 && s.failed > 0 ? "failed" : undefined);
}

/** 写回 apps；和上一次记录比，副标题、内购或价格有变化（或第一次抓到）就记一行变化。返回是否有变化 */
async function mark(ctx: Ctx, cc: Country, appId: number, page: StorePage | null): Promise<boolean> {
  if (!ctx.db) return false;
  const db = ctx.db;
  if (!page) {
    await db.update(apps).set({ storeCheckedOn: ctx.date }).where(and(eq(apps.appId, appId), eq(apps.country, cc)));
    return false;
  }
  const [cur] = await db.select({ price: apps.price }).from(apps).where(and(eq(apps.appId, appId), eq(apps.country, cc)));
  await db.update(apps).set({ subtitle: page.subtitle, iap: page.iap, storeCheckedOn: ctx.date })
    .where(and(eq(apps.appId, appId), eq(apps.country, cc)));
  const [last] = await db.execute<{ subtitle: string | null; iap: unknown; price: number | null }>(sql`
    select subtitle, iap, price::float8 price from app_store_changes where app_id = ${appId} and country = ${cc} order by seen_on desc limit 1`);
  const price = cur?.price ?? null;
  const same = last && last.subtitle === page.subtitle && JSON.stringify(last.iap ?? []) === JSON.stringify(page.iap) && last.price === price;
  if (same) return false;
  await db.insert(appStoreChanges).values({ appId, country: cc, seenOn: ctx.date, subtitle: page.subtitle, iap: page.iap, price })
    .onConflictDoUpdate({
      target: [appStoreChanges.appId, appStoreChanges.country, appStoreChanges.seenOn],
      set: { subtitle: page.subtitle, iap: page.iap, price },
    });
  return true;
}
