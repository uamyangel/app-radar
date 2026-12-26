import { detectLang, reviewCrawlState, reviews, type Country } from "@app-radar/shared";
import { EARN } from "@app-radar/shared/markets";
import { inArray, sql } from "@app-radar/shared/orm";
import { parseWebReviews, WEB_HEADERS, webReviewsUrl, type ReviewItem } from "../apple.ts";
import { Job, log, type Ctx } from "../context.ts";
import { fullHistoryIds, loadSnapshots, watchIds } from "./apps.ts";
import { appFilters, decide, onRotation, pgIntArray, rankedScope, reviewLists, syncDevelopers } from "./scope.ts";

/** fullHistory：追踪名单里标了 full_history，回填时翻完全部历史评论 */
type Task = { cc: Country; appId: number; backfill: boolean; seenBefore: boolean; fullHistory: boolean };
type Stats = {
  apps: number; watched: number; long_tail: number; games_skipped: number; backfill: number;
  apps_done: number; no_reviews: number; failed_apps: number; requests: number; retries: number;
  fetched: number; new: number; updated: number; stopped_by_deadline: boolean;
};

/**
 * 评论阶段：apps.apple.com 网页接口按时间倒序翻页，遇到已入库的评论就停（增量）。
 * 抓哪些见 buildTasks。App 第一次进入范围时回填，最多翻 max_pages 页，每个国家每天最多 backfill_daily_cap 个；
 * 追踪名单里标了 full_history 的不设页数上限，翻到没有下一页为止。
 */
export async function runReviews(ctx: Ctx) {
  const job = await new Job(ctx, "reviews").start();
  const s: Stats = {
    apps: 0, watched: 0, long_tail: 0, games_skipped: 0, backfill: 0,
    apps_done: 0, no_reviews: 0, failed_apps: 0, requests: 0, retries: 0,
    fetched: 0, new: 0, updated: 0, stopped_by_deadline: false,
  };
  ctx.http.setHostInterval("apps.apple.com", ctx.cfg.reviews.web_min_interval_ms);
  await syncDevelopers(ctx);

  const snaps = await loadSnapshots(ctx), noCharts = !ctx.ids && snaps.length === 0;
  if (noCharts) job.error("当天没有榜单快照，只能抓追踪名单");
  const all = await buildTasks(ctx, s, snaps);
  const tasks = ctx.limit ? all.slice(0, ctx.limit) : all;
  s.apps = tasks.length;
  s.backfill = tasks.filter((t) => t.backfill).length;
  log("reviews", `范围内 ${tasks.length} 个 App（追踪名单 ${s.watched}，长尾 ${s.long_tail}，排除游戏 ${s.games_skipped}），其中回填 ${s.backfill} 个`);

  for (const [i, t] of tasks.entries()) {
    if (Date.now() > ctx.deadline) { s.stopped_by_deadline = true; break; }
    const items = await fetchWeb(ctx, t, s, job);
    s.fetched += items.length;
    const r = await saveReviews(ctx, t, items);
    s.new += r.inserted;
    s.updated += r.updated;
    await markCrawled(ctx, t);
    s.apps_done++;
    if ((i + 1) % 100 === 0) log("reviews", `进度 ${i + 1}/${tasks.length}，新评论 ${s.new}，请求 ${s.requests}（重试 ${s.retries}），失败 ${s.failed_apps}`);
  }

  job.stats = s;
  if (s.stopped_by_deadline) job.error(`超过时间上限，${tasks.length - s.apps_done} 个 App 未处理`);
  // 大面积失败时明确告警（可能被限流或接口变更）
  if (s.apps_done >= 20 && s.failed_apps / s.apps_done > 0.3) job.error(`WEB_REVIEWS_DEGRADED：网页评论接口 ${s.failed_apps}/${s.apps_done} 个 App 失败`);
  return job.finish(noCharts ? "failed" : undefined); // 记失败，榜单补上以后评论会跟着重抓
}

/** 翻页直到遇到已入库的评论、没有下一页或达到页数上限 */
export async function fetchWeb(ctx: Ctx, t: Task, s: Stats, job: Job): Promise<ReviewItem[]> {
  // dry-run 没有库可查已有评论，只抓 1 页。从没抓过、又没轮到回填的也只抓 1 页：库里没有它的评论，增量翻页停不下来，会一直翻到上限
  const full = ctx.db !== null && t.backfill && t.fullHistory;
  const maxPages = !ctx.db ? 1 : full ? Infinity : t.backfill || t.seenBefore ? ctx.cfg.reviews.max_pages : 1;
  const out: ReviewItem[] = [];
  // 没翻完（超时、第一页或中途失败）：已拿到的照常入库，但不记回填完成，下次从头再翻（入库按 ID 去重）
  const unfinished = (p: number) => {
    if (full) job.error(`${t.cc}/${t.appId} 全部历史评论停在第 ${p} 页，没翻完，下次重来`);
    t.backfill = false; // markCrawled 不写 backfilled_at
    return out;
  };
  for (let p = 0; p < maxPages; p++) {
    if (full && p > 0 && Date.now() > ctx.deadline) return unfinished(p);
    s.requests++;
    const r = await ctx.http.get(webReviewsUrl(t.cc, t.appId, p * 20), { headers: WEB_HEADERS, maxRetries: 3 });
    s.retries += r.attempts - 1; // 重试几乎都是 429
    if (r.status === 404 && p === 0) { s.no_reviews++; return out; } // 实测是还没有评论的新 App，不算错误
    let page: { items: ReviewItem[]; hasNext: boolean };
    try {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      page = parseWebReviews(r.text);
    } catch (e) {
      job.error(`${t.cc}/${t.appId} 网页评论 p${p} ${String(e).slice(0, 200)}`);
      if (p === 0) s.failed_apps++;
      return unfinished(p);
    }
    out.push(...page.items);
    if (!page.hasNext || page.items.length === 0) return out;
    // 回填不在已入库处停：多数 App 在轮到回填前已经抓过 1 页，第一页必然全是已入库的，停下就等于没回填
    if (!t.backfill && await anyKnown(ctx, page.items.map((x) => x.reviewId))) return out;
  }
  return out;
}

async function anyKnown(ctx: Ctx, ids: string[]): Promise<boolean> {
  if (!ctx.db || ids.length === 0) return false;
  const r = await ctx.db.select({ id: reviews.reviewId }).from(reviews).where(inArray(reviews.reviewId, ids)).limit(1);
  return r.length > 0;
}

/**
 * 在赚钱、还没回填过评论的新人。名次和品类圈出来的范围会漏掉它们：社交、购物、娱乐类不回填，名次靠后的要等长尾轮到；
 * 而「差评集中骂扣费」和简报都要看它们的评论。回填一次就从这里出去，之后照长尾的节奏抓
 */
async function earningIds(ctx: Ctx, cc: Country): Promise<number[]> {
  if (!ctx.db) return [];
  const rows = await ctx.db.execute<{ id: number }>(sql`
    select m.app_id::float8 id from app_money m join app_markets x on x.app_id = m.app_id join markets k on k.id = x.market_id
    where m.country = ${cc} and m.newcomer and m.usd >= ${EARN} and k.kind = 'consumer'
      and not exists (select 1 from review_crawl_state s where s.app_id = m.app_id and s.country = ${cc} and s.backfilled_at is not null)
    order by m.usd desc`);
  return rows.map((r) => r.id);
}

/**
 * 抓哪些（除了游戏）：
 *   追踪名单（config.yaml 的 watch）和刚开始赚钱的新人：不管排第几，每天都抓，排在最前，先占回填名额
 *   各榜前 top_n：每天，按最好名次排序
 *   长尾：当天在榜的其他 App，按 ID 轮转，每 long_tail_days 天轮到一次；放最后，时间不够时先截掉
 */
async function buildTasks(ctx: Ctx, s: Stats, snaps: Awaited<ReturnType<typeof loadSnapshots>>): Promise<Task[]> {
  const rc = ctx.cfg.reviews, genres = new Set(rc.backfill_genres);
  const scope = rankedScope(snaps, rc.top_n);
  const tasks: Task[] = [];

  for (const cc of ctx.countries) {
    const watched = new Set(watchIds(ctx.cfg, cc)), fullHistory = new Set(fullHistoryIds(ctx.cfg, cc));
    const first = new Set([...watched, ...(ctx.ids ?? (await earningIds(ctx, cc)))]);
    const { daily, tail } = ctx.ids ? { daily: ctx.ids, tail: [] } : reviewLists(
      [...first],
      scope.get(cc) ?? [],
      snaps.filter((x) => x.country === cc).flatMap((x) => x.appIds),
      (id) => onRotation(id, ctx.date, rc.long_tail_days),
    );
    const list = [...daily, ...tail];
    if (list.length === 0) continue;

    const filters = await appFilters(ctx, cc, list);
    const state = new Map(ctx.db ? (await ctx.db.execute<{ id: number; done: boolean }>(sql`
      select app_id::float8 id, backfilled_at is not null done from review_crawl_state where country = ${cc} and app_id = any(${pgIntArray(list)}::bigint[])`)).map((r) => [r.id, r.done]) : []);

    let budget = rc.backfill_daily_cap;
    for (const [i, appId] of list.entries()) {
      const d = decide(filters.get(appId) ?? { genre: null, devType: "normal" }, genres);
      if (d === "game") { s.games_skipped++; continue; }
      const backfill = ctx.db !== null && (d === "backfill" || first.has(appId)) && !state.get(appId) && budget > 0;
      if (backfill) budget--;
      if (i >= daily.length) s.long_tail++;
      if (watched.has(appId)) s.watched++;
      tasks.push({ cc, appId, backfill, seenBefore: state.has(appId), fullHistory: fullHistory.has(appId) });
    }
  }
  return tasks;
}

/** 按 review_id 去重入库；用户改过的评论更新内容 */
async function saveReviews(ctx: Ctx, t: Task, items: ReviewItem[]) {
  if (!ctx.db || items.length === 0) return { inserted: 0, updated: 0 };
  const now = new Date();
  // 翻页时有新评论进来，同一条会出现在相邻两页
  const rows = [...new Map(items.map((x) => [x.reviewId, x])).values()]
    .map((x) => ({ ...x, appId: t.appId, country: t.cc, fetchedAt: now, lang: detectLang(`${x.title ?? ""} ${x.content}`) }));
  // 一条语句最多 65,535 个参数，全部历史一次能有几千条，分批写
  const res: { inserted: boolean }[] = [];
  for (let i = 0; i < rows.length; i += 1000) {
    res.push(...await ctx.db
      .insert(reviews)
      .values(rows.slice(i, i + 1000))
      .onConflictDoUpdate({
        target: reviews.reviewId,
        set: { rating: sql`excluded.rating`, title: sql`excluded.title`, content: sql`excluded.content`, lang: sql`excluded.lang`, reviewedAt: sql`excluded.reviewed_at` },
        setWhere: sql`${reviews.content} is distinct from excluded.content or ${reviews.title} is distinct from excluded.title or ${reviews.rating} <> excluded.rating`,
      })
      .returning({ inserted: sql<boolean>`xmax = 0` }));
  }
  const inserted = res.filter((r) => r.inserted).length;
  return { inserted, updated: res.length - inserted };
}

async function markCrawled(ctx: Ctx, t: Task) {
  if (!ctx.db) return;
  const now = new Date();
  await ctx.db
    .insert(reviewCrawlState)
    .values({ appId: t.appId, country: t.cc, firstCrawledAt: now, lastCrawledAt: now, backfilledAt: t.backfill ? now : null })
    .onConflictDoUpdate({
      target: [reviewCrawlState.appId, reviewCrawlState.country],
      set: { lastCrawledAt: now, ...(t.backfill ? { backfilledAt: now } : {}) },
    });
}
