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

/** 这周刚有第二家做成：第二名新人的月收入到了 5000 美元，一周前还不到现在的 45% */
export const justTwo = (d: Pick<MarketData, "second">) => d.second.now >= 5000 && d.second.week <= d.second.now * 0.45;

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

/** 赛道里的一个 App */
export type MarketApp = {
  id: number;
  name: string;
  icon: string | null;
  developer: string | null;
  genre: number | null;
  released: string | null;
  /** 近 30 天折算的月收入（美元），按国家；没上过畅销榜的国家没有键 */
  usd: Partial<Record<Cc, number>>;
  usdSum: number;
  /** 最近 7 天折算的月收入、约三周前那 7 天的；用来看涨跌 */
  now: number;
  prev: number | null;
  /** 近 30 天有几天在畅销榜前 100（上榜最多的那个国家）：天数少的，收入多半是补出来的 */
  days: number;
  /** 今天的品类畅销榜名次 */
  rank: Partial<Record<Cc, number>>;
  ratings: number;
  price: number | null;
  currency: string | null;
  /** fresh：一年内上架；indie：开发者没有别的大收入 App、不是大公司 */
  fresh: boolean;
  indie: boolean;
  /** 近 120 天的评论数，其中一两星、在说被扣费或被骗的 */
  reviews?: { n: number; charged: number };
  watch?: boolean;
};

export type MarketSide = {
  usd: number;
  /** 新人（一年内上架的独立 App）每月拿到的，不含扣费投诉集中的；那些单独记在 baitUsd */
  newUsd: number;
  baitUsd: number;
  apps: number;
  newApps: number;
  /** 每月赚到 EARN 美元以上的新人数；赚得最多的三个新人各多少（第二个用来排序：成功能重复，不是孤例） */
  newEarn: number;
  newTop: number[];
  /** 第 1、3、10 名的月收入 */
  top: number;
  p3: number | null;
  p10: number | null;
  /** 新人收入的中位数 */
  newMedian: number | null;
  /** 最近 7 天对约三周前 */
  now: number;
  prev: number | null;
};

export type MarketData = {
  /** 第二名新人最近 7 天折成的月收入，和再往前 7 天的：看这周有没有第二家刚做成 */
  second: { now: number; week: number };
  total: MarketSide;
  by: Partial<Record<Cc, MarketSide>>;
  /** 按月收入从高到低，最多 80 个，新人一定在里面 */
  apps: MarketApp[];
  /** 每天的月化收入（三国合计）：全部、新人 */
  daily: { d: string; usd: number; newUsd: number }[];
};

/** 赛道简报（briefs 步骤写，Claude）。只写看到的事实和它们之间的关系，怎么做由你定 */
export type Brief = {
  /** 一句话：这个赛道最值得知道的一件事 */
  headline: string;
  /** 谁在付钱、什么时候付 */
  payer: string;
  /** 新人各自靠什么：和老产品不一样的那一点 */
  newcomers: { id: number; angle: string }[];
  /** 用户在抱怨什么，引用评论 id；原文不是中文的带译文 */
  gap: { text: string; quotes: { id: string; zh?: string | null }[] }[];
  pricing: string;
  risks: string[];
  /** 动手前要先弄清的事 */
  check: string;
};
export type MarkKind = "follow" | "drop";
