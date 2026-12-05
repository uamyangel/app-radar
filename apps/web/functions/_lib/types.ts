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

export type BriefApp = { appId: number; name: string | null; iconUrl: string | null };
export type Brief = {
  headline: string;
  new_entries: { app_id: number; note: string }[];
  movers: { app_id: number; direction: "up" | "down"; note: string }[];
  pain_points: { theme: string; description: string; frequency: string; example_review_ids: string[] }[];
  opportunities: { signal: string; reasoning: string }[];
};
export type BriefResp = { weekStart: string; brief: Brief; apps: Record<string, BriefApp> } | null;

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

export const LEAD_TAGS = ["陈旧在榜", "付费利基", "口碑差", "口碑下滑", "新品上榜", "小App快速上升", "疑似刷分"] as const;
export type LeadTag = (typeof LEAD_TAGS)[number];
export type LeadRow = {
  appId: number; name: string; developer: string | null; devType: string; iconUrl: string | null; genreId: number | null;
  snippet: string | null; bestRank: number | null; bestChart: string | null; ratingAvg: number | null; ratingCount: number | null;
  ratingVelocity: number | null; rankDelta7d: number | null; daysSinceUpdate: number | null;
  reviewN90d: number | null; reviewAvg90d: number | null; genreReviewMedian: number | null;
  reviewAvg30d: number | null; reviewAvgPrev: number | null; suspicious: string[] | null; tags: string[];
};
export type LeadsResp = { date: string | null; counts: Record<string, number>; rows: LeadRow[] };

// ───────── 机会（本地 AI 流水线的产出）─────────
/** 卡片结论：build 可做（一个人或小团队能做）/ trend 趋势（真实但个人做不了或会被补上）/ reject 不成立 */
export type Verdict = "build" | "trend" | "reject";
export type OppCard = {
  verdict?: Verdict; verdict_reason?: string; // v3 起才有
  title: string; who: string; problem: string; current?: string; why_unfixed?: string; evidence: string;
  existing: { app_id: number; gap: string }[]; indie_fit: string; complexity: string;
  risks: string[]; angle: string; monetization: string; quote_ids: string[];
};
export type NeedMetricsRow = {
  mentions: number; apps: number; developers: number; weeksActive: number; churnN: number; payN: number;
  oneStarShare: number | null; prevalenceLb: number | null; bestHostRank: number | null;
  hostOnGrossing: boolean; hostStale: boolean; hostWeak: boolean; allHostsMajor: boolean;
  evidence: number; market: number; gap: number; feasibility: number; score: number; tier: "main" | "watch" | "generic" | "app";
};
export type HostApp = { appId: number; name: string; mentions: number; analyzed: number; bestRank: number | null; stale: boolean; reviewAvg: number | null; devType: string | null };
export type Feedback = { verdict: "up" | "down"; note: string | null; updatedAt: string };
export type OppRow = {
  needId: number; genreId: number; sceneName: string | null; needTitle: string; kind: string; adaptation: boolean; metrics: NeedMetricsRow;
  hostApps: (HostApp & { iconUrl: string | null })[]; card: OppCard | null; cardModel: string | null;
  cardAt: string | null; // 卡片生成时间：作为「看过」的版本，卡片重写后显示「有更新」
  feedback: Feedback | null;
};
export type GenericPain = { needId: number; genreId: number; sceneName: string | null; title: string; kind: string; mentions: number; apps: number };
export type OppsResp = {
  counts: { build: number; trend: number; reject: number; pending: number; watch: number; generic: number; up: number; down: number };
  rows: OppRow[]; generic: GenericPain[];
};
export type NeedResp = {
  need: { id: number; genreId: number; sceneName: string | null; sceneDesc: string | null; title: string; description: string | null; kind: string; adaptation: boolean; scope: string };
  metrics: NeedMetricsRow | null;
  card: OppCard | null; cardMeta: { provider: string; model: string; createdAt: string } | null;
  feedback: Feedback | null;
  hostApps: (HostApp & { iconUrl: string | null; developer: string | null; ratingAvg: number | null; daysSinceUpdate: number | null; bestChart: string | null })[];
  weekly: { week: string; n: number }[];
  quotes: NeedQuote[];
};
export type NeedQuote = {
  reviewId: string; appId: number; appName: string; rating: number; title: string | null; content: string;
  reviewedAt: string; lang: string | null; statement: string; churn: boolean; pay: boolean; competitor: string | null;
};
export type NeedQuotesResp = { quotes: NeedQuote[]; hasMore: boolean };

// ───────── 机会事件（docs/opportunity-method.md）─────────
/** follow 值得跟进 / watch 观察 / skip 噪声 */
export type EventVerdict = "follow" | "watch" | "skip";
export type EventAngle = { who: string; positioning: string; vs_winner: string; acquisition: string; why_incumbents_wont_follow: string };
export type EventCard = {
  verdict: EventVerdict; verdict_reason: string; headline: string;
  market: { pool: string; openness: string };
  winner: { who: string; positioning: string; monetization: string; acquisition: string };
  whose_users: string; why_now: string; angles: EventAngle[]; other_markets: string;
  risks: string[]; kill_criteria: string; quote_ids: string[];
};
export type EventMetrics = {
  age: number; ratings: number; per_day: number; per_day_7d: number | null; rank: number;
  rating_avg: number | null; best_rank: number | null; best_chart: string | null; suspicious: boolean | null; older_apps: string[];
  /** 近 7 天本品类付费榜、畅销榜的最好名次和在榜天数；2026-11-30 之前触发的事件没有 */
  paid_best?: number | null; paid_days?: number; grossing_best?: number | null; grossing_days?: number;
};
/** rising 起量且赚钱 / paid_new 付费新品 */
export type EventKind = "rising" | "paid_new";
export type EventCheck = {
  on: string; ratings: number | null; per_day_since: number | null; best_rank: number | null;
  paid_rank?: number | null; grossing_rank?: number | null; dropped: boolean; held: boolean;
};
export type EventQuote = { id: string; appId: number; app: string | null; stars: number; date: string; text: string; textZh: string | null };
export type EventRow = {
  id: number; kind: EventKind; appId: number; name: string; developer: string | null; iconUrl: string | null; genreId: number; sceneName: string | null;
  detectedOn: string; first: EventMetrics; latestOn: string; latest: EventMetrics;
  status: "watching" | "held" | "faded" | "skip"; checks: Record<string, EventCheck>;
  card: EventCard | null; cardAt: string | null; quotes: EventQuote[]; feedback: Feedback | null;
};
export type EventsResp = { counts: { follow: number; watch: number; skip: number; pending: number }; rows: EventRow[] };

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
export type FavoritesResp = { rows: FavoriteRow[]; reviews: FavoriteReviewRow[]; upNeeds: number };
export type ReviewFavorite = { note: string | null };
export type ReviewFavoritesResp = { items: Record<string, ReviewFavorite> };

// ───────── 看过的卡片 ─────────
export const SEEN_KINDS = ["need", "lead", "quote"] as const;
export type SeenKind = (typeof SEEN_KINDS)[number];
/** key -> 看的时候的版本（没有版本为 null）；不在里面的就是没看过 */
export type SeenResp = { seen: Record<string, string | null> };

// ───────── 追踪名单 ─────────
export type WatchApp = {
  appId: number; name: string; developer: string | null; iconUrl: string | null; price: number | null; currency: string | null;
  ratingAvg: number | null; ratingCount: number | null; releaseDate: string | null; version: string | null; versionDate: string | null;
  /** 评分增量和实际相隔天数（基准是 7 天前，没有就用最早有记录的一天） */
  ratingsAdded: number | null; addedDays: number | null;
  bestRank: number | null; bestGenreId: number | null; bestChart: string | null; rank7d: number | null; reviews7d: number;
};
export type WatchFeedItem = {
  kind: "version" | "review"; appId: number; at: string; version: string | null; text: string | null;
  rating: number | null; title: string | null; lang: string | null;
};
export type WatchResp = { apps: WatchApp[]; feed: WatchFeedItem[] };
