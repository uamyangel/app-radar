import { sql } from "drizzle-orm";
import {
  bigint, bigserial, boolean, date, index, integer, jsonb, numeric, pgTable, primaryKey, smallint, text, timestamp, uniqueIndex,
} from "drizzle-orm/pg-core";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const id64 = (name: string) => bigint(name, { mode: "number" }); // App Store ID < 2^53，number 安全

/** App 信息，按国家区分 */
export const apps = pgTable(
  "apps",
  {
    appId: id64("app_id").notNull(),
    country: text("country").notNull(),
    name: text("name").notNull(),
    developer: text("developer"),
    developerId: id64("developer_id"),
    primaryGenreId: integer("primary_genre_id"),
    genreIds: integer("genre_ids").array(),
    price: numeric("price", { precision: 10, scale: 2, mode: "number" }),
    currency: text("currency"),
    ratingAvg: numeric("rating_avg", { precision: 3, scale: 2, mode: "number" }),
    ratingCount: integer("rating_count"),
    version: text("version"),
    releaseDate: ts("release_date"),
    versionDate: ts("version_date"),
    releaseNotes: text("release_notes"),
    description: text("description"),
    iconUrl: text("icon_url"),
    storeUrl: text("store_url"),
    bundleId: text("bundle_id"),
    screenshotUrls: text("screenshot_urls").array(), // iPhone 截图，没有时用 iPad 的；图片由浏览器直接从 Apple CDN 加载
    // 商店页才有的字段（store 阶段，只抓机会事件、卡片里的老大和追踪名单的 App）：副标题、「App 内购买项目」（最多 10 个）
    subtitle: text("subtitle"),
    iap: jsonb("iap").$type<{ name: string; price: number; priceText: string }[]>(),
    storeCheckedOn: date("store_checked_on"),
    firstSeen: date("first_seen").notNull(),
    updatedAt: ts("updated_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.appId, t.country] })],
);

/** 榜单快照：一行 = 某天某国家某品类某榜单的完整排名 */
export const chartSnapshots = pgTable(
  "chart_snapshots",
  {
    snapshotDate: date("snapshot_date").notNull(),
    country: text("country").notNull(),
    genreId: integer("genre_id").notNull(), // 0 = 总榜
    chartType: text("chart_type").notNull(), // free / paid / grossing
    appIds: bigint("app_ids", { mode: "number" }).array().notNull(), // 按排名顺序
    source: text("source").notNull(), // legacy / marketing
    fetchedAt: ts("fetched_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.snapshotDate, t.country, t.genreId, t.chartType] })],
);

export const appRatingDaily = pgTable(
  "app_rating_daily",
  {
    appId: id64("app_id").notNull(),
    country: text("country").notNull(),
    snapshotDate: date("snapshot_date").notNull(),
    ratingAvg: numeric("rating_avg", { precision: 3, scale: 2, mode: "number" }),
    ratingCount: integer("rating_count"),
  },
  (t) => [primaryKey({ columns: [t.appId, t.country, t.snapshotDate] })],
);

export const reviews = pgTable(
  "reviews",
  {
    reviewId: text("review_id").primaryKey(),
    appId: id64("app_id").notNull(),
    country: text("country").notNull(),
    rating: smallint("rating").notNull(),
    title: text("title"),
    content: text("content").notNull(),
    author: text("author"),
    appVersion: text("app_version"), // web 来源没有版本
    voteSum: integer("vote_sum"),
    voteCount: integer("vote_count"),
    reviewedAt: ts("reviewed_at").notNull(),
    source: text("source").notNull(), // rss / web
    lang: text("lang"), // 本地规则检测：zh / ja / other / unknown
    titleZh: text("title_zh"),
    contentZh: text("content_zh"),
    translatedAt: ts("translated_at"),
    // AI 归类：1–2 个 TOPICS 里的标签；1–3 星的评论另有一句中文要点
    topics: text("topics").array(),
    gist: text("gist"),
    classifiedAt: ts("classified_at"),
    fetchedAt: ts("fetched_at").notNull(),
  },
  (t) => [
    index("reviews_app_time_idx").on(t.appId, t.country, t.reviewedAt.desc()),
    index("reviews_country_rating_idx").on(t.country, t.rating),
    index("reviews_unclassified_idx").on(t.country, t.reviewedAt.desc()).where(sql`classified_at is null`),
  ],
);

/** 每个 App 的评论采集状态：判断是否需要回填、记录来源可用性 */
export const reviewCrawlState = pgTable(
  "review_crawl_state",
  {
    appId: id64("app_id").notNull(),
    country: text("country").notNull(),
    firstCrawledAt: ts("first_crawled_at").notNull(),
    lastCrawledAt: ts("last_crawled_at").notNull(),
    backfilledAt: ts("backfilled_at"), // 为空 = 还没回填
    lastSource: text("last_source"),
    lastFetched: integer("last_fetched"),
  },
  (t) => [primaryKey({ columns: [t.appId, t.country] })],
);

export const appSummaries = pgTable(
  "app_summaries",
  {
    appId: id64("app_id").notNull(),
    country: text("country").notNull(),
    weekStart: date("week_start").notNull(),
    summary: jsonb("summary").notNull(),
    model: text("model").notNull(),
    createdAt: ts("created_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.appId, t.country, t.weekStart] })],
);

export const categoryBriefs = pgTable(
  "category_briefs",
  {
    country: text("country").notNull(),
    genreId: integer("genre_id").notNull(),
    weekStart: date("week_start").notNull(),
    brief: jsonb("brief").notNull(),
    model: text("model").notNull(),
    createdAt: ts("created_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.country, t.genreId, t.weekStart] })],
);

export const jobRuns = pgTable("job_runs", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  startedAt: ts("started_at").notNull(),
  finishedAt: ts("finished_at"),
  stage: text("stage").notNull(),
  status: text("status").notNull(), // running / ok / partial / failed
  stats: jsonb("stats"),
  errors: jsonb("errors"),
});

/** 开发者分类：从 config/developers.yaml 同步（source=manual），之后 AI 补充（source=ai），manual 优先 */
export const developers = pgTable("developers", {
  developerId: id64("developer_id").primaryKey(),
  name: text("name"),
  type: text("type").notNull(), // platform / brand / content / major / normal
  source: text("source").notNull(), // manual / ai
  /** 开发者名是不是个人的姓名（苹果的个人账号显示本人姓名）；没判断过是 null */
  person: boolean("person"),
  updatedAt: ts("updated_at").notNull(),
});

/** 掉出榜单的新人还在不在商店：没人付钱了和被下架是两回事（insights 的 presence 步骤写） */
export const storePresence = pgTable("store_presence", {
  appId: id64("app_id").notNull(),
  country: text("country").notNull(),
  alive: boolean("alive").notNull(),
  checkedOn: date("checked_on").notNull(),
  /** 第一次查到不在了的日期 */
  goneOn: date("gone_on"),
}, (t) => [primaryKey({ columns: [t.appId, t.country] })]);

/**
 * 版本历史：apps 表只存当前版本，这里每出现一个新版本记一行（2026-12-05 起，之前只有当时的当前版本）。
 * first_seen 是我们第一次看到它的日期（北京时间），version_date 是 Apple 给的发布时间。
 */
export const appVersions = pgTable(
  "app_versions",
  {
    appId: id64("app_id").notNull(),
    country: text("country").notNull(),
    version: text("version").notNull(),
    versionDate: ts("version_date"),
    releaseNotes: text("release_notes"),
    firstSeen: date("first_seen").notNull(),
  },
  (t) => [primaryKey({ columns: [t.appId, t.country, t.version] })],
);

/** 每天每个在榜 App 的市场信号（不需要 AI），用于「线索」页和榜单标签 */
export const appSignals = pgTable(
  "app_signals",
  {
    appId: id64("app_id").notNull(),
    country: text("country").notNull(),
    snapshotDate: date("snapshot_date").notNull(),
    devType: text("dev_type").notNull(),
    inScope: boolean("in_scope").notNull(), // 品类在白名单内，且开发者是 major / normal
    bestRank: integer("best_rank"),
    bestChart: text("best_chart"), // 例如 "6007:paid"
    onPaid: boolean("on_paid").notNull(),
    onGrossing: boolean("on_grossing").notNull(),
    daysSinceUpdate: integer("days_since_update"),
    ratingCount: integer("rating_count"),
    ratingVelocity: numeric("rating_velocity", { precision: 12, scale: 2, mode: "number" }), // 每天新增评分数
    rankDelta7d: integer("rank_delta_7d"), // 最好名次比 7 天内最早一天上升了多少（正数=上升）
    reviewN90d: integer("review_n_90d"),
    reviewAvg90d: numeric("review_avg_90d", { precision: 3, scale: 2, mode: "number" }),
    lowShare90d: numeric("low_share_90d", { precision: 4, scale: 3, mode: "number" }),
    genreReviewMedian: numeric("genre_review_median", { precision: 3, scale: 2, mode: "number" }),
    reviewAvg30d: numeric("review_avg_30d", { precision: 3, scale: 2, mode: "number" }),
    reviewAvgPrev: numeric("review_avg_prev", { precision: 3, scale: 2, mode: "number" }), // 31–90 天前
    suspicious: text("suspicious").array(), // 疑似刷分的原因
    tags: text("tags").array().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.appId, t.country, t.snapshotDate] }),
    index("app_signals_date_idx").on(t.snapshotDate, t.country),
  ],
);

// ───────── 机会发现（docs/insights-design.md 第 1、5 节）─────────

/** 每条评论是否已做过 AI 提取（只要有一行就不再重复处理，除非显式 --redo） */
export const reviewExtractions = pgTable(
  "review_extractions",
  {
    reviewId: text("review_id").primaryKey(),
    appId: id64("app_id").notNull(),
    country: text("country").notNull(),
    genreId: integer("genre_id"),
    status: text("status").notNull(), // ok：有提法；empty：没有具体诉求；irrelevant：与 App 无关；skipped：模型反复漏掉
    statementsN: integer("statements_n").notNull(),
    promptVersion: text("prompt_version").notNull(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    extractedAt: ts("extracted_at").notNull(),
  },
  (t) => [index("review_extractions_app_idx").on(t.appId, t.country)],
);

/** 提法：一条评论里的一个具体诉求，统一转写为简体中文短句 */
export const reviewStatements = pgTable(
  "review_statements",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    reviewId: text("review_id").notNull(),
    appId: id64("app_id").notNull(),
    country: text("country").notNull(),
    genreId: integer("genre_id").notNull(),
    rating: smallint("rating").notNull(),
    reviewedAt: ts("reviewed_at").notNull(),
    text: text("text").notNull(),
    kind: text("kind").notNull(),
    churn: boolean("churn").notNull(), // 表示要卸载、换掉、求替代
    pay: boolean("pay").notNull(), // 表示愿意付费、买断
    competitor: text("competitor"), // 提到的替代品名称
    needId: id64("need_id"), // 0 = 太空泛，归不进任何具体需求（不参与统计）
    assignedAt: ts("assigned_at"),
    createdAt: ts("created_at").notNull(),
  },
  (t) => [
    index("review_statements_unassigned_idx").on(t.genreId).where(sql`need_id is null`),
    index("review_statements_need_idx").on(t.needId, t.country),
    index("review_statements_review_idx").on(t.reviewId),
  ],
);

/**
 * 细分场景：品类下面按「用户要完成的事」再分一层，同一场景里的 App 互为替代品（经期追踪、卡路里记录、翻译…）。
 * App Store 的品类太粗（健康健美里同时有经期、冥想、血压、医保），用户的吐槽离开具体场景就没有意义，所以需求按场景归并。
 */
export const scenes = pgTable(
  "scenes",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    genreId: integer("genre_id").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    createdAt: ts("created_at").notNull(),
  },
  (t) => [index("scenes_genre_idx").on(t.genreId)],
);

/** 每个 App 属于哪个场景（按 App 的主要用途，一个 App 一个场景，不分国家） */
export const appScenes = pgTable("app_scenes", {
  appId: id64("app_id").primaryKey(),
  sceneId: id64("scene_id").notNull(),
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  labeledAt: ts("labeled_at").notNull(),
});

/** 需求目录：按场景建、不分国家；id 一旦生成不变，合并时 merged_into 指向保留的那个 */
export const needs = pgTable(
  "needs",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    genreId: integer("genre_id").notNull(),
    sceneId: id64("scene_id"), // 为空的是按品类归并的旧需求（已撤销）
    title: text("title").notNull(),
    description: text("description"),
    kind: text("kind").notNull(),
    // market：同一场景的用户共同的诉求，可能是机会；app：只对那一个 App 有意义（功能被删、某次改版、它自己的引导和设置），
    // 那个开发者自己修了就没了，别人做新产品接不住，不进机会
    scope: text("scope").notNull().default("market"),
    // 通用抱怨：任何 App 都可能被这样抱怨（太贵、广告、扣费不透明、崩溃、客服差、泛泛的功能少）。
    // 不出机会卡片，作为品类的「共性痛点」背景展示
    generic: boolean("generic").notNull().default(false),
    // 新设备 / 新系统适配：由现有 App 自己补上的事，降权、不进主列表（规则见 insights/generic.ts isAdaptation）
    adaptation: boolean("adaptation").notNull().default(false),
    object: text("object"), // 需求针对的具体对象（模型给出）；为空或是泛词则判为通用抱怨
    retired: boolean("retired").notNull().default(false), // 大杂烩需求撤销后为 true，提法重新归并
    mergedInto: id64("merged_into"),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    createdAt: ts("created_at").notNull(),
    updatedAt: ts("updated_at").notNull(),
  },
  (t) => [index("needs_genre_idx").on(t.genreId), index("needs_scene_idx").on(t.sceneId)],
);

/** 每个需求在每个国家的指标（程序计算，可随时重算） */
export const needMetrics = pgTable(
  "need_metrics",
  {
    needId: id64("need_id").notNull(),
    country: text("country").notNull(),
    computedOn: date("computed_on").notNull(),
    mentions: integer("mentions").notNull(), // 提到它的不同评论数
    apps: integer("apps").notNull(),
    developers: integer("developers").notNull(),
    weeksActive: integer("weeks_active").notNull(), // 近 12 周里有几周被提到
    churnN: integer("churn_n").notNull(),
    payN: integer("pay_n").notNull(),
    oneStarShare: numeric("one_star_share", { precision: 4, scale: 3, mode: "number" }),
    prevalenceLb: numeric("prevalence_lb", { precision: 4, scale: 3, mode: "number" }), // 承载 App 中浓度的 Wilson 下界最大值
    bestHostRank: integer("best_host_rank"),
    hostOnGrossing: boolean("host_on_grossing").notNull(),
    hostStale: boolean("host_stale").notNull(),
    hostWeak: boolean("host_weak").notNull(),
    allHostsMajor: boolean("all_hosts_major").notNull(),
    evidence: numeric("evidence", { precision: 4, scale: 3, mode: "number" }).notNull(),
    market: numeric("market", { precision: 4, scale: 3, mode: "number" }).notNull(),
    gap: numeric("gap", { precision: 4, scale: 3, mode: "number" }).notNull(),
    feasibility: numeric("feasibility", { precision: 4, scale: 3, mode: "number" }).notNull(),
    score: numeric("score", { precision: 6, scale: 4, mode: "number" }).notNull(),
    tier: text("tier").notNull(), // main：上主列表；watch：待观察（含降权的新设备适配类）；generic：通用抱怨（只作背景）；app：单个 App 自己的问题
    hostApps: jsonb("host_apps").notNull(), // [{appId, mentions, analyzed, bestRank, stale, reviewAvg}]
  },
  (t) => [primaryKey({ columns: [t.needId, t.country] }), index("need_metrics_rank_idx").on(t.country, t.tier, t.score)],
);

/** 机会卡片（AI 撰写）：证据变化明显时才重写 */
/**
 * 机会事件（docs/opportunity-method.md）：数据先找出「在哪里」，再由模型拆解成卡片。
 * kind = rising（起量且赚钱）或 paid_new（付费新品）。first_metrics 是触发时的数据，之后不改，复核时拿来对比；latest_metrics 每次找事件时更新。
 * status：watching（观察中）→ held（复核时还在涨）/ faded（复核时已停涨）；skip（旧的单事件卡片判断是噪声）。
 * opportunity_id：归到哪个机会（insights 的 group 步骤）；同一个 App 在几个国家的事件归到同一个机会。
 * card*：旧的单事件卡片（2026-12-06 前），机会卡片写在 opportunities。
 */
export const opportunityEvents = pgTable(
  "opportunity_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    kind: text("kind").notNull(),
    appId: id64("app_id").notNull(),
    country: text("country").notNull(),
    detectedOn: date("detected_on").notNull(),
    firstMetrics: jsonb("first_metrics").notNull(),
    latestOn: date("latest_on").notNull(),
    latestMetrics: jsonb("latest_metrics").notNull(),
    status: text("status").default("watching").notNull(),
    checks: jsonb("checks").default({}).notNull(), // { "30": {...}, "90": {...} }
    card: jsonb("card"),
    cardVersion: text("card_version"),
    cardProvider: text("card_provider"),
    cardModel: text("card_model"),
    cardAt: ts("card_at"),
    opportunityId: id64("opportunity_id"),
    // 事件第一次出现在卡片上时卡片给的结论（follow / watch / skip），之后不改：复核结果拿它来检验卡片的判断，
    // 不能用当前结论（卡片会重写，重写时模型已经看到了复核结果）
    firstVerdict: text("first_verdict"),
    // 按复核的同一标准算出的「今天的状态」（checks 步骤每天更新，触发满 7 天才算）：给本周页的复核成绩用，正式复核仍是第 30、90 天
    live: jsonb("live"),
  },
  (t) => [
    uniqueIndex("opportunity_events_key").on(t.kind, t.appId, t.country), index("opportunity_events_status_idx").on(t.status),
    index("opportunity_events_opp_idx").on(t.opportunityId),
  ],
);

/**
 * 机会：同一群用户、同一种产品形态的事件归成一个（跨 App、跨国家）。名字和说明由 group 步骤给出，之后不改。
 * 卡片由 oppcards 步骤写；card_events 是写卡片时的成员事件，成员变了就重写。
 */
export const opportunities = pgTable("opportunities", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  card: jsonb("card"),
  cardVersion: text("card_version"),
  cardEvents: bigint("card_events", { mode: "number" }).array(),
  cardProvider: text("card_provider"),
  cardModel: text("card_model"),
  cardAt: ts("card_at"),
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  createdAt: ts("created_at").notNull(),
  // 市场分母用的商店搜索词，按国家：{ us: [...], jp: [...], cn: [...] }（market 步骤由模型给出，之后不改）
  searchTerms: jsonb("search_terms").$type<Record<string, string[]>>(),
  /** regroup 步骤把它并进了哪个机会（成员已经挪过去；留着这一行方便追查和撤回） */
  mergedInto: id64("merged_into"),
  // 和你的关系（fit 步骤，模型判断）：noGo 落在哪个不做的领域（没有为 null），near 是否和你正在做的项目（竞品名单）同一群用户
  fit: jsonb("fit").$type<{ noGo: string | null; near: boolean; at: string }>(),
});

/**
 * 机会的每日序列（insights 的 trends 步骤，纯 SQL，每次整段重算）：成员 App 在这个国家当天的情况。
 * 名次只看各品类榜（不含总榜）；评分数取当天或之前最近一次的记录。
 */
export const opportunityDaily = pgTable(
  "opportunity_daily",
  {
    opportunityId: id64("opportunity_id").notNull(),
    country: text("country").notNull(),
    snapshotDate: date("snapshot_date").notNull(),
    apps: integer("apps").notNull(), // 这个国家有几个成员 App（以事件为准）
    onChart: integer("on_chart").notNull(), // 当天在任一品类榜上的成员数
    bestRank: integer("best_rank"),
    bestChart: text("best_chart"), // "6008:paid"
    paidBest: integer("paid_best"),
    grossingBest: integer("grossing_best"),
    paidGenre: integer("paid_genre"), // paid_best / grossing_best 是在哪个品类榜上（标名次时用，不能拿成员的主品类代替）
    grossingGenre: integer("grossing_genre"),
    ratings: integer("ratings"), // 成员评分数合计
    ratings7d: integer("ratings_7d"), // 成员近 7 天新增评分数合计（两头都有数据的成员才算）
    ratings7dMax: integer("ratings_7d_max"), // 其中最大的一个成员（和单个 App 的参照比时用它，不用合计）
    // 给出名次的那个成员（有畅销榜名次的取畅销榜最好的，否则付费榜最好的）：量按它算，不拿别的成员的量撑
    leadApp: id64("lead_app"),
    leadRatings: integer("lead_ratings"),
    leadRatings7d: integer("lead_ratings_7d"),
  },
  (t) => [primaryKey({ columns: [t.opportunityId, t.country, t.snapshotDate] })],
);

/**
 * 市场分母（insights 的 market 步骤）：用商店搜索找出同类 App，数过去 12 个月有多少新进场、有几个跑出来。
 * 每个机会每国每周最多一行；只算和成员同主品类的结果（排除游戏）。
 */
export const opportunityMarkets = pgTable(
  "opportunity_markets",
  {
    opportunityId: id64("opportunity_id").notNull(),
    country: text("country").notNull(),
    checkedOn: date("checked_on").notNull(),
    terms: text("terms").array().notNull(),
    total: integer("total").notNull(), // 去重后的同类 App 数（搜索最多返回 200 个/词）
    new12m: integer("new_12m").notNull(), // 首发在过去 12 个月内
    new12m100: integer("new_12m_100").notNull(), // 其中评分数 ≥ 100
    new12m1000: integer("new_12m_1000").notNull(), // 其中评分数 ≥ 1000
    paid: integer("paid").notNull(), // 买断收费的个数
    // 评分最多的几个（老大们）和过去 12 个月跑出来的新 App：[{ appId, name, released, ratings, price, currency }]
    top: jsonb("top").notNull(),
    winners: jsonb("winners").notNull(),
    // { capped: 有词搜满 200 个，items: 搜索结果里过去 12 个月的新 App 和评分过 1000 的老 App（同主品类，最多 150 个） }
    candidates: jsonb("candidates"),
    // 模型判断其中哪些是同一类产品之后重算的分母（见 market.ts 的 relevanceOf）；为 null 表示还没判断
    relevance: jsonb("relevance"),
  },
  (t) => [primaryKey({ columns: [t.opportunityId, t.country, t.checkedOn] })],
);

/**
 * 机制（insights 的 mechanisms 步骤）：跨机会卡片归纳出的、能搬到别的场景的做法。每次整批重建，built_on 相同的是同一批。
 * bias：这条规律有多少是筛选方式造成的（比如付费新品事件按付费榜选，买断就会多）。
 */
export const mechanisms = pgTable("mechanisms", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  builtOn: date("built_on").notNull(),
  rank: integer("rank").notNull(),
  name: text("name").notNull(),
  summary: text("summary").notNull(),
  borrow: text("borrow").notNull(),
  bias: text("bias"),
  opportunityIds: bigint("opportunity_ids", { mode: "number" }).array().notNull(),
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  createdAt: ts("created_at").notNull(),
});

/** 每周摘要（insights 的 digest 步骤）：周一生成一句导语，发邮件和本机通知；页面内容由接口按数据现算 */
export const digests = pgTable("digests", {
  weekStart: date("week_start").primaryKey(),
  lead: text("lead").notNull(),
  stats: jsonb("stats").notNull(),
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  createdAt: ts("created_at").notNull(),
  emailedAt: ts("emailed_at"),
  notifiedAt: ts("notified_at"),
  // 竞品结论（Sonnet）：[{ text, appIds }]
  rivals: jsonb("rivals"),
  // 先看每一个怎么下手（Sonnet）：{ 机会 id: { entry 从哪切, action 这周做什么, give_up 放弃条件, conflict 卡片和依据冲突的地方 } }
  topNotes: jsonb("top_notes"),
});

/** 算得慢、每天只变一次的结果（复核成绩的对照组要扫约 15 秒），由流水线算好存在这里，网页直接读 */
export const insightCache = pgTable("insight_cache", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  computedAt: ts("computed_at").notNull(),
});

/** 本机通知去重：同一件事只推一次（竞品冲进前 10、改收费方式） */
export const alertsSent = pgTable("alerts_sent", {
  key: text("key").primaryKey(),
  text: text("text").notNull(),
  sentAt: ts("sent_at").notNull(),
});

/** 品类规模参照：每国每品类，畅销榜和付费榜各名次段的 App 近 7 天新增评分中位数（只留最新一天） */
export const categoryScale = pgTable(
  "category_scale",
  {
    country: text("country").notNull(),
    genreId: integer("genre_id").notNull(),
    snapshotDate: date("snapshot_date").notNull(),
    grossing10: integer("grossing_10"), // 畅销榜前 10
    grossing50: integer("grossing_50"), // 畅销榜 11–50
    grossing100: integer("grossing_100"), // 畅销榜 51–100
    paid10: integer("paid_10"), // 付费榜前 10
    paid50: integer("paid_50"), // 付费榜 11–50
    /** 畅销榜第 1–100 名各自的近 7 天新增评分（下标 0 是第 1 名，缺数据为 null），把机会的量换算成「相当于第几名」 */
    grossingCurve: integer("grossing_curve").array(),
    /** 近 7 天平均：本品类畅销榜有几个 App 同时在本国总畅销榜前 100（总榜含游戏）。0 说明整个品类的头部都进不了总榜前 100，品类小 */
    overallTop100: integer("overall_top100"),
  },
  (t) => [primaryKey({ columns: [t.country, t.genreId] })],
);

/** 商店页字段的变化历史（副标题、内购、价格）：第一次抓到和每次变化各记一行。这些历史以后补不回来 */
export const appStoreChanges = pgTable(
  "app_store_changes",
  {
    appId: id64("app_id").notNull(),
    country: text("country").notNull(),
    seenOn: date("seen_on").notNull(),
    subtitle: text("subtitle"),
    iap: jsonb("iap"),
    price: numeric("price", { precision: 10, scale: 2, mode: "number" }),
  },
  (t) => [primaryKey({ columns: [t.appId, t.country, t.seenOn] })],
);

/** 你对机会卡片的标注：有用 / 没用和原因，同时记下标注时卡片给的结论 */
export const opportunityFeedback = pgTable("opportunity_feedback", {
  opportunityId: id64("opportunity_id").primaryKey(),
  verdict: text("verdict").notNull(), // up：有用；down：没用
  note: text("note"),
  cardVerdict: text("card_verdict"),
  email: text("email"),
  createdAt: ts("created_at").notNull(),
  updatedAt: ts("updated_at").notNull(),
});

/**
 * 你对旧的单事件卡片的判断（2026-12-06 前；之后标在机会卡片上，见 opportunity_feedback）。
 * card_verdict 记下标注时卡片给的结论，对比两者就知道模型哪一档判得准。由网站的写入账号读写。
 */
export const eventFeedback = pgTable("event_feedback", {
  eventId: id64("event_id").primaryKey(),
  verdict: text("verdict").notNull(), // up：有用；down：没用
  note: text("note"),
  cardVerdict: text("card_verdict"),
  email: text("email"),
  createdAt: ts("created_at").notNull(),
  updatedAt: ts("updated_at").notNull(),
});

export const opportunityCards = pgTable(
  "opportunity_cards",
  {
    needId: id64("need_id").notNull(),
    country: text("country").notNull(),
    card: jsonb("card").notNull(),
    evidenceMentions: integer("evidence_mentions").notNull(), // 写卡片时的提及数，用来判断要不要重写
    promptVersion: text("prompt_version").notNull(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    createdAt: ts("created_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.needId, t.country] })],
);

/**
 * 你对机会的反馈（网站上标「有价值 / 没价值」）。网站用单独的账号写入，这个账号只能读写这一张表。
 * metrics_snapshot 记下标注时的四个分项，用来分析哪个分项和你的判断最相关，据此调整权重。
 */
export const feedback = pgTable(
  "feedback",
  {
    needId: id64("need_id").notNull(),
    country: text("country").notNull(),
    verdict: text("verdict").notNull(), // up：有价值；down：没价值
    note: text("note"),
    metricsSnapshot: jsonb("metrics_snapshot"),
    email: text("email"), // Cloudflare Access 登录邮箱
    createdAt: ts("created_at").notNull(),
    updatedAt: ts("updated_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.needId, t.country] })],
);

/**
 * 你收藏的 App（网站上点「收藏」），用于以后只看这些。同一个 App 在各国是同一个，按 app_id 收藏；
 * country 记下收藏时看的是哪个国家的数据。和 feedback 一样由网站的写入账号读写。
 */
export const favorites = pgTable("favorites", {
  appId: id64("app_id").primaryKey(),
  country: text("country").notNull(),
  note: text("note"),
  email: text("email"),
  createdAt: ts("created_at").notNull(),
  updatedAt: ts("updated_at").notNull(),
});

/** 你收藏的评论（App 详情页的评论、需求页的原话），作为证据留着回看 */
export const favoriteReviews = pgTable("favorite_reviews", {
  reviewId: text("review_id").primaryKey(),
  note: text("note"),
  email: text("email"),
  createdAt: ts("created_at").notNull(),
  updatedAt: ts("updated_at").notNull(),
});

/**
 * 看过的卡片：在屏幕上停留 5 秒以上，或点开了详情。手机和电脑共用。
 * kind：need（机会，key = 需求id:国家）、lead（线索，key = AppID:国家）、quote（需求页原话，key = 评论 id）。
 * ver：看的时候的版本（机会卡片的生成时间），卡片重写后版本不同，显示为「有更新」。
 */
export const seen = pgTable(
  "seen",
  {
    kind: text("kind").notNull(),
    key: text("key").notNull(),
    ver: text("ver"),
    seenAt: ts("seen_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.kind, t.key] })],
);

/* ───────── 赛道（2026-12-23 起，docs/market-method.md）───────── */

/** 赛道目录：用户会在它们之间二选一的一组 App。跨品类、跨国家只有一份 */
export const markets = pgTable("markets", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  name: text("name").notNull(),
  kind: text("kind").notNull(), // consumer；company：企业给自己客户用的附属 App；developer、religion：你不做的领域；content：靠版权内容或人际网络的平台，小团队照做不了；other：兜底的「其他」
  description: text("description"),
  aliases: text("aliases"), // 英文、日文里怎么搜它，空格隔开；只给搜索用。null 是还没写过
  local: boolean("local"), // 各国各一套、搬不过去的（考试、报税、彩票）：不进「别国做成了，这里还没有」
  mergedInto: id64("merged_into"),
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  createdAt: ts("created_at").notNull(),
}, (t) => [uniqueIndex("markets_name_idx").on(t.name)]);

/** App 属于哪个赛道：钱只算在主赛道（market_id）里；second_id 是它同时也在做的另一个赛道，只用来列名单 */
export const appMarkets = pgTable("app_markets", {
  appId: id64("app_id").primaryKey(),
  marketId: id64("market_id").notNull(),
  secondId: id64("second_id"),
  brand: text("brand"), // 用户平时怎么叫它；商店里的全名常常堆满关键词
  about: text("about"), // 一句中文：给谁、做什么
  describedAt: ts("described_at"),
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  labeledAt: ts("labeled_at").notNull(),
}, (t) => [index("app_markets_market_idx").on(t.marketId)]);

/** 每个 App 每国的月收入估算（money 步骤每天整表重算；怎么算见 packages/shared/src/money.ts） */
export const appMoney = pgTable("app_money", {
  appId: id64("app_id").notNull(),
  country: text("country").notNull(),
  genreId: integer("genre_id").notNull(), // 在哪个品类畅销榜上
  usd: integer("usd").notNull(), // 近 7 天折算的月收入（美元，Apple 抽成前），全站只用这个数；7 天都没上榜是 0
  usd30: integer("usd_30").notNull(), // 近 30 天的平均：只用来判断开发者有没有别的大收入产品，不上页面
  usdPrev: integer("usd_prev"), // 21–28 天前那 7 天；那时一天都没上榜为 null
  rank: integer("rank"), // 最新一天的品类畅销榜名次，不在榜为 null
  paidRank: integer("paid_rank"), // 最新一天的品类付费榜名次；只在它不在畅销榜、收入靠付费榜估的时候才有
  bestRank: integer("best_rank"), // 近 30 天畅销榜最好名次；没上过畅销榜（只在付费榜）为 null
  days: integer("days").notNull(), // 近 30 天看得见收入的天数：在畅销榜，或者在付费榜
  firstOn: date("first_on").notNull(), // 我们第一次看见它的收入（采集从 2026-11-20 开始）
  lastOn: date("last_on").notNull(), // 最近一次看见
  floor: integer("floor").notNull().default(0), // 它那个品类的畅销榜第 100 名一个月多少：赚得比这少的，畅销榜上看不到
  released: date("released"), // 三国里最早的上架日
  newcomer: boolean("newcomer").notNull(), // 一年内上架，而且开发者没有别的老产品在赚大钱
  series: integer("series").array().notNull(), // 每天的月化收入，最后一个是 as_of 当天，往前 35 天；那天没采到为 -1
  seen: boolean("seen").array().notNull(), // 对应 series：那天看得见收入是 true；false 的日子，收入是补出来的（或者是 0）
  asOf: date("as_of").notNull(),
}, (t) => [primaryKey({ columns: [t.appId, t.country] })]);

/** 赛道的数（markets 步骤每天整表重算）：一行一个赛道，网页直接读，不现算 */
export const marketStats = pgTable("market_stats", {
  marketId: id64("market_id").primaryKey(),
  asOf: date("as_of").notNull(),
  data: jsonb("data").notNull(),
  computedAt: ts("computed_at").notNull(),
});

/** 赛道供给：商店搜索里过去 12 个月上架了多少同类 App（算新人做成的比例要用的分母） */
export const marketSupply = pgTable("market_supply", {
  marketId: id64("market_id").notNull(),
  country: text("country").notNull(),
  checkedOn: date("checked_on").notNull(),
  terms: text("terms").array().notNull(),
  data: jsonb("data").notNull(),
}, (t) => [primaryKey({ columns: [t.marketId, t.country] })]);

/** 赛道简报：模型读榜单数字、商店页和评论原文写的判断材料 */
export const marketBriefs = pgTable("market_briefs", {
  marketId: id64("market_id").primaryKey(),
  version: text("version").notNull(),
  brief: jsonb("brief").notNull(),
  basis: jsonb("basis").notNull(), // 写的时候用到的数和成员，用来判断要不要重写
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  createdAt: ts("created_at").notNull(),
});

/** 你对赛道的标记：关注 / 不做，加一句理由。由网站的写入账号读写 */
export const marketMarks = pgTable("market_marks", {
  marketId: id64("market_id").primaryKey(),
  mark: text("mark").notNull(), // follow：关注；drop：不做
  note: text("note"),
  email: text("email"),
  createdAt: ts("created_at").notNull(),
  updatedAt: ts("updated_at").notNull(),
});
