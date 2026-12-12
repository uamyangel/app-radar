import type { Priority, Relevance } from "@app-radar/shared/priority";
/** API 响应类型，前端以 type-only 方式引用 */

export type MetaResp = {
  countries: { code: string; name: string }[];
  genres: { id: number; zh: string; en: string; tier: "all" | "core" | "secondary" }[];
  charts: { code: "free" | "paid" | "grossing"; name: string }[];
  dates: string[]; // 倒序
  lastRuns: { stage: string; status: string; finishedAt: string | null }[];
};

export type ChartRow = {
  rank: number;
  appId: number;
  name: string | null;
  developer: string | null;
  iconUrl: string | null;
  price: number | null;
  currency: string | null;
  ratingAvg: number | null;
  ratingCount: number | null;
  prevRank: number | null; // 昨天
  rank7d: number | null; // 7 天前
  worst7d: number | null; // 过去 7 天内最差名次；null = 过去 7 天没上过这个榜
  oneLiner: string | null;
  snippet: string | null; // 描述的第一句；AI 一句话简介生成前先用它让人知道是什么 App
  signalTags: string[] | null; // 市场信号标签（陈旧在榜、付费利基…），只对白名单内的 App
};
export type ChartsResp = { date: string | null; historyDays: number; rows: ChartRow[] };


export type AppSummary = {
  one_liner: string;
  positioning: string;
  loved: string[];
  complaints: { theme: string; share: string; example_review_ids: string[] }[];
  rating_trend: string;
  notable_changes: string;
  opportunity_hint: string;
};
export type AppBasic = { appId: number; country: string; name: string; developer: string | null; iconUrl: string | null };
export type AppResp = {
  /** 这个国家/地区有没有该 App 的数据；没有时用 other 显示名字，并列出有数据的国家 */
  availableIn: string[];
  other: AppBasic | null;
  app: null | {
    appId: number; country: string; name: string; developer: string | null; developerId: number | null;
    primaryGenreId: number | null; genreIds: number[] | null; price: number | null; currency: string | null;
    ratingAvg: number | null; ratingCount: number | null; version: string | null;
    releaseDate: string | null; versionDate: string | null; releaseNotes: string | null; description: string | null;
    iconUrl: string | null; storeUrl: string | null; firstSeen: string; screenshotUrls: string[] | null;
    /** 商店页才有：副标题、App 内购买项目（只抓机会相关的 App 和追踪名单） */
    subtitle: string | null; iap: Iap[] | null; storeCheckedOn: string | null;
  };
  summary: { weekStart: string; summary: AppSummary } | null;
  positions: { genreId: number; chartType: string; rank: number }[];
  positionsDate: string | null;
  reviewCounts: Record<string, number>; // "1".."5" -> 条数
  /** 近 30 天评论的 AI 归类统计（一条评论可以有 1–2 个标签） */
  topics: { topic: string; n: number; avgRating: number }[];
  classified30d: number;
};

export type RanksResp = {
  series: { genreId: number; chartType: string; points: { date: string; rank: number }[] }[];
  ratings: { date: string; ratingAvg: number | null; ratingCount: number | null }[];
};

export type Review = {
  reviewId: string; rating: number; title: string | null; content: string; author: string | null;
  appVersion: string | null; reviewedAt: string; lang: string | null;
  topics: string[] | null; gist: string | null;
};
export type ReviewsResp = { reviews: Review[]; hasMore: boolean };

export type SearchResp = { results: (AppBasic & { ratingCount: number | null })[] };


/** 你对一张卡片的标注 */
export type Feedback = { verdict: "up" | "down"; note: string | null; updatedAt: string };

// ───────── 机会（docs/opportunity-method.md）─────────
/** follow 值得看 / watch 观察 / skip 噪声 */
export type OppVerdict = "follow" | "watch" | "skip";
/** opp-card-v1：标题写市场在发生什么，正文回答钱、为什么是现在、用户还在骂什么、老大为什么没挡住、风险、接下来看 */
export type OppCard = {
  verdict: OppVerdict; title: string; verdict_reason: string;
  showcase: number[]; incumbent: number | null;
  money: string; why_now: string[]; complaints: string; incumbent_note: string; risks: string; next: string;
  quote_ids: string[];
};
/** rising 起量且赚钱 / paid_new 付费新品 */
export type EventKind = "rising" | "paid_new";
export type EventMetrics = {
  age: number; ratings: number; per_day: number; per_day_7d: number | null; rank: number;
  rating_avg: number | null; best_rank: number | null; best_chart: string | null; suspicious: boolean | null; older_apps: string[];
  /** 近 7 天本品类付费榜、畅销榜的最好名次和在榜天数；2026-11-30 之前触发的事件没有 */
  paid_best?: number | null; paid_days?: number; grossing_best?: number | null; grossing_days?: number;
};
export type EventCheck = {
  on: string; ratings: number | null; per_day_since: number | null; best_rank: number | null;
  paid_rank?: number | null; grossing_rank?: number | null; dropped: boolean; held: boolean;
};
/** 机会里的一个数据事件 */
export type OppMember = {
  id: number; kind: EventKind; appId: number; country: string; name: string; iconUrl: string | null;
  price: number | null; currency: string | null; detectedOn: string; latest: EventMetrics; checks: Record<string, EventCheck>;
};
/** 卡片上展示的 App：链接到哪个国家的详情页、价格和各国位置都取自成员事件 */
/** 商店页的副标题和内购价格（store 阶段）；country 是这份数据来自哪个国家 */
export type Iap = { name: string; price: number; priceText: string };
export type StoreInfo = { subtitle: string | null; iap: Iap[] | null };
export type OppStore = { subtitle: string | null; iap: Iap[]; country: string } | null;
export type OppShowcase = {
  appId: number; country: string; name: string; iconUrl: string | null; price: number | null; currency: string | null;
  places: { country: string; chart: string | null; rank: number | null }[]; screenshot: string | null; store: OppStore;
};
export type OppIncumbent = {
  appId: number; country: string; name: string; iconUrl: string | null; price: number | null; currency: string | null;
  ratingCount: number | null; releasedYear: number | null; store?: OppStore;
};
/** 机会某国某天：成员在榜数、最好名次（各品类榜）、评分合计和近 7 天新增 */
export type OppDaily = {
  country: string; date: string; apps: number; onChart: number; bestRank: number | null; paidBest: number | null; grossingBest: number | null;
  ratings: number | null; ratings7d: number | null;
};
export type MarketApp = { appId: number; name: string; released: string | null; ratings: number; price: number; currency: string | null };
/** 市场分母：商店搜索出的同类 App，过去 12 个月新进场多少、跑出来几个 */
export type OppMarket = {
  country: string; checkedOn: string; terms: string[]; total: number; new12m: number; new12m100: number; new12m1000: number; paid: number;
  top: MarketApp[]; winners: MarketApp[];
  /** 模型从搜索结果里挑出的同类 App 算出来的数（老数据没有） */
  relevance: Relevance | null;
  /** 近 12 个月上架或评分过 1000 的成员有几个，其中几个被这组搜索词搜到；一个都没搜到时同类数不可靠 */
  eligible: number; found: number;
};
export type OppQuote = { id: string; appId: number; app: string | null; stars: number; date: string; text: string; textZh: string | null };
export type OppRow = {
  id: number; name: string; lastDetected: string; card: OppCard | null; cardAt: string | null;
  showcase: OppShowcase[]; incumbent: OppIncumbent | null; members: OppMember[]; quotes: OppQuote[]; feedback: Feedback | null;
  daily: OppDaily[]; markets: OppMarket[];
  fit: { noGo: string | null; near: boolean } | null;
  priority: Priority | null;
};
export type OppsResp = { counts: { all: number; single: number; follow: number; watch: number; skip: number; pending: number; liked: number; nogo: number }; rows: OppRow[] };

// ───────── 本周 ─────────
export type { WeekDigest, DigestApp, DigestOpp, DigestJoin, DigestMove, DigestCheck, ScoreRow, ControlRow, DigestTop, DigestNear, RivalPoint, StoreChange, WatchChange } from "@app-radar/shared/digest";
export type { Priority, Relevance } from "@app-radar/shared/priority";

// ───────── 机制 ─────────
export type MechanismOpp = { id: number; name: string; verdict: string; title: string; kinds: string[]; countries: string[]; new12m: number | null; new12m100: number | null };
export type Mechanism = {
  id: number; rank: number; name: string; summary: string; borrow: string; bias: string | null; opps: MechanismOpp[];
  /** 支持它的机会里，只由付费新品事件构成的占比；base 是全部值得看 / 观察机会里的同一占比 */
  paidNewShare: number; baseShare: number;
  /** 来源机会的同类里近一年新上架几个、几个过 100 评分；base 是全部机会的同类 */
  newcomers: number; newcomersRan: number; baseNewcomers: number; baseNewcomersRan: number;
};
export type MechanismsResp = { builtOn: string | null; rows: Mechanism[] };

// ───────── 收藏的 App ─────────
export type Favorite = { country: string; note: string | null; createdAt: string };
export type FavoriteResp = { favorite: Favorite | null };
export type FavoriteRow = {
  appId: number; starredIn: string; note: string | null; createdAt: string;
  /** 显示用的数据取自哪个国家：优先当前国家，没有就用收藏时的国家 */
  dataCountry: string | null;
  name: string | null; developer: string | null; iconUrl: string | null; genreId: number | null;
  ratingAvg: number | null; ratingCount: number | null; versionDate: string | null;
  oneLiner: string | null; snippet: string | null;
  bestRank: number | null; bestGenreId: number | null; bestChart: string | null; // dataCountry 最新一天的最好名次
};
export type FavoriteReviewRow = {
  reviewId: string; note: string | null; createdAt: string;
  appId: number; country: string; appName: string | null; iconUrl: string | null;
  rating: number; title: string | null; content: string; reviewedAt: string; lang: string | null; gist: string | null;
};
export type FavoritesResp = { rows: FavoriteRow[]; reviews: FavoriteReviewRow[] };
export type ReviewFavorite = { note: string | null };
export type ReviewFavoritesResp = { items: Record<string, ReviewFavorite> };

// ───────── 看过的卡片 ─────────
export const SEEN_KINDS = ["lead", "quote"] as const;
export type SeenKind = (typeof SEEN_KINDS)[number];
/** key -> 看的时候的版本（没有版本为 null）；不在里面的就是没看过 */
export type SeenResp = { seen: Record<string, string | null> };

// ───────── 追踪名单 ─────────
export type WatchApp = {
  appId: number; name: string; developer: string | null; iconUrl: string | null; price: number | null; currency: string | null;
  ratingAvg: number | null; ratingCount: number | null; releaseDate: string | null; version: string | null; versionDate: string | null;
  /** 评分增量和实际相隔天数（基准是 7 天前，没有就用最早有记录的一天） */
  ratingsAdded: number | null; addedDays: number | null;
  bestRank: number | null; bestGenreId: number | null; bestChart: string | null; rank7d: number | null; had7d: boolean; reviews7d: number;
};
export type WatchFeedItem = {
  kind: "version" | "review"; appId: number; at: string; version: string | null; text: string | null;
  rating: number | null; title: string | null; lang: string | null;
};
import type { RivalPoint as RP } from "@app-radar/shared/digest";
export type WatchResp = { apps: WatchApp[]; feed: WatchFeedItem[]; rivals: { week: string; points: RP[] } | null };
