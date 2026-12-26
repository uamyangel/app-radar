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

/** 新人每月赚到这个数（美元）才算「在赚钱」 */
export const EARN = 2000;

/** 扣费投诉集中：近 120 天至少 4 条一两星评论在说被扣费、被骗，并且占全部评论两成以上。这种 App 靠诱导订阅赚钱，不算进新人 */
export const baits = (r: { n: number; charged: number } | undefined) => !!r && r.charged >= 4 && r.charged / r.n >= 0.2;

/** 评分低于 3 星（至少 5 个评分）：钱是赚到了，用户不认，不能拿它说明路走得通 */
export const poor = (r: { stars?: number | null; ratings: number }) => r.stars != null && r.stars > 0 && r.stars < 3 && r.ratings >= 5;

/**
 * 近 30 天上榜不到这么多天，收入的数最不准，也不算站稳。2026-12-02、12-05、12-09 三天里还在榜的新人，按当时上榜几天分，到 12-23 还在榜的：
 * 1–3 天 21%–29%，4–7 天 49%–56%，8–11 天 71%–77%，满 12 天 94%–95%，收入中位数也没降。所以从 12 天算起
 */
export const THIN_DAYS = 12;

/** 最近一次在榜离最新一天不超过这么多天，才算还在榜 */
export const NEAR_DAYS = 2;
export const near = (last: string, asOf: string) => Date.parse(asOf) - Date.parse(last) <= NEAR_DAYS * 86_400_000;

/**
 * 收入和评分数对不上：每月 2 万美元以上，却平均 1 万美元才有一个评分。2026-11-29、12-02、12-05 三天里这样的新人，
 * 三周后只有 62% 还在榜、收入中位数剩 43%，其余的 85% 以上还在榜、收入没降。多半是短期冲上来的，不拿它说明路走得通
 */
export const odd = (r: { usd: number; ratings: number }) => r.usd >= 20_000 && r.usd / Math.max(1, r.ratings) >= 10_000;

/** 没站稳的原因，站稳了是 null。标题里的个数、第二名、站稳的新人，全站只用这一条 */
export type Why = "usd" | "days" | "off" | "stars" | "odd";
export type Standing = { usd: number; days: number; last: string; stars?: number | null; ratings: number };
export const whyNot = (r: Standing, asOf: string): Why | null =>
  r.days < THIN_DAYS ? "days" : !near(r.last, asOf) ? "off" : poor(r) ? "stars" : odd(r) ? "odd" : r.usd < EARN ? "usd" : null;
/** 站稳：每月 EARN 美元以上，近 30 天上榜满 THIN_DAYS 天、最近 3 天还上过榜，评分不低于 3 星（满 5 个评分才看），收入和评分数对得上 */
export const steady = (r: Standing, asOf: string) => whyNot(r, asOf) === null;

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

export type Cc = "us" | "jp" | "cn";
export const CCS: Cc[] = ["us", "jp", "cn"];
/** 每天一个数的序列里 -1 是那天没采到：画图用前一天的补上 */
export const fillGaps = (xs: number[]) => { let last = xs.find((x) => x >= 0) ?? 0; return xs.map((x) => (x < 0 ? last : (last = x))); };
/** 一周前赚多少：上一个 7 天的平均，没采到的日子不算进去 */
export const weekOf = (xs: number[]) => { const w = xs.slice(-14, -7).filter((x) => x >= 0); return w.length ? w.reduce((a, b) => a + b, 0) / w.length : 0; };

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
  /** 这一国的平均星级和评分个数 */
  stars: number | null;
  ratings: number;
  /** 掉榜以后查过商店：true 是已经下架，false 是还在架 */
  gone?: boolean;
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
  /** 开发者名是个人姓名（苹果的个人账号） */
  person?: boolean;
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
    days: main.days, last: main.last, rank: main.rank, stars: main.stars, ratings: xs.reduce((n, x) => n + x.ratings, 0), ...(main.paid ? { paid: main.paid } : {}), ...(main.peak ? { peak: main.peak } : {}), ...(main.gone !== undefined ? { gone: main.gone } : {}),
  };
}

/**
 * 第二名新人。只在同一个国家里排：美国第一加日本第一，不等于有第二家也做成了。同一个开发者的几个 App 只算一家。
 * solid：在站稳的新人里排；凑不够两家站稳的才看其余的，solid 是 false
 */
export type Second = {
  cc: Cc; id: number; name: string; icon: string | null; usd: number; prev: number | null; days: number; /** 这个 App 自己一周前的月收入 */ week: number; solid: boolean; stars: number | null; ratings: number;
  /** 今天不在畅销榜，收入是按付费榜估的 */ paid: boolean;
  /** 最近 35 天每天折成的月收入；on 是那天看不看得见，一天一个 0 或 1 */ line: number[]; on: string;
  /** 它自己所在品类的上榜门槛：赛道里的 App 常分在好几个品类，各品类门槛能差几十倍 */ floor: number;
  /** solid 是 false 时：它自己为什么没站稳；null 是它站稳了、第一名没站稳 */ why?: Why | null;
  /** 收入比它高、但没站稳，或者和前面某个是同一家做的，所以没算的 */ skipped: { id: number; name: string; days: number; stars: number | null; usd: number; ratings: number; why: Why | "same" }[];
};

/** 变化：谁第一次上榜，谁掉了出去，哪个赛道的第二名换了人。on 是哪天的事；gone 是掉榜的已经从商店下架 */
export type Change = { on: string; /** 掉榜的：从哪天起不在榜 */ since?: string; gone?: boolean; kind: "in" | "out" | "second"; market: number; cc: Cc; id: number; name: string; icon: string | null; about: string | null; usd: number; /** 换下来的那个；原来没有第二名就没有 */ was?: { /** 它不在榜了：掉榜还是已经下架 */ out?: "off" | "gone"; id: number; name: string; usd: number } };

export type MarketSide = {
  usd: number;
  /** 和 usd 直接相比就是涨跌的三周前（money.ts 的 beforeUsd）；看得见的钱不到八成、说不准的是 null */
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
  /** 站稳的 App 有几个；同一家做了两个的，steady 只算一家 */
  held: number;
  /** 站稳的新人里，开发者是个人账号的 */
  solo: number;
  /** 第一名新人的月收入；第二名用来排序。三国合计时取第二名最高的那一国 */
  first: number;
  second: Second | null;
  /** 看得见的最低收入：品类畅销榜第 100 名一个月多少，成员分在几个品类的取中间那个。赚得比这少的，多半看不到 */
  floor: number;
  /** 赚得最多的那个 App */
  leader: string | null;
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
  /** 成员分在几个品类、门槛差一倍以上的国家：从哪个品类的榜进最低 */
  doors: Partial<Record<Cc, { genre: string; floor: number }>>;
};

/** 赛道简报（briefs 步骤写，Claude）。只写看到的事实和它们之间的关系，怎么做由你定 */
export type Brief = {
  /** 一句话：这个赛道最值得知道的一件事 */
  headline: string;
  /** 同上，只说一个国家的；那里没有新人就没有 */
  by?: Partial<Record<Cc, string>>;
  /** 首页那一行要先看到的风险：收入最高的几个靠的是可能被下架、不能当正常需求的东西；没有就是 null */
  caution?: { cc: Cc[]; text: string } | null;
  /** 做同一件事的大产品，钱不从苹果走（佣金、广告、线下）：「整个赛道」只是订阅那一小块，不能拿来算新人占几成 */
  outside?: { cc: Cc[]; text: string; /** 这件事的大部分钱都不从苹果走：这时不说新人拿走几成 */ most?: boolean } | null;
  /** 商店搜索的结果和这个赛道对不上的国家：不展示 */
  search_off?: Cc[];
  /** 谁在付钱、什么时候付。各国不一样时，by 里另写 */
  payer: string;
  payerBy?: Partial<Record<Cc, string>>;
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
