/** 赛道数据的形状：流水线写、网页读。怎么算见 docs/market-method.md */

export type Supply = {
  /** 每个搜索词的第一屏：前 10 名是谁、多少评分、什么时候上架 */
  pages: { term: string; n: number; top: { id: number; name: string; ratings: number; released: string | null }[] }[];
  /** 有词搜满 200 个：实际上架的只会更多 */
  capped: boolean;
  /** 过去 12 个月上架的同类 App，其中评分过 100 的 */
  new12m: number;
  new12m100: number;
  newIds: number[];
};

/** 扣费投诉集中：近 120 天至少 4 条一两星评论在说被扣费、被骗，并且占全部评论两成以上。这种 App 靠诱导订阅赚钱，不算进新人 */
export const baits = (r: { n: number; charged: number } | undefined) => !!r && r.charged >= 4 && r.charged / r.n >= 0.2;

/** 评分低于 3 星（至少 5 个评分）：钱是赚到了，用户不认，不能拿它说明路走得通 */
export const poor = (r: { stars?: number | null; ratings: number }) => r.stars != null && r.stars > 0 && r.stars < 3 && r.ratings >= 5;

/** 上榜不到这些天的，收入多半是补出来的 */
export const THIN_DAYS = 8;

/** 站稳：近 30 天上榜满 THIN_DAYS 天，评分不低于 3 星。标题里的个数、第二名、站稳的新人，全站只用这一条 */
export const steady = (r: { days: number; stars?: number | null; ratings: number }) => r.days >= THIN_DAYS && !poor(r);

/** 估计值只留两位有效数字：误差在两倍上下，写得更细是假精确 */
export function usdText(n: number): string {
  if (n <= 0) return "$0";
  if (n < 500) return "不到$500";
  const mag = 10 ** (Math.floor(Math.log10(n)) - 1);
  const v = Math.round(n / mag) * mag;
  if (v < 10_000) return `$${v.toLocaleString("en-US")}`;
  if (v < 100_000) return `$${+(v / 10_000).toFixed(1)}万`;
  if (v < 100_000_000) return `$${Math.round(v / 10_000).toLocaleString("en-US")}万`;
  return `$${+(v / 100_000_000).toFixed(1)}亿`;
}

/** 新人每月赚到这个数（美元）才算「在赚钱」 */
export const EARN = 2000;

export type Cc = "us" | "jp" | "cn";
export const CCS: Cc[] = ["us", "jp", "cn"];

/** 画走势时哪些天算看得见：榜单那天没采到（-1）不等于掉出去了，照前一天算 */
export function seenDays(seen: boolean[], series: number[]): boolean[] {
  const out: boolean[] = [];
  seen.forEach((s, i) => out.push(s || (series[i]! < 0 && (i ? out[i - 1]! : !!seen[i + 1]))));
  return out;
}

/** App 名称去掉堆在后面的关键词：「水印相机-时间地点和工作水印,相机记录」→「水印相机」。没有整理过品牌名时用它 */
export function shortName(name: string): string {
  const s = name.split(/\s*[-–—:：|｜·•]\s+|\s+[-–—|｜·•]\s*|[:：|｜]|[-–—](?=[\u3040-\u30ff\u4e00-\u9fff])|,|，/)[0]!.trim();
  return s.length >= 2 ? s : name;
}

/** 一个 App 在一个国家的位置 */
export type Spot = {
  /** 最近 7 天折合的月收入（美元）；7 天都没上榜是 0 */
  usd: number;
  /** 三周前的，那时不在榜是 null */
  prev: number | null;
  /** 一周前的：和三周前比是涨、这一周却在跌的，要看得出来 */
  week: number;
  /** 近 30 天有几天看得见收入：在畅销榜前 100，或者在付费榜前 100 */
  days: number;
  /** 最近一次看得见的日期 */
  last: string;
  /** 今天的品类畅销榜名次 */
  rank: number | null;
  /** 今天的品类付费榜名次；不在畅销榜、收入是按下载价算出来的时候才有 */
  paid?: number;
  /** 已经看不见收入的才有：最近 35 天里最高的一天，折成一个月 */
  peak?: number;
};

/** 赛道里的一个 App */
export type MarketApp = {
  id: number;
  /** 品牌名；同一个赛道里重名的后面带开发者 */
  name: string;
  /** 一句中文：给谁、做什么 */
  about: string | null;
  icon: string | null;
  developer: string | null;
  genre: number | null;
  released: string | null;
  /** 月收入按国家，只列现在有收入的 */
  usd: Partial<Record<Cc, number>>;
  usdSum: number;
  by: Partial<Record<Cc, Spot>>;
  ratings: number;
  /** 赚得最多的那一国的平均星级和评分个数 */
  stars: number | null;
  starsN: number;
  price: number | null;
  currency: string | null;
  /** fresh：一年内上架；indie：开发者没有别的大收入 App、不是大公司 */
  fresh: boolean;
  indie: boolean;
  /** 近 120 天的评论数，其中一两星、在说被扣费或被骗的 */
  reviews?: { n: number; charged: number };
  watch?: boolean;
};

/** 几个国家合起来看一个 App：钱相加，上榜天数取最多的那国 */
export function spotOf(by: MarketApp["by"], scope: Cc | "all"): Spot | null {
  if (scope !== "all") return by[scope] ?? null;
  const xs = Object.values(by);
  if (!xs.length) return null;
  const main = xs.reduce((a, b) => (b.usd > a.usd || (b.usd === a.usd && b.last > a.last) ? b : a));
  return {
    usd: xs.reduce((n, x) => n + x.usd, 0), prev: xs.some((x) => x.prev !== null) ? xs.reduce((n, x) => n + (x.prev ?? 0), 0) : null, week: xs.reduce((n, x) => n + x.week, 0),
    days: main.days, last: main.last, rank: main.rank, ...(main.paid ? { paid: main.paid } : {}), ...(main.peak ? { peak: main.peak } : {}),
  };
}

/**
 * 第二名新人。只在同一个国家里排：美国第一加日本第一，不等于有第二家也做成了。
 * solid：在站稳的新人里排；凑不够两个站稳的才看其余的，solid 是 false
 */
export type Second = {
  cc: Cc; id: number; name: string; icon: string | null; usd: number; prev: number | null; days: number; /** 这个 App 自己一周前的月收入 */ week: number; solid: boolean; stars: number | null; ratings: number;
  /** 今天不在畅销榜，收入是按付费榜估的 */ paid: boolean;
  /** 最近 35 天每天折成的月收入；on 是那天看不看得见，一天一个 0 或 1 */ line: number[]; on: string;
  /** 收入比它高、但没站稳所以没算的 */ skipped: { id: number; name: string; days: number; stars: number | null }[];
};

/** 一天里的变化：谁第一次上榜，谁掉了出去，哪个赛道的第二名换了人 */
export type Change = { kind: "in" | "out" | "second"; market: number; cc: Cc; id: number; name: string; icon: string | null; about: string | null; usd: number; /** 换下来的那个；原来没有第二名就没有 */ was?: { id: number; name: string; usd: number } };

export type MarketSide = {
  usd: number;
  /** 三周前；那时没有数据是 null */
  prev: number | null;
  /** 新人（一年内上架的独立 App）每月拿到的，不含扣费投诉集中的；那些单独记在 baitUsd */
  newUsd: number;
  baitUsd: number;
  /** 新人的钱里，有多少来自上榜不到 THIN_DAYS 天的 */
  thinUsd: number;
  apps: number;
  /** 每月赚到 EARN 美元以上的新人数，其中站稳的 */
  newEarn: number;
  steady: number;
  /** 第一名新人的月收入；第二名用来排序。三国合计时取第二名最高的那一国 */
  first: number;
  second: Second | null;
  /** 看得见的最低收入：品类畅销榜第 100 名一个月多少。赚得比这少的，多半看不到 */
  floor: number;
  /**
   * 这周刚冒出的第二家，没有就是 null。不管站没站稳：现在的第二名新人每月到了 5000 美元、今天还在榜、至少上榜 3 天，
   * 一周前的第二名还不到它的 45%，而且它自己一周以前从没到过现在的六成（老早就赚过这么多、跌下去又回来的不算冒出来）
   */
  just: Second | null;
  /** 第 1、3、10 名的月收入 */
  top: number;
  p3: number | null;
  p10: number | null;
};

/** 在一个国家的下载榜（免费榜、付费榜）上、但收入还看不见的新人 */
export type Trying = {
  id: number; cc: Cc; name: string; about: string | null; icon: string | null; developer: string | null; released: string | null; ratings: number;
  chart: "free" | "paid"; /** 最近 14 天里最好的品类名次，最近一次在榜的名次和日期 */ best: number; rank: number; last: string;
};

export type MarketData = {
  total: MarketSide;
  by: Partial<Record<Cc, MarketSide>>;
  /** 按月收入从高到低，最多 80 个，新人一定在里面；最近掉出畅销榜的排在后面 */
  apps: MarketApp[];
  /** 每天的月化收入：三国合计和每一国，整个赛道、新人。那天一个新人都看不见，新人是 null */
  daily: Record<Cc | "all", { usd: number[]; newUsd: (number | null)[] }>;
  days: string[];
  trying: Trying[];
  /** 新人每天折成的月收入，和 days 对齐；赚得最多的和最近掉出去的才有 */
  lines: Record<string, Partial<Record<Cc, number[]>>>;
  /** 和 lines 对齐：那天看不看得见，一天一个 0 或 1 */
  on: Record<string, Partial<Record<Cc, string>>>;
  /** 每一国看得见的最低收入（见 MarketSide.floor）；这个赛道在那里一个 App 都看不见时，按它最常在的品类算 */
  floors: Partial<Record<Cc, number>>;
};

/** 赛道简报（briefs 步骤写，Claude）。只写看到的事实和它们之间的关系，怎么做由你定 */
export type Brief = {
  /** 一句话：这个赛道最值得知道的一件事 */
  headline: string;
  /** 同上，只说一个国家的；那里没有新人就没有 */
  by?: Partial<Record<Cc, string>>;
  /** 谁在付钱、什么时候付 */
  payer: string;
  /** 新人各自靠什么：和老产品不一样的那一点 */
  newcomers: { id: number; angle: string }[];
  /** 新人的用户从哪来，只写评论里有人说过的 */
  source?: { text: string; quotes: { id: string; zh?: string | null }[] } | null;
  /** 用户在抱怨什么，引用评论 id；原文不是中文的带译文 */
  gap: { text: string; quotes: { id: string; zh?: string | null }[] }[];
  pricing: string;
  risks: string[];
  /** 动手前要先弄清的事 */
  check: string;
};
export type MarkKind = "follow" | "drop";
