import { detectLang, reviewCrawlState, reviews, type Country } from "@app-radar/shared";
import { EARN } from "@app-radar/shared/markets";
import { and, eq, inArray, sql } from "@app-radar/shared/orm";
import {
  parseRssReviews, parseWebReviews, rssReviewsUrl, WEB_HEADERS, webReviewsUrl, type ReviewItem,
} from "../apple.ts";
import { Job, log, type Ctx } from "../context.ts";
import { rankedScope, reviewLists } from "./scope.ts";
import { fullHistoryIds, loadSnapshots, trackedIds, watchIds } from "./apps.ts";
import { appFilters, decide, onRotation, syncDevelopers } from "../insights.ts";

/**
 * analyze：在 AI 分析范围内（品类白名单 + 开发者为 major / normal）；longTail：榜单靠后的 App，按周轮转；
 * fullHistory：追踪名单里标了 full_history，回填时翻完全部历史评论
 */
type Task = { cc: Country; appId: number; backfill: boolean; seenBefore: boolean; analyze: boolean; longTail: boolean; fullHistory: boolean };
type Stats = {
  apps_in_scope: number; watched: number; games_skipped: number; fetch_only: number; long_tail: number; apps_done: number; backfill_tasks: number;
  web_requests: number; web_retries: number; web_failed_apps: number; web_404: number; stopped_at_known: number; hit_page_cap: number;
  rss_fallback_apps: number; rss_fallback_nonempty: number; web_dup_items: number; est_reviews_per_day: number;
  reviews_fetched: number; reviews_new: number; reviews_updated: number; stopped_by_deadline: boolean;
};

/**
 * 评论阶段。
 * 范围：追踪名单，加上总榜和核心品类前 top_n_core、次要品类前 top_n_secondary（去重），排除游戏。
 * 来源：apps.apple.com 网页接口按时间倒序翻页，遇到已入库的评论就停（增量）；
 *       网页接口失败时用 RSS 兜底（RSS 实测大面积返回空数据，见 docs/m0-report.md）。
 * 回填：App 首次进入范围时最多翻 backfill_pages 页，每个国家每天最多 backfill_daily_cap 个。
 *       追踪名单里标了 full_history 的不设页数上限，翻到没有下一页为止。
 */
export async function runReviews(ctx: Ctx) {
  const job = await new Job(ctx, "reviews").start();
  const rc = ctx.cfg.reviews;
  const s: Stats = {
    apps_in_scope: 0, watched: 0, games_skipped: 0, fetch_only: 0, long_tail: 0, apps_done: 0, backfill_tasks: 0,
    web_requests: 0, web_retries: 0, web_failed_apps: 0, web_404: 0, stopped_at_known: 0, hit_page_cap: 0,
    rss_fallback_apps: 0, rss_fallback_nonempty: 0, web_dup_items: 0, est_reviews_per_day: 0,
    reviews_fetched: 0, reviews_new: 0, reviews_updated: 0, stopped_by_deadline: false,
  };
  ctx.http.setHostInterval("apps.apple.com", rc.web_min_interval_ms);
  await syncDevelopers(ctx);

  const all = await buildTasks(ctx, s, job);
  const tasks = ctx.limit ? all.slice(0, ctx.limit) : all;
  s.apps_in_scope = tasks.length;
  s.backfill_tasks = tasks.filter((t) => t.backfill).length;
  log("reviews", `范围内 ${tasks.length} 个 App（追踪名单和机会 App ${s.watched}，长尾 ${s.long_tail}，只抓不分析 ${s.fetch_only}，排除游戏 ${s.games_skipped}），其中回填 ${s.backfill_tasks} 个`);

  for (const [i, t] of tasks.entries()) {
    if (Date.now() > ctx.deadline) { s.stopped_by_deadline = true; break; }
    const before404 = s.web_404;
    let items = await fetchWeb(ctx, t, s, job);
    let source: "web" | "rss" = "web";
    if (items === null) {
      if (s.web_404 === before404) s.web_failed_apps++; // 404 不计入失败
      items = rc.rss_fallback ? await fetchRss(ctx, t, s, job) : [];
      source = "rss";
    }
    s.reviews_fetched += items.length;
    const r = await saveReviews(ctx, t, items, source);
    s.reviews_new += r.inserted;
    s.reviews_updated += r.updated;
    await markCrawled(ctx, t, source, items.length);
    s.apps_done++;
    if ((i + 1) % 100 === 0) {
      log("reviews", `进度 ${i + 1}/${tasks.length}，新评论 ${s.reviews_new}，网页请求 ${s.web_requests}（重试 ${s.web_retries}），失败 ${s.web_failed_apps}`);
    }
  }

  s.est_reviews_per_day = Math.round(s.est_reviews_per_day);
  job.stats = s;
  if (s.stopped_by_deadline) job.error(`超过时间上限，${tasks.length - s.apps_done} 个 App 未处理`);
  // 网页接口大面积失败时明确告警（可能被限流或接口变更）
  if (s.apps_done >= 20 && s.web_failed_apps / s.apps_done > 0.3) {
    job.error(`WEB_REVIEWS_DEGRADED：网页评论接口 ${s.web_failed_apps}/${s.apps_done} 个 App 失败`);
  }
  return job.finish();
}

/** 网页接口：翻页直到遇到已入库的评论、没有下一页或达到页数上限。请求失败返回 null */
export async function fetchWeb(ctx: Ctx, t: Task, s: Stats, job: Job): Promise<ReviewItem[] | null> {
  const rc = ctx.cfg.reviews;
  // dry-run 没有库可查已有评论，按稳态（每天 1 页）估算
  // 从没抓过、又没轮到回填的 App 只抓 1 页：库里没有它的评论，增量翻页停不下来，会一直翻到上限
  const full = ctx.db !== null && t.backfill && t.fullHistory;
  const maxPages = !ctx.db ? 1
    : full ? Infinity
    : t.backfill ? Math.max(rc.backfill_pages, rc.max_pages_per_day)
    : t.seenBefore ? rc.max_pages_per_day : 1;
  const out: ReviewItem[] = [];
  const seen = new Set<string>();
  // 回填没翻完（超时、第一页或中途失败）：已拿到的照常入库，但不记回填完成，下次从头再翻（入库按 ID 去重）
  const unfinished = (p: number) => {
    if (full) job.error(`${t.cc}/${t.appId} 全部历史评论停在第 ${p} 页，没翻完，下次重来`);
    t.backfill = false; // markCrawled 不写 backfilled_at
    return out;
  };
  for (let p = 0; p < maxPages; p++) {
    if (full && p > 0 && Date.now() > ctx.deadline) return unfinished(p);
    s.web_requests++;
    const r = await ctx.http.get(webReviewsUrl(t.cc, t.appId, p * 20), { headers: WEB_HEADERS, maxRetries: 3 });
    s.web_retries += r.attempts - 1; // 重试几乎都是 429
    // 404：实测基本是还没有评论的新 App，不算错误；仍交给 RSS 兜底（实测偶尔能找回）
    if (r.status === 404 && p === 0) { s.web_404++; return null; }
    if (!r.ok) {
      job.error(`${t.cc}/${t.appId} 网页评论 p${p} HTTP ${r.status}`);
      unfinished(p);
      return p === 0 ? null : out; // 第一页就失败才算失败；后面的页失败保留已拿到的
    }
    let page: { items: ReviewItem[]; hasNext: boolean };
    try { page = parseWebReviews(r.text); } catch (e) {
      job.error(`${t.cc}/${t.appId} 网页评论解析失败：${String(e).slice(0, 200)}`);
      unfinished(p);
      return p === 0 ? null : out;
    }
    // 本地测试见过翻页返回重复条目，统计出来观察；入库时会按 ID 去重
    for (const x of page.items) { if (seen.has(x.reviewId)) s.web_dup_items++; else seen.add(x.reviewId); }
    if (p === 0) s.est_reviews_per_day += estimateDailyRate(page.items);
    out.push(...page.items);
    if (!page.hasNext || page.items.length === 0) return out;
    // 回填不在已入库处停：多数 App 在轮到回填前已经抓过 1 页，第一页必然全是已入库的，停下就等于没回填（入库按 ID 去重）
    if (!t.backfill && await anyKnown(ctx, page.items.map((x) => x.reviewId))) { s.stopped_at_known++; return out; }
  }
  if (maxPages > 1) s.hit_page_cap++;
  return out;
}

/**
 * 用第一页（最新 20 条）估算该 App 每天新增评论数：
 * 满页时按时间跨度推算，不满一页时说明评论很少，按最近 30 天的条数折算。
 */
function estimateDailyRate(items: ReviewItem[]): number {
  if (items.length === 0) return 0;
  const DAY = 86_400_000;
  const times = items.map((x) => x.reviewedAt.getTime());
  if (items.length < 20) return times.filter((t) => t > Date.now() - 30 * DAY).length / 30;
  const spanDays = Math.max((Date.now() - Math.min(...times)) / DAY, 1 / 24);
  return items.length / spanDays;
}

/** RSS 兜底：每页空不空是随机的（CDN 缓存），所以不因为某页为空就停 */
async function fetchRss(ctx: Ctx, t: Task, s: Stats, job: Job): Promise<ReviewItem[]> {
  s.rss_fallback_apps++;
  const out: ReviewItem[] = [];
  for (let p = 1; p <= 3; p++) {
    const r = await ctx.http.get(rssReviewsUrl(t.cc, t.appId, p));
    if (!r.ok) { job.error(`${t.cc}/${t.appId} RSS p${p} HTTP ${r.status}`); continue; }
    try { out.push(...parseRssReviews(r.text)); } catch (e) { job.error(`${t.cc}/${t.appId} RSS 解析失败：${String(e).slice(0, 200)}`); }
  }
  if (out.length) s.rss_fallback_nonempty++;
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
 * 评论采集范围（抓取和 AI 处理分开：除游戏外都抓，AI 只处理白名单内的）：
 *   每日：各榜前 top_n_core / top_n_secondary（按最好名次排序）
 *   长尾：当天在榜的其他 App，按 ID 轮转，每 long_tail_rotation_days 天轮到一次
 *   追踪名单（config.yaml 的 watch）和机会相关的 App（触发过事件的、卡片里的老大）：不管在不在榜、排第几，每天都抓，排在最前
 *   游戏不抓（SPEC 非目标）；回填名额只给 AI 分析范围内的 App、追踪名单和机会相关的 App
 * 2026-12-11 起每日范围从前 50 缩到前 20：机会卡片只用事件 App 和同场景 App 的评论，网页接口能翻到全部历史，
 * 需要时随时能补；省下的 apps.apple.com 限流额度给 store 阶段。
 */
async function buildTasks(ctx: Ctx, s: Stats, job: Job): Promise<Task[]> {
  const rc = ctx.cfg.reviews;
  const include = new Set(ctx.cfg.insights.include_genres);
  const scope = await rankedScope(ctx);
  const snaps = await loadSnapshots(ctx);
  if (snaps.length === 0) job.error("当天没有榜单快照，先跑 charts 阶段");
  const tasks: Task[] = [];

  for (const cc of ctx.countries) {
    // 追踪名单和机会相关的 App 在最前，每日范围按名次排序在后；长尾最后，时间不够时先截掉的是长尾
    const watched = new Set([...watchIds(ctx.cfg, cc), ...(await trackedIds(ctx, cc))]);
    const fullHistory = new Set(fullHistoryIds(ctx.cfg, cc));
    const earning = new Set(ctx.ids ?? (await earningIds(ctx, cc)));
    const { daily, tail } = ctx.ids ? { daily: ctx.ids, tail: [] } : reviewLists(
      [...watched, ...earning],
      (scope.get(cc) ?? []).map(([id]) => id),
      snaps.filter((x) => x.country === cc).flatMap((x) => x.appIds),
      (id) => onRotation(id, ctx.date, ctx.cfg.insights.long_tail_rotation_days),
    );
    const dailySet = new Set(daily);
    const list = [...daily, ...tail];
    if (list.length === 0) continue;

    const filters = await appFilters(ctx, cc, list);
    const backfilled = new Set<number>();
    const seen = new Set<number>();
    if (ctx.db) {
      for (let i = 0; i < list.length; i += 5000) {
        const chunk = list.slice(i, i + 5000);
        const st = await ctx.db.select({ id: reviewCrawlState.appId, b: reviewCrawlState.backfilledAt }).from(reviewCrawlState)
          .where(and(eq(reviewCrawlState.country, cc), inArray(reviewCrawlState.appId, chunk)));
        for (const r of st) { seen.add(r.id); if (r.b) backfilled.add(r.id); }
      }
    }

    let budget = rc.backfill_daily_cap;
    for (const appId of list) {
      const d = decide(filters.get(appId) ?? { genre: null, devType: "normal" }, include);
      if (d === "game") { s.games_skipped++; continue; }
      const analyze = d === "analyze";
      if (!analyze) s.fetch_only++; // 白名单外品类、品牌、内容、平台：照抓，AI 不处理
      const longTail = !dailySet.has(appId);
      // 追踪名单、机会相关的和刚开始赚钱的新人，不管在不在 AI 分析范围内都回填（排在最前，先占名额）
      const backfill = ctx.db !== null && (analyze || watched.has(appId) || earning.has(appId)) && !backfilled.has(appId) && budget > 0;
      if (backfill) budget--;
      if (longTail) s.long_tail++;
      if (watched.has(appId)) s.watched++;
      tasks.push({ cc, appId, backfill, seenBefore: seen.has(appId), analyze, longTail, fullHistory: fullHistory.has(appId) });
    }
  }
  return tasks;
}

/** 按 review_id 去重入库。已存在且内容被修改过的，更新内容并清空译文（等待重新翻译） */
async function saveReviews(ctx: Ctx, t: Task, items: ReviewItem[], source: "rss" | "web") {
  if (!ctx.db || items.length === 0) return { inserted: 0, updated: 0 };
  const seen = new Set<string>();
  const now = new Date();
  const rows = items
    .filter((x) => (seen.has(x.reviewId) ? false : (seen.add(x.reviewId), true)))
    .map((x) => ({ ...x, appId: t.appId, country: t.cc, source, fetchedAt: now, lang: detectLang(`${x.title ?? ""} ${x.content}`) }));
  // 一条语句最多 65,535 个参数，全部历史一次能有几千条，分批写
  const res: { inserted: boolean }[] = [];
  for (let i = 0; i < rows.length; i += 1000) {
    res.push(...await ctx.db
      .insert(reviews)
      .values(rows.slice(i, i + 1000))
      .onConflictDoUpdate({
        target: reviews.reviewId,
        set: {
          rating: sql`excluded.rating`, title: sql`excluded.title`, content: sql`excluded.content`,
          lang: sql`excluded.lang`, reviewedAt: sql`excluded.reviewed_at`,
          // 网页来源没有版本号和有用数，不要用空值覆盖 RSS 拿到的
          appVersion: sql`coalesce(excluded.app_version, ${reviews.appVersion})`,
          titleZh: sql`null`, contentZh: sql`null`, translatedAt: sql`null`,
        },
        setWhere: sql`${reviews.content} is distinct from excluded.content or ${reviews.title} is distinct from excluded.title or ${reviews.rating} <> excluded.rating`,
      })
      .returning({ inserted: sql<boolean>`xmax = 0` }));
  }
  const inserted = res.filter((r) => r.inserted).length;
  return { inserted, updated: res.length - inserted };
}

async function markCrawled(ctx: Ctx, t: Task, source: string, fetched: number) {
  if (!ctx.db) return;
  const now = new Date();
  await ctx.db
    .insert(reviewCrawlState)
    .values({ appId: t.appId, country: t.cc, firstCrawledAt: now, lastCrawledAt: now, backfilledAt: t.backfill ? now : null, lastSource: source, lastFetched: fetched })
    .onConflictDoUpdate({
      target: [reviewCrawlState.appId, reviewCrawlState.country],
      set: { lastCrawledAt: now, lastSource: source, lastFetched: fetched, ...(t.backfill ? { backfilledAt: now } : {}) },
    });
}
