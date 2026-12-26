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
    // 商店页才有的字段（store 阶段：追踪名单每天抓，赛道里要比价格的每周抓）：副标题、「App 内购买项目」（最多 10 个）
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
    reviewedAt: ts("reviewed_at").notNull(),
    lang: text("lang"), // 本地规则检测：zh / ja / other / unknown；页面靠它让翻译插件跳过中文
    fetchedAt: ts("fetched_at").notNull(),
  },
  (t) => [index("reviews_app_time_idx").on(t.appId, t.country, t.reviewedAt.desc())],
);

/** 每个 App 的评论采集状态：判断是否需要回填 */
export const reviewCrawlState = pgTable(
  "review_crawl_state",
  {
    appId: id64("app_id").notNull(),
    country: text("country").notNull(),
    firstCrawledAt: ts("first_crawled_at").notNull(),
    lastCrawledAt: ts("last_crawled_at").notNull(),
    backfilledAt: ts("backfilled_at"), // 为空 = 还没回填
  },
  (t) => [primaryKey({ columns: [t.appId, t.country] })],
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

/** 每周摘要（insights 的 weekly 步骤）：周一生成，发本机通知和邮件；这里留底，也用来判断这周发过没有 */
export const digests = pgTable("digests", {
  weekStart: date("week_start").primaryKey(),
  lead: text("lead").notNull(),
  stats: jsonb("stats").notNull(),
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  createdAt: ts("created_at").notNull(),
  emailedAt: ts("emailed_at"),
  notifiedAt: ts("notified_at"),
});

/** 流水线算好、只有一份的结果：收入折算的参数（money-model）、7 天的变化（market-changes）、要写的简报（briefs-due）、复查归类问过的（refile） */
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

/**
 * 你收藏的 App（网站上点「收藏」），用于以后只看这些。同一个 App 在各国是同一个，按 app_id 收藏；
 * country 记下收藏时看的是哪个国家的数据。由网站的写入账号读写。
 */
export const favorites = pgTable("favorites", {
  appId: id64("app_id").primaryKey(),
  country: text("country").notNull(),
  note: text("note"),
  email: text("email"),
  createdAt: ts("created_at").notNull(),
  updatedAt: ts("updated_at").notNull(),
});

/** 你收藏的评论（App 详情页的评论），作为证据留着回看 */
export const favoriteReviews = pgTable("favorite_reviews", {
  reviewId: text("review_id").primaryKey(),
  note: text("note"),
  email: text("email"),
  createdAt: ts("created_at").notNull(),
  updatedAt: ts("updated_at").notNull(),
});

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
