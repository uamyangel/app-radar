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
  snippet: string | null; // 副标题，没有就用描述的第一句
  /** 所属赛道和这个国家估算的月收入 */
  marketId: number | null; market: string | null; usd: number | null;
  signalTags: string[] | null; // 市场信号标签（陈旧在榜、付费利基…），只对白名单内的 App
};
export type ChartsResp = { date: string | null; historyDays: number; rows: ChartRow[] };


export type AppBasic = { appId: number; country: string; name: string; developer: string | null; iconUrl: string | null };
export type AppResp = {
  /** 用户平时怎么叫它，一句中文说它做什么（describe 步骤写的，没整理过的用商店名去掉关键词） */
  brand: string | null; about: string | null;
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
  /** 每个国家估算的月收入；series 是最近 35 天，每天一个数，-1 是那天没采到；seen 是那天在不在榜 */
  money: { cc: Cc; usd: number; prev: number | null; series: number[]; seen: boolean[]; days: number; last: string; asOf: string; newcomer: boolean; paid: number | null; /** 看得见的最低收入 */ floor: number }[];
  market: { id: number; name: string; kind: string } | null;
  /** 赛道简报里写的：它和老产品不一样在哪 */
  angle: string | null;
  bait: { n: number; charged: number } | null;
  positions: { genreId: number; chartType: string; rank: number }[];
  positionsDate: string | null;
  reviewCounts: Record<string, number>; // "1".."5" -> 条数
};

export type RanksResp = {
  series: { genreId: number; chartType: string; points: { date: string; rank: number }[] }[];
  ratings: { date: string; ratingAvg: number | null; ratingCount: number | null }[];
};

export type Review = {
  reviewId: string; rating: number; title: string | null; content: string; author: string | null;
  appVersion: string | null; reviewedAt: string; lang: string | null;
};
export type ReviewsResp = { reviews: Review[]; hasMore: boolean };

export type SearchResp = { markets: { id: number; name: string; usd: number }[]; apps: { id: number; cc: string; name: string; developer: string | null; about: string | null; icon: string | null; usd: number | null }[] };


/** 你对一张卡片的标注 */
export type Feedback = { verdict: "up" | "down"; note: string | null; updatedAt: string };

// ───────── 机会（docs/opportunity-method.md）─────────
/** follow 值得看 / watch 观察 / skip 噪声 */
export type OppCard = {
  verdict: "follow" | "watch" | "skip"; title: string; verdict_reason: string;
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
/** 商店页的内购项目 */
export type Iap = { name: string; price: number; priceText: string };
export type OppQuote = { id: string; appId: number; app: string | null; stars: number; date: string; text: string; textZh: string | null };
export type OppRow = {
  id: number; name: string; day: string; card: OppCard; feedback: Feedback | null;
  apps: { id: number; country: string; name: string; icon: string | null; shots: string[] }[];
  quotes: OppQuote[]; market: { id: number; name: string } | null;
};
export type OppsResp = { rows: OppRow[] };

// ───────── 收藏的 App ─────────
export type Favorite = { country: string; note: string | null; createdAt: string };
export type FavoriteResp = { favorite: Favorite | null };
export type FavoriteRow = {
  appId: number; country: string; name: string | null; developer: string | null; iconUrl: string | null; subtitle: string | null; note: string | null; createdAt: string;
  /** 三国合计估算的月收入；从来没上过畅销榜是 null */
  usd: number | null; prev: number | null; /** 一周前的 */ week: number | null; last: string | null; market: { id: number; name: string } | null;
};
export type FavoriteReviewRow = {
  reviewId: string; note: string | null; createdAt: string;
  appId: number; country: string; appName: string | null; iconUrl: string | null;
  rating: number; title: string | null; content: string; reviewedAt: string; lang: string | null;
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
  about: string | null; usd: number | null; prev: number | null; /** 一周前的 */ week: number | null; days: number | null; last: string | null; paid: number | null;
};
export type WatchFeedItem = {
  kind: "version" | "review"; appId: number; at: string; version: string | null; text: string | null;
  rating: number | null; title: string | null; lang: string | null;
};
export type WatchResp = { apps: WatchApp[]; feed: WatchFeedItem[]; /** 名单里的 App 最集中的赛道 */ market: { id: number; name: string } | null };

// ───────── 赛道 ─────────
import type { StorePrice } from "@app-radar/shared/price";
import type { Brief, Cc, Change, MarketApp as MApp, MarketData, MarketSide, MarkKind, Spot, Supply } from "@app-radar/shared/markets";
export type { Brief, Cc, MarketData, MarketSide, MarkKind, Spot, Supply } from "@app-radar/shared/markets";
export type MarketMark = { mark: MarkKind; note: string | null } | null;
export type MiniApp = { id: number; name: string; icon: string | null; usd: Partial<Record<Cc, number>>; usdSum: number };
/** 近一年上架的同类有多少个（商店搜索数出来的） */
export type Tried = Partial<Record<Cc | "all", { n: number; capped: boolean }>>;
/** 试过的新人：看见过收入的带 usd 和天数；只在下载榜上的带榜单和 14 天里最好的名次 */
export type Tries = { n: number; top: { id: number; name: string; icon: string | null; usd: number; last: string; /** 掉出去的：最高一天折成一个月赚多少 */ peak?: number; chart?: "free" | "paid"; best?: number }[] };
export type MarketRow = {
  id: number; name: string; kind: string; desc: string | null; headline: string | null; /** 只说一个国家的那句 */ heads: NonNullable<Brief["by"]>;
  /** 首页就要看到的风险；大头的钱不从苹果走的国家 */
  caution: { cc: Cc[]; text: string } | null; /** 大部分钱不从苹果走的国家 */ outside: Cc[];
  total: MarketSide; by: Partial<Record<Cc, MarketSide>>;
  /** 赚得最多的几个新人，不含扣费投诉集中的 */
  fresh: MiniApp[];
  tried: Tried;
  /** 别国有第二家做成、这一国还没有的：在这里试过的新人 */
  tries: Partial<Record<Cc, Tries>>;
  /** 各国各一套、搬不过去的（考试、报税） */
  local: boolean;
  mark: MarketMark; rival: boolean;
  /** 三国合计每天折成的月收入，只有关注的和竞品所在的赛道才带 */
  daily: ({ days: string[] } & MarketData["daily"]["all"]) | null;
  /** 最近掉出畅销榜的新人，同样只有这几个赛道才带 */
  gone: { id: number; cc: Cc; name: string; icon: string | null; about: string | null; prev: number | null; days: number; last: string }[];
};
export type MarketsResp = {
  asOf: string | null; since: string | null;
  /** 每月赚到 EARN 以上、站稳了的新人有几个，不含你不做的 */
  totals: Record<Cc | "all", number>;
  /** 最近 7 天的变化，只有消费者赛道、没标不做的；赛道名在 rows 里 */
  changes: Change[];
  rows: MarketRow[];
};
export type MarketPlayer = MApp & {
  subtitle: string | null; /** 各国商店页的价格 */ stores: Partial<Record<Cc, StorePrice>>; shots: string[]; url: string | null; cc: Cc; ratingAvg: number | null;
};
export type MarketQuote = { id: string; appId: number; app: string | null; stars: number; date: string; text: string; country: string };
export type MarketResp = {
  id: number; name: string; kind: string; desc: string | null; asOf: string;
  data: MarketData; tried: Tried; supply: Partial<Record<Cc, Supply & { checkedOn: string }>>;
  players: MarketPlayer[];
  brief: Brief | null; briefAt: string | null; quotes: MarketQuote[];
  mark: MarketMark; rival: boolean; opps: { id: number; title: string; /** 写卡片那天 */ date: string }[];
  next: { id: number; name: string } | null;
  /** 你跟踪的竞品里，在这个赛道、但畅销榜和下载榜上都没见过的 */
  unseen: { id: number; cc: Cc; name: string; icon: string | null; about: string | null; released: string | null; ratings: number }[];
};
export type Newcomer = {
  id: number; cc: Cc; name: string; icon: string | null; developer: string | null; /** 个人账号 */ person: boolean; about: string | null; released: string | null;
  usdSum: number; by: Partial<Record<Cc, Spot & { first: string; series: number[]; seen: boolean[] }>>;
  /** 近 120 天的评论里，在说被扣费、被骗的；够多才有 */
  bait: { n: number; charged: number } | null; ratings: number; /** 赚得最多的那一国的 */ stars: number | null; starsN: number;
  market: { id: number; name: string; kind: string } | null; shots: string[]; /** 一行写清怎么收费，all 取赚得最多的那国 */ price: Partial<Record<Cc | "all", string>>;
};
export type NewcomersResp = { asOf: string | null; since: string | null; rows: Newcomer[] };
