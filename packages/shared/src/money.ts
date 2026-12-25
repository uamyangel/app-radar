/**
 * 畅销榜名次 → 月收入（docs/market-method.md 第 3 节）。只做算术，不碰数据库。
 *
 * 收入随名次按幂律下降：收入 ≈ K × 名次^(-β)。每个国家的总畅销榜一条线，每个品类畅销榜一条线。品类线用两种互相独立的观测来定：
 *   1. 接总榜：同一天同时在总榜和品类榜上的 App，收入只有一个，两条线在那里相交。只覆盖品类头部
 *   2. 名次抖动：一天只卖出几单的 App，多一单少一单名次就大变；卖几千单的名次很稳。
 *      抖动的方差 = 需求本身的波动 + 常数 ÷ 收入（泊松噪声），常数由接得上总榜的品类拟合。覆盖品类中段和尾部
 *   3. 付费榜：没有内购的 App 收入就是下载费。总付费榜的名次换成一天卖几份，乘单价，和它在品类畅销榜上折出的收入应该相等。覆盖中段和尾部
 * 绝对值（每国总榜第 100 名一个月多少钱）用公开披露过收入的 App 定，见 OVERALL。
 * 小品类的榜尾卖得很少，大半按固定顺序排，相邻两个 App 天天挨在一起。查出来从哪一名开始，之后收入按陡得多的 TAIL 往下掉。
 */
import { CCS, type Cc } from "./markets.ts";

export type Curve = {
  /** 第 10 名的月收入（美元） */
  usd10: number;
  beta: number;
  /** 这个名次之后大半按固定顺序排，卖得很少：收入掉得更快，名次抖动也不再说明收入 */
  cut: number;
  /** 接总榜用到几个 App；第 30–70 名的抖动方差 */
  links: number;
  jitter: number | null;
};
/** 付费榜一条线：第 10 名一天卖几份；links：接总付费榜用到几个 App */
export type PaidCurve = { units10: number; links: number };
export type MoneyModel = { curves: Record<string, Curve>; paid?: Record<string, PaidCurve> };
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
 * 美区各品类的修正：用 49 个公开过的单品收入（不在总榜上的）和模型的比值收缩得来，没列的是 1。
 * 健康和教育的公开数字多在年底旺季，只按一半的幅度修。日区、中区没有足够的公开数字，不修
 */
const US_GENRE: Record<number, number> = { 6013: 2, 6017: 1.8, 6002: 1.5, 6012: 1.2, 6000: 1.4, 6018: 0.95, 6015: 0.85, 6024: 0.8, 6023: 0.7, 6009: 0.6 };
/** 和公开数字核对的结果（2026-12-23）：留一验证的典型误差倍数和点数。页面上照实写 */
export const MONEY_ERROR = { us: { x: 1.6, n: 49 }, jp: { x: 3, n: 3 }, cn: { x: 3, n: 1 } } as const;
/** 品类内幂指数的先验。美国收得紧，用公开收入核对过；日区、中区没核对过，让观测多说了算 */
const BETA = { mean: 1.15, sd: { us: 0.15, jp: 0.25, cn: 0.25 } as Record<Cc, number> };

export const usdAtOverall = (cc: Cc, rank: number) => OVERALL[cc].usd100 * (100 / rank) ** OVERALL[cc].alpha;
/** 榜尾（cut 之后）的幂指数：9 个小品类里 120 个没有内购的付费 App，付费榜折出来的收入随畅销榜名次掉多快（-2.8±0.3，2026-12-24） */
const TAIL = 2.8;
export const usdAtRank = (c: Curve, rank: number) => c.usd10 * (10 / Math.min(rank, c.cut)) ** c.beta * (rank > c.cut ? (c.cut / rank) ** TAIL : 1);

/** 一个 App 某天的月化收入：在总榜上就按总榜的名次；否则按品类榜的名次，但不会高过总榜第 100 名 */
export function monthlyUsd(m: MoneyModel, cc: Cc, genre: number, rank: number | null, overallRank: number | null): number {
  if (overallRank !== null) return usdAtOverall(cc, overallRank);
  const c = rank === null ? undefined : m.curves[`${cc}:${genre}`];
  return c ? Math.min(usdAtRank(c, rank!), OVERALL[cc].usd100) : 0;
}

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

type CatFacts = {
  key: string; cc: Cc;
  links: { lr: number; lusd: number; days: number }[]; // 每个接得上的 App：品类名次的对数、总榜换出来的收入的对数
  jitter: (number | null)[]; // 对应 BANDS
  cut: number;
};

/** 从榜单历史里取出每个品类的观测 */
export function factsOf(snaps: Snapshot[]): CatFacts[] {
  const at = new Map<string, Map<number, number>>(); // `cc:g:date` → appId → rank
  const lists = new Map<string, number[]>();
  const cats = new Map<string, { cc: Cc; g: number; dates: string[] }>();
  for (const s of snaps) {
    const k = `${s.country}:${s.genreId}`;
    at.set(`${k}:${s.date}`, new Map(s.appIds.map((id, i) => [id, i + 1])));
    lists.set(`${k}:${s.date}`, s.appIds);
    if (!cats.has(k)) cats.set(k, { cc: s.country, g: s.genreId, dates: [] });
    cats.get(k)!.dates.push(s.date);
  }
  const out: CatFacts[] = [];
  for (const [key, c] of cats) {
    if (c.g === 0) continue;
    const byApp = new Map<number, { lr: number[]; lusd: number[] }>();
    const diffs: number[][] = BANDS.map(() => []);
    const glue = Array.from({ length: 10 }, () => [0, 0]); // 每 10 名一段：相邻两个 App 第二天还挨着的次数、总次数
    for (const d of c.dates) {
      const list = lists.get(`${key}:${d}`)!;
      const overall = at.get(`${c.cc}:0:${d}`);
      list.forEach((id, i) => {
        const o = overall?.get(id);
        if (o === undefined) return;
        const e = byApp.get(id) ?? { lr: [], lusd: [] };
        e.lr.push(Math.log(i + 1)); e.lusd.push(Math.log(usdAtOverall(c.cc, o)));
        byApp.set(id, e);
      });
      const next = at.get(`${key}:${nextDay(d)}`);
      if (!next) continue;
      list.forEach((id, i) => {
        const r = i + 1;
        BANDS.forEach((b, bi) => { if (r >= b.lo && r < b.hi) diffs[bi]!.push(Math.log((next.get(id) ?? 150) / r)); });
        const n0 = next.get(id), n1 = list[i + 1] === undefined ? undefined : next.get(list[i + 1]!);
        if (n0 !== undefined && n1 !== undefined) { const g = glue[Math.min(9, Math.floor(i / 10))]!; g[1]!++; if (n1 - n0 === 1) g[0]!++; }
      });
    }
    // 大品类越往后名次越乱，「天天挨着」的比例一路降到几个百分点；小品类降到底以后又升上来。
    // 从第 21 名起、过了最低的那一段以后，连续两段都有两成以上，就是从这里开始按固定顺序排的
    let cut = 100;
    const share = glue.map(([a, b]) => (b! > 0 ? a! / b! : 0));
    for (let i = 2; i < 9; i++) if (share[i]! >= 0.2 && share[i + 1]! >= 0.2 && Math.min(...share.slice(0, i)) < share[i]! * 0.8) { cut = i * 10; break; }
    out.push({
      key, cc: c.cc, cut,
      links: [...byApp.values()].map((e) => ({ lr: mean(e.lr), lusd: mean(e.lusd), days: e.lr.length })),
      jitter: diffs.map((xs) => (xs.length >= 60 ? robustVar(xs) : null)),
    });
  }
  return out;
}

/** 品类线的加权最小二乘：log 收入 = a − β·log 名次，β 带先验 */
function fitLine(obs: { lr: number; lusd: number; sd: number }[], cc: Cc): { a: number; beta: number } | null {
  if (!obs.length) return null;
  // 先验写成对 β 的一个观测；两个未知数的正规方程
  let sw = 0, sx = 0, sy = 0, sxx = 1 / BETA.sd[cc] ** 2, sxy = -BETA.mean / BETA.sd[cc] ** 2;
  for (const o of obs) { const w = 1 / o.sd ** 2; sw += w; sx += w * o.lr; sy += w * o.lusd; sxx += w * o.lr ** 2; sxy += w * o.lr * o.lusd; }
  const det = sw * sxx - sx * sx;
  const a = (sy * sxx - sx * sxy) / det;
  return { a, beta: -(sw * sxy - sx * sy) / det };
}

/** 接总榜的观测：同品类几个 App 的误差不独立（都压在总榜那条线上），给一个共同的下限 */
const linkObs = (f: CatFacts) => f.links.map((l) => ({ lr: l.lr, lusd: l.lusd, sd: Math.sqrt(0.3 ** 2 + 0.25 ** 2 * f.links.length + 1 / l.days) }));

/** 抖动里需求本身的波动（s0）和泊松项的常数（A，方差 = s0 + A ÷ 月收入），用接得上 3 个以上 App 的品类拟合 */
export function fitJitter(facts: CatFacts[]): { s0: number; A: number; n: number } {
  const pts = facts.filter((f) => f.links.length >= 3 && f.jitter[1] !== null && f.cut === 100).map((f) => {
    const l = fitLine(linkObs(f), f.cc)!;
    return { v: f.jitter[1]!, x: Math.exp(-(l.a - l.beta * Math.log(BANDS[1].at))) }; // x = 1 ÷ 第 45 名的月收入
  });
  const s0 = Math.min(...pts.map((p) => p.v)) * 0.9;
  return { s0, A: median(pts.filter((p) => p.v > s0 * 1.5).map((p) => (p.v - s0) / p.x)), n: pts.length };
}

type Anchor = { lr: number; lusd: number };
/**
 * 付费榜：先把品类付费榜接到总付费榜（同一天同时在两张榜上的 App），再用没有内购的 App 定一天卖几份。
 * pure：`国家:id` → 单价（美元），只收商店页查过、确实没有内购的。
 * 返回每个品类付费榜的线，和给品类畅销榜用的观测（名次的对数、下载收入的对数）。
 */
export function fitPaid(paid: Snapshot[], gross: Snapshot[], m: MoneyModel, pure: Map<string, number>): { paid: Record<string, PaidCurve>; anchors: Map<string, Anchor[]> } {
  const index = (xs: Snapshot[]) => new Map(xs.map((s) => [`${s.country}:${s.genreId}:${s.date}`, new Map(s.appIds.map((id, i) => [id, i + 1]))]));
  const G = index(gross), P = index(paid);
  type Seen = { off: number[]; units: number[]; lr: number[] };
  const seen = new Map<string, Map<number, Seen>>();
  for (const s of paid) {
    if (s.genreId === 0) continue;
    const k = `${s.country}:${s.genreId}`, day = `${k}:${s.date}`, all = P.get(`${s.country}:0:${s.date}`), g = G.get(day), o = G.get(`${s.country}:0:${s.date}`);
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
    const top = median(votes);
    for (const k of keys) {
      out[k] = { units10: Math.round(10 * Math.exp(top + offOf(k)) / 10 ** PAID_BETA) / 10, links: off.get(k)?.n ?? 0 };
      if (off.has(k)) anchors.set(k, [...seen.get(k)!.values()].filter((x) => x.units.length).map((x) => {
        const lr = mean(x.lr), c = m.curves[k]!, implied = mean(x.units) - (top + offOf(k)); // 畅销榜折出来的比付费榜折出来的高多少
        return { lr, lusd: Math.log(usdAtRank(c, Math.exp(lr))) - implied };
      }));
    }
  }
  return { paid: out, anchors };
}

export function fitMoney(snaps: Snapshot[], paid?: { snaps: Snapshot[]; pure: Map<string, number> }): MoneyModel & { jitter: { s0: number; A: number; n: number } } {
  const facts = factsOf(snaps);
  const jit = fitJitter(facts);
  const fit = (anchors: Map<string, Anchor[]>) => {
    const curves: Record<string, Curve> = {};
    for (const f of facts) {
      const obs = linkObs(f);
      BANDS.forEach((b, i) => {
        const v = f.jitter[i];
        if (v == null || b.hi > f.cut) return; // 固定顺序排的那一段混进来，抖动会变小，看着像赚得更多
        // 抖动接近需求本身的波动时，几乎不含收入信息：误差放大
        const signal = v - jit.s0;
        if (!(jit.A > 0) || signal <= 0 || signal < jit.s0 * 0.25) return;
        obs.push({ lr: Math.log(b.at), lusd: Math.log(jit.A / signal), sd: 0.45 * (1 + jit.s0 / signal) });
      });
      // 同品类几个 App 共用一条付费榜的线，误差不独立，也给一个共同的下限
      const xs = (anchors.get(f.key) ?? []).filter((x) => x.lr <= Math.log(f.cut)), fix = f.cc === "us" ? US_GENRE[Number(f.key.slice(3))] ?? 1 : 1;
      for (const x of xs) obs.push({ lr: x.lr, lusd: x.lusd - Math.log(fix), sd: Math.sqrt(0.7 ** 2 + 0.6 ** 2 * xs.length) });
      const l = fitLine(obs, f.cc);
      if (!l) continue;
      curves[f.key] = { usd10: Math.round(fix * Math.exp(l.a - l.beta * Math.log(10))), beta: Math.round(l.beta * 100) / 100, cut: f.cut, links: f.links.length, jitter: f.jitter[1] ?? null };
    }
    return curves;
  };
  let curves = fit(new Map());
  if (!paid) return { curves, jitter: jit };
  // 两条线互相校准，来回三遍就不动了
  let p = fitPaid(paid.snaps, snaps, { curves }, paid.pure);
  for (let i = 0; i < 3; i++) { curves = fit(p.anchors); p = fitPaid(paid.snaps, snaps, { curves }, paid.pure); }
  return { curves, paid: p.paid, jitter: jit };
}
export { CCS };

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

const apart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;
/** 连着这些天不在榜，就看不出还赚不赚钱了：不再补，算没有收入 */
export const FADE_DAYS = 7;

/**
 * 看不见的那天按多大比例补。前后都看得见、中间断了不到 7 天的，是在第 100 名上下进出，全补；
 * 掉出去以后没再回来的，越久越不像还在赚（隔 1 天还有 63% 会回来，隔 7 天只剩 31%），一周里逐日减到 0
 */
function fade(d: string, days: string[]): number {
  let before = Infinity, after = Infinity;
  for (const x of days) if (x < d) before = Math.min(before, apart(x, d)); else after = Math.min(after, apart(x, d));
  return before + after <= FADE_DAYS ? 1 : Math.max(0, 1 - Math.min(before, after) / FADE_DAYS);
}

/**
 * 一个 App 在一个国家每天的月化收入。全站的收入、排名、走势都从这一条线算，不另立口径。
 * live：上架以后采到了榜单的日子（升序）；at：看得见收入的日子（在畅销榜，或者在付费榜）各是多少；floor：品类畅销榜第 100 名的收入。
 * 第一次看见之前算 0（那时赚多少看不到）；看见之后又看不见的日子，按 offChart × fade 补。
 */
export function dailyUsd(live: string[], at: Map<string, number>, floor: number): number[] {
  const on = live.map((d) => at.has(d)), first = on.indexOf(true), mult = offChart(on), days = live.filter((d) => at.has(d));
  const raw = live.map((d, i) => at.get(d) ?? (i > first && first >= 0 ? floor * mult[i]! * fade(d, days) : 0));
  // 从第一次看见的那天起才平滑：把之前的 0 算进去，今天刚上榜的会被减掉一半
  if (first < 0) return raw;
  const s = steady(raw.slice(first));
  return raw.map((r, i) => (i < first || r === 0 ? 0 : s[i - first]!));
}

/** 现在一个月赚多少：最近 7 天里、第一次上榜以后的平均；这 7 天一天都没上榜就是 0（已经掉出去了） */
export function nowUsd(live: string[], at: Map<string, number>, usd: number[], asOf: string): number {
  const first = live.findIndex((d) => at.has(d)), idx = live.flatMap((d, i) => (i >= first && apart(d, asOf) < FADE_DAYS ? [i] : []));
  if (first < 0 || !idx.some((i) => at.has(live[i]!))) return 0;
  return idx.reduce((n, i) => n + usd[i]!, 0) / idx.length;
}

/**
 * 比涨跌用的每天收入。dailyUsd 估的是「现在赚多少」：第一次上榜以前算 0，掉榜以后逐日减到 0。拿它的两头相除，
 * 刚上榜的 App 会把整个赛道抬成大涨：它三周前多半也在赚，只是看不见。所以比涨跌时，两头看不见的日子用同一张倍数表补。
 * xs：上架以后每个采到的日子的收入（dailyUsd）；on：那天看不看得见；base：看不见时按它的多少倍补（品类第 100 名的收入）
 */
export function evenUsd(xs: number[], on: boolean[], base: number): number[] {
  const mult = offChart(on);
  return xs.map((x, i) => (on[i] ? x : base * mult[i]!));
}

/** 一个 App 最近 35 天的收入：最后一天是今天，没采到的那天是 -1，上架前是 0。from 是上架那天的位置，早就上架的是 0；floor 是品类第 100 名的收入 */
export type Line = { series: number[]; seen: boolean[]; floor: number; from: number };
/** 换成比涨跌用的（evenUsd），天数不变 */
export function evenLine(r: Line): number[] {
  const live = r.series.flatMap((x, i) => (x >= 0 && (r.seen[i] || i >= r.from) ? [i] : [])), xs = live.map((i) => r.series[i]!), on = live.map((i) => r.seen[i]!);
  // 只在付费榜上的，看得见时就不到第 100 名那么多，看不见时更不会多
  const base = Math.min(r.floor > 0 ? r.floor : Infinity, ...xs.filter((_, k) => on[k])), even = evenUsd(xs, on, Number.isFinite(base) ? base : 0), out: number[] = r.series.map((x) => (x < 0 ? -1 : 0));
  live.forEach((i, k) => { out[i] = even[k]!; });
  return out;
}

/** 两头的钱里，当天榜上看得见的要占到这么多，才说涨跌 */
export const SEEN_SHARE = 0.8;
/**
 * 三周前按同一把尺子是多少：现在的数 ÷ 涨跌倍数，和现在的数直接相比就是涨跌。看得见的钱不到八成、或者那时什么都没有，是 null，不说涨跌。
 * 回测（2026-12-25，把榜单截到前 40 名，拿前 100 名算的涨跌当答案，4 天、1,693 个赛道次）。实际持平却报大涨大跌的，和误差最大的那 5% 至少差多少：
 *   以前的算法 11%、68%；只比两头都在榜的 7%、52%；两头都补 5%、31%；再要求八成看得见（剩 1,377 个）3%、21%。单个 App 从 1.9% 降到 1.0%。
 */
export function beforeUsd(now: number, rows: Line[]): number | null {
  let a = 0, b = 0, visible = 0;
  for (const r of rows) {
    const xs = evenLine(r), n = xs.length;
    const part = (from: number, to: number) => {
      const days = xs.flatMap((x, i) => (x >= 0 && i >= n - to && i < n - from ? [i] : [])), per = 1 / Math.max(1, days.length);
      visible += days.reduce((t, i) => t + (r.seen[i] ? xs[i]! : 0), 0) * per;
      return days.reduce((t, i) => t + xs[i]!, 0) * per;
    };
    a += part(0, 7); b += part(21, 28);
  }
  return a > 0 && b > 0 && visible / (a + b) >= SEEN_SHARE ? Math.round((now * b) / a) : null;
}
