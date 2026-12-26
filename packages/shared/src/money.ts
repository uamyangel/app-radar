/**
 * 畅销榜名次 → 月收入（docs/market-method.md 第 3 节）。只做算术，不碰数据库。
 *
 * 收入随名次按幂律下降：收入 ≈ K × 名次^(-β)。每个国家的总畅销榜一条线，每个品类畅销榜一条线。品类线用几种互相独立的观测来定：
 *   1. 接总榜：天天都在总榜上的 App，收入只有一个，两条线在那里相交。覆盖品类头部
 *   2. 交界：一个品类平均有 k 个 App 在总榜上，第 k+0.5 名的收入就正好是总榜第 100 名；一个都没有的品类，第 1 名不会比它多
 *   3. 名次抖动：一天只卖出几单的 App，多一单少一单名次就大变；卖几千单的名次很稳。
 *      抖动的方差 = 需求本身的波动 + 常数 ÷ 收入（泊松噪声），常数由有 App 在总榜上的品类拟合，每国一个。覆盖品类中段和尾部
 *   4. 付费榜：没有内购的 App 收入就是下载费。总付费榜的名次换成一天卖几份，乘单价，和它在品类畅销榜上折出的收入应该相等。覆盖中段和尾部
 * 绝对值（每国总榜第 100 名一个月多少钱）用公开披露过收入的 App 定，见 OVERALL。
 * 小品类的榜尾卖得很少，大半按固定顺序排，相邻两个 App 天天挨在一起。查出来从哪一名开始，之后收入按陡得多的 TAIL 往下掉。
 */
import { GAMES_GENRE_ID } from "./constants.ts";
import { CCS, type Cc } from "./markets.ts";

export type Curve = {
  /** 第 10 名的月收入（美元） */
  usd10: number;
  beta: number;
  /** 这个名次之后大半按固定顺序排，卖得很少：收入掉得更快，名次抖动也不再说明收入 */
  cut: number;
  /** 平均每天有几个在总榜上；第 30–70 名的抖动方差 */
  top: number;
  jitter: number | null;
};
/** 总榜第几名 = exp(a) × 去掉游戏以后的第几名^b */
export type OverallLine = { a: number; b: number };
/** 付费榜一条线：第 10 名一天卖几份；links：接总付费榜用到几个 App */
export type PaidCurve = { units10: number; links: number };
export type MoneyModel = { curves: Record<string, Curve>; overall?: Partial<Record<Cc, OverallLine>>; paid?: Record<string, PaidCurve> };
export type Snapshot = { country: Cc; genreId: number; date: string; appIds: number[] };

/**
 * 总畅销榜（含游戏）第 100 名的月收入（美元，苹果抽成前）和幂指数。
 * 美区取公开曲线（约 220 万）和 23 个公开单品数字（约 440 万，偏年底旺季）的中间；日区、中区按三国 iOS 总收入的比例缩放，再用仅有的 4 个公开数字往回收
 */
export const OVERALL: Record<Cc, { usd100: number; alpha: number }> = {
  us: { usd100: 3_000_000, alpha: 0.85 },
  jp: { usd100: 650_000, alpha: 0.85 },
  cn: { usd100: 1_600_000, alpha: 0.85 },
};
/**
 * 美区各品类的修正：49 个公开过的单品收入（不在总榜上的）比模型高多少，按个数往 1 收缩（差的对数加起来，除以个数加 3），没列的是 1。
 * 健康和教育的公开数字多在年底旺季，只按一半的幅度修。日区、中区没有足够的公开数字，不修
 */
const US_GENRE: Record<number, number> = { 6013: 1.3, 6017: 1.45, 6000: 1.35, 6006: 1.3, 6002: 1.2, 6024: 0.8, 6023: 0.75, 6009: 0.6 };
/** 品类内幂指数的先验。美国收得紧，用公开收入核对过；日区、中区没核对过，让观测多说了算 */
const BETA = { mean: 1.15, sd: { us: 0.15, jp: 0.25, cn: 0.25 } as Record<Cc, number> };

export const usdAtOverall = (cc: Cc, rank: number) => OVERALL[cc].usd100 * (100 / rank) ** OVERALL[cc].alpha;
/** 榜尾（cut 之后）的幂指数：9 个小品类里 120 个没有内购的付费 App，付费榜折出来的收入随畅销榜名次掉多快（-2.8±0.3，2026-12-24） */
const TAIL = 2.8;
export const usdAtRank = (c: Curve, rank: number) => c.usd10 * (10 / Math.min(rank, c.cut)) ** c.beta * (rank > c.cut ? (c.cut / rank) ** TAIL : 1);

/**
 * 总榜上只数不是游戏的，第 q 名一个月多少。游戏一做活动就把别的 App 整体往下挤，它们的收入并没有变，所以不直接用总榜的名次：
 * 日区每天全部 App 加起来的收入，原来天天上下晃 12%，换成这个以后是 1.4%（中区 7% → 0.7%，2026-12-26）
 */
export function topUsd(m: Pick<MoneyModel, "overall">, cc: Cc, q: number): number {
  const l = m.overall?.[cc] ?? { a: 0, b: 1 };
  return usdAtOverall(cc, Math.min(100, Math.exp(l.a) * q ** l.b));
}
/** 一个 App 某天的月化收入：在总榜上就按总榜的（q 是去掉游戏以后的名次）；否则按品类榜的名次，但不会高过总榜第 100 名 */
export function monthlyUsd(m: MoneyModel, cc: Cc, genre: number, rank: number | null, q: number | null): number {
  if (q !== null) return topUsd(m, cc, q);
  const c = rank === null ? undefined : m.curves[`${cc}:${genre}`];
  return c ? Math.min(usdAtRank(c, rank!), OVERALL[cc].usd100) : 0;
}
/** 每国每天的总榜上，每个不是游戏的 App 排第几：`国家:日期` → id → 名次 */
export const topRanks = (snaps: Snapshot[], games: Set<number>) => new Map(snaps.filter((s) => s.genreId === 0).map((s) => [`${s.country}:${s.date}`, new Map(s.appIds.filter((id) => !games.has(id)).map((id, i) => [id, i + 1]))]));

/** 付费榜的幂指数：公开研究对 iPhone 付费榜估出来的（Garg & Telang 2013），三国、各品类共用 */
const PAID_BETA = 0.944;
/** 1 单位当地货币合多少美元（2026-12） */
export const FX: Record<Cc, number> = { us: 1, jp: 1 / 155, cn: 1 / 7.1 };
/** 付费榜名次 → 每月的下载收入（美元）。price 是当地货币的单价 */
export const paidUsd = (m: MoneyModel, cc: Cc, genre: number, rank: number, price: number) => {
  const c = m.paid?.[`${cc}:${genre}`];
  return c ? c.units10 * (10 / rank) ** PAID_BETA * 30 * price * FX[cc] : 0;
};
/** 看得见的最低收入：品类畅销榜第 100 名一个月多少。赚得比这少的，畅销榜上看不到 */
export const floorUsd = (m: MoneyModel, cc: Cc, genre: number) => { const c = m.curves[`${cc}:${genre}`]; return c ? monthlyUsd(m, cc, genre, 100, null) : 0; };

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2]! : (s[n / 2 - 1]! + s[n / 2]!) / 2) : NaN; };
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
/** 稳健方差：中位绝对偏差 × 1.4826 的平方，几个真暴涨暴跌的 App 不影响 */
const robustVar = (xs: number[]) => { const m = median(xs); return (1.4826 * median(xs.map((x) => Math.abs(x - m)))) ** 2; };
const nextDay = (d: string) => new Date(Date.parse(d) + 86_400_000).toISOString().slice(0, 10);

const BANDS = [{ lo: 10, hi: 30, at: 17 }, { lo: 30, hi: 70, at: 45 }] as const;

type Obs = { lr: number; lusd: number; sd: number };
type CatFacts = {
  key: string; cc: Cc;
  links: { lr: number; lusd: number; days: number }[]; // 每个天天在总榜的 App：品类名次的对数、总榜换出来的收入的对数
  top: number; // 平均每天有几个在总榜上
  jitter: (number | null)[]; // 对应 BANDS
  cut: number;
};

/** 每国总榜的名次和去掉游戏以后的名次差多少：几十天的平均，两边都取对数以后拟合一条直线 */
function fitOverall(snaps: Snapshot[], games: Set<number>): Partial<Record<Cc, OverallLine>> {
  const out: Partial<Record<Cc, OverallLine>> = {};
  for (const cc of CCS) {
    const days = snaps.filter((s) => s.country === cc && s.genreId === 0 && s.appIds.length).map((s) => s.appIds.flatMap((id, i) => (games.has(id) ? [] : [Math.log(i + 1)])));
    const n = Math.min(...days.map((d) => d.length));
    if (!days.length || n < 5) continue;
    const xs = Array.from({ length: n }, (_, q) => ({ x: Math.log(q + 1), y: mean(days.map((d) => d[q]!)) })), mx = mean(xs.map((p) => p.x)), my = mean(xs.map((p) => p.y));
    const b = xs.reduce((t, p) => t + (p.x - mx) * (p.y - my), 0) / xs.reduce((t, p) => t + (p.x - mx) ** 2, 0);
    out[cc] = { a: my - b * mx, b };
  }
  return out;
}

/** 从榜单历史里取出每个品类的观测 */
function factsOf(snaps: Snapshot[], overall: MoneyModel["overall"], games: Set<number>): CatFacts[] {
  const top = topRanks(snaps, games), cats = Map.groupBy(snaps.filter((s) => s.genreId !== 0 && s.genreId !== GAMES_GENRE_ID && s.appIds.length), (s) => `${s.country}:${s.genreId}`);
  return [...cats].map(([key, days]): CatFacts => {
    const cc = days[0]!.country, at = new Map(days.map((s) => [s.date, new Map(s.appIds.map((id, i) => [id, i + 1]))]));
    const byApp = new Map<number, { n: number; lr: number[]; lusd: number[] }>();
    const diffs: number[][] = BANDS.map(() => []);
    const glue = Array.from({ length: 10 }, () => [0, 0]); // 每 10 名一段：相邻两个 App 第二天还挨着的次数、总次数
    for (const { date, appIds } of days) {
      const over = top.get(`${cc}:${date}`), next = at.get(nextDay(date));
      appIds.forEach((id, i) => {
        const e = byApp.get(id) ?? { n: 0, lr: [], lusd: [] }, q = over?.get(id);
        byApp.set(id, e); e.n++;
        if (q !== undefined) { e.lr.push(Math.log(i + 1)); e.lusd.push(Math.log(topUsd({ overall }, cc, q))); }
        if (!next) return;
        const r = i + 1;
        BANDS.forEach((b, bi) => { if (r >= b.lo && r < b.hi) diffs[bi]!.push(Math.log((next.get(id) ?? 150) / r)); });
        const n0 = next.get(id), n1 = appIds[i + 1] === undefined ? undefined : next.get(appIds[i + 1]!);
        if (n0 !== undefined && n1 !== undefined) { const g = glue[Math.min(9, Math.floor(i / 10))]!; g[1]!++; if (n1 - n0 === 1) g[0]!++; }
      });
    }
    // 大品类越往后名次越乱，「天天挨着」的比例一路降到几个百分点；小品类降到底以后又升上来。
    // 从第 21 名起、过了最低的那一段以后，连续两段都有两成以上，就是从这里开始按固定顺序排的
    let cut = 100;
    const share = glue.map(([a, b]) => (b! > 0 ? a! / b! : 0));
    for (let i = 2; i < 9; i++) if (share[i]! >= 0.2 && share[i + 1]! >= 0.2 && Math.min(...share.slice(0, i)) < share[i]! * 0.8) { cut = i * 10; break; }
    const apps = [...byApp.values()];
    return {
      key, cc, cut, top: apps.reduce((t, e) => t + e.lr.length, 0) / days.length,
      // 偶尔才进总榜的，只在冲高的那天看得见，拿它们定线会偏高
      links: apps.filter((e) => e.lr.length && e.lr.length >= e.n * 0.8).map((e) => ({ lr: mean(e.lr), lusd: mean(e.lusd), days: e.lr.length })),
      jitter: diffs.map((xs) => (xs.length >= 60 ? robustVar(xs) : null)),
    };
  });
}

/** 品类线的加权最小二乘：log 收入 = a − β·log 名次，β 带先验 */
function fitLine(obs: Obs[], cc: Cc): { a: number; beta: number } | null {
  if (!obs.length) return null;
  // 先验写成对 β 的一个观测；两个未知数的正规方程
  let sw = 0, sx = 0, sy = 0, sxx = 1 / BETA.sd[cc] ** 2, sxy = -BETA.mean / BETA.sd[cc] ** 2;
  for (const o of obs) { const w = 1 / o.sd ** 2; sw += w; sx += w * o.lr; sy += w * o.lusd; sxx += w * o.lr ** 2; sxy += w * o.lr * o.lusd; }
  const det = sw * sxx - sx * sx;
  const a = (sy * sxx - sx * sxy) / det;
  return { a, beta: -(sw * sxy - sx * sy) / det };
}

const lusd100 = (cc: Cc) => Math.log(OVERALL[cc].usd100);
/**
 * 接总榜的观测。同品类几个 App 的误差不独立（都压在总榜那条线上），给一个共同的下限。
 * 交界那一点最准：总榜和品类榜的先后几乎完全一致（4,196 对里 8 对相反），所以进得了总榜的正好是品类前 k 名
 */
const linkObs = (f: CatFacts): Obs[] => [
  ...f.links.map((l) => ({ lr: l.lr, lusd: l.lusd, sd: Math.sqrt(0.3 ** 2 + 0.25 ** 2 * f.links.length + 1 / l.days) })),
  ...(f.top >= 0.5 ? [{ lr: Math.log(f.top + 0.5), lusd: lusd100(f.cc), sd: 0.4 / (f.top + 0.5) + 0.05 }] : []),
];

/** 抖动里需求本身的波动（s0）和泊松项的常数（A，方差 = s0 + A ÷ 月收入）。A 里有单价：单子越贵，同样的收入单数越少、抖得越厉害，三国单价差一倍，所以一国一个 */
export type Jitter = { s0: number; A: Partial<Record<Cc, number>>; n: number };
function fitJitter(facts: CatFacts[]): Jitter {
  const pts = facts.filter((f) => f.top >= 1 && f.jitter[1] !== null && f.cut === 100).map((f) => {
    const l = fitLine(linkObs(f), f.cc)!;
    return { cc: f.cc, v: f.jitter[1]!, x: Math.exp(-(l.a - l.beta * Math.log(BANDS[1].at))) }; // x = 1 ÷ 第 45 名的月收入
  });
  const s0 = Math.min(...pts.map((p) => p.v)) * 0.9, seen = pts.filter((p) => p.v > s0 * 1.5).map((p) => ({ cc: p.cc, A: (p.v - s0) / p.x }));
  return { s0, n: pts.length, A: Object.fromEntries(CCS.flatMap((cc) => { const own = seen.filter((p) => p.cc === cc), xs = own.length ? own : seen; return xs.length ? [[cc, median(xs.map((p) => p.A))]] : []; })) };
}

type Anchor = { lr: number; lusd: number };
/**
 * 付费榜：先把品类付费榜接到总付费榜（同一天同时在两张榜上的 App），再用没有内购的 App 定一天卖几份。
 * pure：`国家:id` → 单价（美元），只收商店页查过、确实没有内购的。
 * 返回每个品类付费榜的线，和给品类畅销榜用的观测（名次的对数、下载收入的对数）。
 */
function fitPaid(paid: Snapshot[], gross: Snapshot[], m: MoneyModel, pure: Map<string, number>, games: Set<number>): { paid: Record<string, PaidCurve>; anchors: Map<string, Anchor[]> } {
  const index = (xs: Snapshot[]) => new Map(xs.map((s) => [`${s.country}:${s.genreId}:${s.date}`, new Map(s.appIds.map((id, i) => [id, i + 1]))]));
  const G = index(gross), P = index(paid), top = topRanks(gross, games);
  type Seen = { off: number[]; units: number[]; lr: number[] };
  const seen = new Map<string, Map<number, Seen>>();
  for (const s of paid) {
    if (s.genreId === 0) continue;
    const k = `${s.country}:${s.genreId}`, day = `${k}:${s.date}`, all = P.get(`${s.country}:0:${s.date}`), g = G.get(day), o = top.get(`${s.country}:${s.date}`);
    const e = seen.get(k) ?? new Map<number, Seen>();
    seen.set(k, e);
    s.appIds.forEach((id, i) => {
      const x = e.get(id) ?? { off: [], units: [], lr: [] }, lr = Math.log(i + 1), r0 = all?.get(id);
      e.set(id, x);
      if (r0 !== undefined) x.off.push(PAID_BETA * (lr - Math.log(r0))); // 品类线比总榜线低多少
      const price = pure.get(`${s.country}:${id}`), rg = g?.get(id);
      if (!price || rg === undefined || rg > (m.curves[k]?.cut ?? 0)) return; // 榜尾那段的线是用付费榜定的，不能反过来定付费榜
      const usd = monthlyUsd(m, s.country, s.genreId, rg, o?.get(id) ?? null);
      if (usd > 0) { x.units.push(Math.log(usd / 30 / price) + PAID_BETA * lr); x.lr.push(Math.log(rg)); }
    });
  }
  const out: Record<string, PaidCurve> = {}, anchors = new Map<string, Anchor[]>();
  for (const cc of CCS) {
    const keys = [...seen.keys()].filter((k) => k.startsWith(cc));
    const off = new Map(keys.flatMap((k) => { const xs = [...seen.get(k)!.values()].filter((x) => x.off.length).map((x) => mean(x.off)); return xs.length ? [[k, { at: median(xs), n: xs.length }] as const] : []; }));
    // 没有一个 App 上得了总付费榜的品类，比上得了的里面最小的还小
    const low = Math.min(...[...off.values()].map((x) => x.at));
    const offOf = (k: string) => off.get(k)?.at ?? low;
    // 总付费榜第 1 名一天卖几份：每个没有内购的 App 给一票，取中位数。个别品类的畅销榜线偏了，不影响它
    const votes = keys.flatMap((k) => [...seen.get(k)!.values()].filter((x) => x.units.length).map((x) => mean(x.units) - offOf(k)));
    if (votes.length < 5) continue;
    const first = median(votes);
    for (const k of keys) {
      out[k] = { units10: Math.round(10 * Math.exp(first + offOf(k)) / 10 ** PAID_BETA) / 10, links: off.get(k)?.n ?? 0 };
      if (off.has(k)) anchors.set(k, [...seen.get(k)!.values()].filter((x) => x.units.length).map((x) => {
        const lr = mean(x.lr), c = m.curves[k]!, implied = mean(x.units) - (first + offOf(k)); // 畅销榜折出来的比付费榜折出来的高多少
        return { lr, lusd: Math.log(usdAtRank(c, Math.exp(lr))) - implied };
      }));
    }
  }
  return { paid: out, anchors };
}

/** games：游戏的 id。总榜的名次要去掉它们再数 */
export function fitMoney(snaps: Snapshot[], { games, ...paid }: { games: Set<number>; snaps: Snapshot[]; pure: Map<string, number> }): Required<MoneyModel> & { jitter: Jitter } {
  const overall = fitOverall(snaps, games), facts = factsOf(snaps, overall, games), jit = fitJitter(facts);
  const fit = (anchors: Map<string, Anchor[]>) => {
    const curves: Record<string, Curve> = {};
    for (const f of facts) {
      const obs = linkObs(f), A = jit.A[f.cc] ?? 0;
      BANDS.forEach((b, i) => {
        const v = f.jitter[i];
        if (v == null || b.hi > f.cut) return; // 固定顺序排的那一段混进来，抖动会变小，看着像赚得更多
        // 抖动接近需求本身的波动时，几乎不含收入信息：误差放大
        const signal = v - jit.s0;
        if (!(A > 0) || signal <= 0 || signal < jit.s0 * 0.25) return;
        obs.push({ lr: Math.log(b.at), lusd: Math.log(A / signal), sd: 0.8 * (1 + jit.s0 / signal) });
      });
      // 同品类几个 App 共用一条付费榜的线，误差不独立，也给一个共同的下限
      const xs = (anchors.get(f.key) ?? []).filter((x) => x.lr <= Math.log(f.cut)), fix = f.cc === "us" ? US_GENRE[Number(f.key.slice(3))] ?? 1 : 1;
      for (const x of xs) obs.push({ lr: x.lr, lusd: x.lusd - Math.log(fix), sd: Math.sqrt(0.7 ** 2 + 0.6 ** 2 * xs.length) });
      let l = fitLine(obs, f.cc);
      // 从没有 App 进过总榜的品类，第 1 名也到不了总榜第 100 名
      if (l && f.top < 0.5 && l.a > lusd100(f.cc)) l = fitLine([...obs, { lr: 0, lusd: lusd100(f.cc), sd: 0.25 }], f.cc);
      if (!l) continue;
      curves[f.key] = { usd10: Math.round(fix * Math.exp(l.a - l.beta * Math.log(10))), beta: Math.round(l.beta * 100) / 100, cut: f.cut, top: Math.round(f.top * 10) / 10, jitter: f.jitter[1] ?? null };
    }
    return curves;
  };
  let curves = fit(new Map());
  // 两条线互相校准，来回三遍就不动了
  let p = fitPaid(paid.snaps, snaps, { curves, overall }, paid.pure, games);
  for (let i = 0; i < 3; i++) { curves = fit(p.anchors); p = fitPaid(paid.snaps, snaps, { curves, overall }, paid.pure, games); }
  return { curves, overall, paid: p.paid, jitter: jit };
}

/**
 * 不在畅销榜前 100 的日子，收入按第 100 名的多少倍估。榜单只给前 100，所以把榜人为截到前 40 来量：
 * 掉出前 40 的那天它实际在 41 到 100 名的哪里是知道的（2026-12-23，33 天，6 万多个 App×天；掉出前 100 的按第 100 名的 0.35 倍）。
 * 行：每 30 天里在榜几天（1、2–3、4–7、8–15、16–22、23 以上）；列：离最近一个在榜的日子几天（1、2–3、4–7、8–14、15 以上）。
 * 之前一律按 0.5，偶尔露一两天面的 App 会被高估近一倍。
 */
const OFF = [
  [0.5, 0.31, 0.27, 0.25, 0.25],
  [0.56, 0.37, 0.32, 0.29, 0.26],
  [0.66, 0.49, 0.43, 0.38, 0.34],
  [0.74, 0.61, 0.53, 0.42, 0.36],
  [0.81, 0.67, 0.53, 0.42, 0.36],
  [0.84, 0.68, 0.53, 0.42, 0.36],
] as const;
const row = (k: number) => (k < 1.5 ? 0 : k < 3.5 ? 1 : k < 7.5 ? 2 : k < 15.5 ? 3 : k < 22.5 ? 4 : 5);
const col = (d: number) => (d <= 1 ? 0 : d <= 3 ? 1 : d <= 7 ? 2 : d <= 14 ? 3 : 4);
/** on：上架以后每个采到的日子在不在榜。返回每天的倍数，在榜的日子是 1 */
export function offChart(on: boolean[]): number[] {
  const k = (30 * on.filter(Boolean).length) / Math.max(1, on.length);
  const at = on.flatMap((x, i) => (x ? [i] : []));
  return on.map((x, i) => (x ? 1 : at.length ? OFF[row(k)]![col(Math.min(...at.map((j) => Math.abs(j - i))))]! : 0));
}

/**
 * 每天取自己和前后各一天的中位数（两头只有两个数就取平均）。
 * 品类前几名之间的收入差得很陡，某天从第 3 冲到第 1 又回来，折算出来会跳三倍再跳回去，真实收入不会这样
 */
export const steady = (xs: number[]): number[] => xs.map((x, i) => (xs.length < 2 ? x : median(xs.slice(Math.max(0, i - 1), i + 2))));

/** 连着这些天不在榜，就看不出还赚不赚钱了：算没有收入 */
export const FADE_DAYS = 7;

/**
 * 一个 App 在一个国家每天的月化收入。全站的收入、涨跌、走势都从这一条线算，不另立口径。
 * live：上架以后采到了榜单的日子（升序）；at：看得见收入的日子（在畅销榜，或者在付费榜）各是多少；base：看不见时按它的多少倍补（品类畅销榜第 100 名的收入）。
 * 第一次看见以前和掉榜以后用同一张倍数表补。原来第一次看见以前算 0、掉榜以后逐日减到 0，
 * 拿截到前 40 名的榜单检验（2026-12-26，10,313 个 App×天，前 100 名算出来的当答案）：
 *   刚上榜三天内的，中位偏高 1.62 倍 → 偏低到 0.93；掉榜 4–6 天的，中位 0.61 倍 → 0.81；误差最大的一成至少差 1.46 倍 → 1.30
 */
export function dailyUsd(live: string[], at: Map<string, number>, base: number): number[] {
  const on = live.map((d) => at.has(d)), first = on.indexOf(true), mult = offChart(on), raw = live.map((d, i) => at.get(d) ?? base * mult[i]!);
  if (first < 0) return raw;
  // 平滑只看第一次看得见以后的：今天刚上榜的，不和昨天补出来的数取平均
  const s = steady(raw.slice(first));
  return raw.map((r, i) => (on[i] ? s[i - first]! : r));
}

/**
 * 站在第 k 天（默认最后一天）看，一个月赚多少：那天以前 7 天的平均。这 7 天一天都看不见就是 0（已经掉出去了）。
 * series 里 -1 是没采到、0 是还没上架，都不算进平均
 */
export function usdOn({ series, seen }: Line, k = series.length - 1): number {
  const from = Math.max(0, k - FADE_DAYS + 1);
  if (!seen.slice(from, k + 1).some(Boolean)) return 0;
  const xs = series.slice(from, k + 1).filter((x) => x > 0);
  return xs.length ? mean(xs) : 0;
}

/** 一个 App 最近 35 天的收入：最后一天是今天，没采到的那天是 -1，上架前是 0；seen 是那天看不看得见 */
export type Line = { series: number[]; seen: boolean[] };

/** 两头的钱里，当天榜上看得见的要占到这么多，才说涨跌 */
export const SEEN_SHARE = 0.8;
/**
 * 三周前按同一把尺子是多少：现在的数 ÷ 涨跌倍数，和现在的数直接相比就是涨跌。看得见的钱不到八成、或者那时什么都没有，是 null，不说涨跌。
 * 回测（2026-12-25，把榜单截到前 40 名，拿前 100 名算的涨跌当答案，4 天、1,693 个赛道次）。实际持平却报大涨大跌的，和误差最大的那 5% 至少差多少：
 *   第一次上榜以前算 0、掉榜以后减到 0 是 11%、68%；只比两头都在榜的 7%、52%；两头都补 5%、31%；再要求八成看得见（剩 1,377 个）3%、21%
 */
export function beforeUsd(now: number, rows: Line[]): number | null {
  let a = 0, b = 0, visible = 0;
  for (const r of rows) {
    const xs = r.series, n = xs.length;
    const part = (from: number, to: number) => {
      const days = xs.flatMap((x, i) => (x >= 0 && i >= n - to && i < n - from ? [i] : [])), per = 1 / Math.max(1, days.length);
      visible += days.reduce((t, i) => t + (r.seen[i] ? xs[i]! : 0), 0) * per;
      return days.reduce((t, i) => t + xs[i]!, 0) * per;
    };
    a += part(0, 7); b += part(21, 28);
  }
  return a > 0 && b > 0 && visible / (a + b) >= SEEN_SHARE ? Math.round((now * b) / a) : null;
}
