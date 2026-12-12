/**
 * 机会的先后（不调 AI）：把程序算得出来的几件事加成一个分，并写出每一项的依据，方便你不同意时知道是哪项。
 *   钱    30  各国本品类畅销榜最好名次（没上畅销榜看付费榜），按品类体量打折：本品类畅销榜在总畅销榜前 100 里有 5 个以上不打折，1–4 个打八折，一个都没有打六折
 *   势头  25  和 14 天前比，畅销榜（没有就付费榜）名次上去还是下来；近 7 天新增评分比上一周多一半以上再加分
 *   空间  25  小团队挤不挤得进去：同一类（模型筛过的搜索结果）过去 12 个月新上架几个、几个评分过 100；很多人试、没人跑出来的扣分，
 *             少有人做的加分；老牌多或新品扎堆的算拥挤，最多 5 分，也不进本周页的「先看」
 *   规模  10  最大的成员近 7 天新增评分约等于本品类畅销榜第几名；品类评分太少时不换算，换算出的名次和实际名次差 3 倍以上时只写对不上。
 *             换算出来不到第 100 名、或品类评分太少而最大的成员每周新增评分不到 20 的，不进「先看」和通知
 *   广度   5  几个国家在榜、而且每周新增评分至少 5 个
 *   相关   5  和你正在做的产品同一群用户
 * 个例（只有一个开发者、一个国家有事件）照常打分，但不进「先看」和通知。
 * 小团队难做（fit 步骤判断：网络效应、内容授权、监管、硬件、后端成本高、靠品牌或投放）：空间最多 5 分，不进「先看」和通知。
 * 不做的领域和噪声不排。卡片结论的分档（值得看 / 观察）不进分：复核成绩显示它还没有预测力。
 */
import { sql } from "drizzle-orm";
import type { Db } from "./db.ts";

export type Relevance = {
  checked: number; new12m: number; new12m100: number; new12m1000: number; established: number; top3Share: number | null;
  winners: { appId: number; name: string; released: string | null; ratings: number; price: number; currency: string | null }[];
  leaders: { appId: number; name: string; released: string | null; ratings: number; price: number; currency: string | null }[];
  capped: boolean;
};
export type Scale = { genreId: number; grossing10: number | null; grossing50: number | null; grossing100: number | null; paid10: number | null; paid50: number | null; curve?: (number | null)[] | null;
  /** 本品类畅销榜有几个 App 也在总畅销榜前 100（近 7 天平均） */
  overallTop100?: number | null };
export type PriorityCountry = {
  country: string; genreId: number | null;
  /** 名次是在哪个品类榜上取得的 */
  grossingGenre: number | null; paidGenre: number | null;
  grossing: number | null; paid: number | null; grossing0: number | null; paid0: number | null; had0: boolean;
  ratings7d: number | null; ratings7dPrev: number | null;
  /** 最大的一个成员的近 7 天新增评分（和单个 App 的参照比时用它） */
  ratings7dMax?: number | null;
  /** 给出名次的那个成员：名字、评分数、近 7 天新增评分。量按它算，不拿别的成员撑 */
  leadName?: string | null; leadRatings?: number | null; leadRatings7d?: number | null;
  /** 今天任一榜（含免费榜）的最好名次和榜，例如 "6008:free" */
  best?: number | null; bestChart?: string | null;
  relevance: Relevance | null; scale: Scale | null;
  /** 搜索词搜不到这个国家的任何成员 App 时是那几个词：同类数不可靠，不拿来判拥挤和空间 */
  searchMiss?: string[] | null;
};
export type PriorityInput = { id: number; verdict: string | null; noGo: string | null; near: boolean; hard?: string | null;
  /** 有事件的开发者数、国家数：都只有 1 个的是个例 */
  devs?: number; eventCountries?: number; countries: PriorityCountry[] };
export type Priority = {
  score: number | null; // 不排的为 null
  excluded: "no_go" | "skip" | null;
  /** 同类拥挤：小团队难挤进去，不进「先看」 */
  crowded: boolean;
  /** 量太小或看不出来：不进「先看」和通知 */
  small: boolean;
  /** 小团队难做的原因：不进「先看」和通知 */
  hard: string | null;
  /** 个例：只有一个开发者、一个国家的信号。不进「先看」和通知，机会页单独一栏，等第二个 App 或第二个国家出现 */
  single: boolean;
  /** 最大的成员相当于本品类畅销榜第几名的量；不到第 100 名或比不出来为 null */
  equivRank: number | null;
  /** 成员里有几个不同的开发者 */
  devs: number;
  /** 卡片分档（follow 值得看 = 信号真、原因从输入里看得清） */
  verdict: string | null;
  /** 只按名次排的键：主要国家的畅销榜名次越靠前越大，不在畅销榜的排在后面按付费榜（和回测的对照同一个键） */
  rankKey: number;
  parts: { money: number; momentum: number; space: number; scale: number; breadth: number; near: number };
  reasons: string[];
  /** 规模参照一句话（主要国家） */
  scaleText: string | null;
  main: string | null; // 主要国家
};

const CC: Record<string, string> = { us: "美", jp: "日", cn: "中" };

const moneyOf = (c: PriorityCountry) =>
  c.grossing !== null ? (c.grossing <= 10 ? 30 : c.grossing <= 25 ? 24 : c.grossing <= 50 ? 18 : 10)
  : c.paid !== null ? (c.paid <= 10 ? 8 : 4) : 0;

export function priorityOf(x: PriorityInput, genreName: (id: number) => string = String): Priority {
  const parts = { money: 0, momentum: 0, space: 0, scale: 0, breadth: 0, near: 0 };
  if (x.noGo) return { score: null, excluded: "no_go", crowded: false, small: false, hard: null, single: false, equivRank: null, devs: x.devs ?? 2, verdict: x.verdict, rankKey: 0, parts, reasons: [`你不做的领域：${x.noGo.replace(/（.*$/, "")}`], scaleText: null, main: null };
  if (x.verdict === "skip") return { score: null, excluded: "skip", crowded: false, small: false, hard: null, single: false, equivRank: null, devs: x.devs ?? 2, verdict: x.verdict, rankKey: 0, parts, reasons: [], scaleText: null, main: null };
  const reasons: string[] = [];
  const cs = x.countries;
  // 主要国家：钱最多的那个
  const main = [...cs].sort((a, b) => moneyOf(b) - moneyOf(a) || (b.ratings7d ?? 0) - (a.ratings7d ?? 0) || a.country.localeCompare(b.country))[0] ?? null;

  if (main) {
    // 品类体量：本品类畅销榜有几个 App 也在本国总畅销榜前 100。名次在这几个以内，本身就在总榜前 100
    const depth = main.scale?.overallTop100 ?? null;
    const factor = depth === null ? 1 : depth >= 5 ? 1 : depth >= 1 ? 0.8 : 0.6;
    parts.money = Math.round(moneyOf(main) * factor);
    const gname = (id: number | null) => (id !== null ? genreName(id) : "");
    const gg = gname(main.grossingGenre ?? main.genreId);
    if (main.grossing !== null) {
      reasons.push(`${CC[main.country]}${gg}畅销榜 #${main.grossing}`);
      // 只在有信息时写：品类整体小，或者这个名次本身就在总榜前 100
      if (depth === 0) reasons.push(`${gg}整个品类没有一个 App 进${CC[main.country]}总畅销榜前 100，品类小`);
      else if (depth !== null && main.grossing <= depth) reasons.push(`在${CC[main.country]}总畅销榜前 100 里`);
    }
    else if (main.paid !== null) reasons.push(`${CC[main.country]}${gname(main.paidGenre ?? main.genreId)}付费榜 #${main.paid}，没上畅销榜`);
    else {
      // 只在免费榜上的写出免费榜名次（写「不在榜」会和下面 App 行里的「中免费 #13 · 今天」打架）
      const free = cs.filter((c) => c.best != null && c.bestChart?.endsWith(":free")).sort((a, b) => a.best! - b.best!)[0];
      reasons.push(free ? `只在免费榜：${CC[free.country]}${gname(Number(free.bestChart!.split(":")[0]))}免费榜 #${free.best}，没上付费榜和畅销榜` : "今天各国都不在榜");
    }
  }

  // 势头：每个国家看畅销榜（没有就付费榜）和 14 天前比，取最好的
  let best = -1;
  let bestGain = -Infinity;
  let why = "";
  // 同分时取名次变化最大的那个国家（国家顺序不固定，不这样做依据会随机换）
  for (const c of [...cs].filter((c) => c.had0).sort((a, b) => a.country.localeCompare(b.country))) {
    const [now, then, chart] = c.grossing !== null || c.grossing0 !== null ? [c.grossing, c.grossing0, "畅销榜"] : [c.paid, c.paid0, "付费榜"];
    let m: number;
    let w: string;
    if (now !== null && then === null) { m = 20; w = `${CC[c.country]}新进${chart}`; }
    else if (now !== null && then !== null && then - now >= 10) { m = 20; w = `${CC[c.country]}${chart} 14 天上升 ${then - now} 名`; }
    else if (now !== null && then !== null && now - then >= 10) { m = 0; w = `${CC[c.country]}${chart} 14 天下降 ${now - then} 名`; }
    else if (now === null && then !== null) { m = 0; w = `${CC[c.country]}掉出${chart}`; }
    else if (now !== null) { m = 10; w = `${CC[c.country]}${chart}名次稳住`; }
    else continue;
    const gain = now !== null && then !== null ? then - now : now !== null ? 100 : -100;
    if (m > best || (m === best && gain > bestGain)) { best = m; bestGain = gain; why = w; }
  }
  if (best >= 0) { parts.momentum = best; reasons.push(why); }
  const accel = cs.find((c) => (c.ratings7d ?? 0) >= 20 && c.ratings7dPrev !== null && c.ratings7dPrev > 0 && (c.ratings7d ?? 0) >= c.ratings7dPrev * 1.5);
  if (accel) { parts.momentum = Math.min(25, parts.momentum + 5); reasons.push(`${CC[accel.country]}周新增评分 ${accel.ratings7dPrev} → ${accel.ratings7d}`); }

  // 空间：主要国家的同类，没有就任一有数据的国家（小团队难做的，最后最多 5 分）
  const rc = [main, ...cs].find((c) => c?.relevance) ?? null;
  const r = rc?.relevance ?? null;
  let crowded = false;
  // 拥挤：老牌多或新品扎堆，而且新人很少跑出来（不到 8%）或前 3 名占了同类评分的八成以上。
  // 新品多但一成左右跑出来的，说明新人挤得进去，不算拥挤
  const topOf = (x: Relevance) => Math.max(0, ...(x.leaders ?? []).map((l) => l.ratings), ...(x.winners ?? []).map((w) => w.ratings));
  // 同类里评分最多的不到 1000：没有谁真做起来，前 3 名占比高只是因为大家都小，不算挤（另写「没人跑出来」）
  const isCrowded = (x: Relevance) => {
    const ro = x.new12m >= 10 ? x.new12m100 / x.new12m : 0;
    return topOf(x) >= 1000 && (x.established >= 15 || x.new12m >= 40) && (ro < 0.08 || (x.top3Share ?? 0) >= 0.8);
  };
  // 只按钱所在的国家判拥挤（那是起量的地方，小团队可以只打那个市场）；别国的情况只作参考写出来
  if (r && isCrowded(r)) {
    crowded = true;
    parts.space = r.new12m > 0 && r.new12m100 / r.new12m >= 0.25 ? 5 : 2;
    reasons.push(`${CC[rc!.country]}同类拥挤：老牌 ${r.established} 个，近一年新上架 ${r.new12m} 个、${r.new12m100} 个过 100 评分${(r.top3Share ?? 0) >= 0.8 ? `，前 3 名占 ${Math.round(r.top3Share! * 100)}%` : ""}`);
  } else if (r) {
    const at = CC[rc!.country];
    if (r.new12m >= 5) {
      const rate = r.new12m100 / r.new12m;
      parts.space = rate >= 0.25 ? 22 : rate >= 0.1 ? 15 : rate > 0 ? 8 : 3;
      reasons.push(`${at}同类近一年新上架 ${r.new12m} 个，${r.new12m100} 个过 100 评分`);
    } else {
      // 两个搜索词一个同类都没搜到，多半是搜索没覆盖到，不当成「少有人做」加分
      const none = r.new12m === 0 && r.established === 0;
      parts.space = none ? 10 : r.established <= 2 ? 20 : 12;
      reasons.push(none ? `${at}搜不到同类，空间看不出` : `${at}同类少：近一年新上架 ${r.new12m} 个，老产品 ${r.established} 个`);
    }
    if (r.top3Share !== null && r.top3Share >= 0.85 && r.established >= 3) { parts.space = Math.max(0, parts.space - 5); reasons.push(`前 3 名占同类评分 ${Math.round(r.top3Share * 100)}%`); }
  } else parts.space = 10;
  for (const c of cs) if (c.searchMiss?.length) reasons.push(`${CC[c.country]}同类数不可靠：搜索词${c.searchMiss.map((t) => `「${t}」`).join("")}搜不到这个机会自己的 App，不拿来判拥挤`);
  // 别的国家：拥挤的、新品多却没人跑出来的（多半没需求），写出来作参考，不影响门槛
  for (const c of cs) {
    if (!c.relevance || c.country === rc?.country) continue;
    const x = c.relevance;
    if (isCrowded(x)) reasons.push(`${CC[c.country]}同类挤（只作参考）：新上架 ${x.new12m} 个、${x.new12m100} 个过 100 评分${(x.top3Share ?? 0) >= 0.8 ? `，前 3 名占 ${Math.round(x.top3Share! * 100)}%` : ""}`);
    else if (x.new12m >= 20 && x.new12m100 === 0 && topOf(x) < 1000) reasons.push(`${CC[c.country]}新上架 ${x.new12m} 个没有一个过 100 评分，同类里评分最多的也不到 1000：没人做起来，多半没需求`);
  }

  // 规模：钱看畅销榜名次（上面「钱」那项已经算了）；量看最大的成员近 7 天新增评分（合计只作参考，不拿去和单个 App 比）。
  // 品类曲线够用时（第 10 名每周新增评分不少于 20、第 50 名不少于 5）换算成「约等于本品类畅销榜第几名的量」；
  // 换算出的名次和实际畅销榜名次差 3 倍以上，说明这个 App 的评分和收入不成比例（单价高低、催评），只写对不上，不当规模用。
  // 品类评分太少时不换算：最大的成员每周新增评分不到 20 就算量看不出，名次可能只靠每天几单撑着
  let scaleText: string | null = null;
  let equivRank: number | null = null;
  let small = false;
  // 量按给出名次的那个成员算（AltoPaint 付费榜第 2、评分 6 个，不能拿同一张卡里画世界Pro 的每周 +246 当它的量）
  const lead = main?.leadName ? main : null;
  const one = lead?.leadRatings7d ?? main?.ratings7dMax ?? main?.ratings7d ?? null;
  const who = lead?.leadName ? `给出名次的 ${lead.leadName}` : "最大的成员";
  // 和竞品结论同一个规矩：评分不到 50 的 App 拿到的名次，可能只是每天几单，量不可知
  const fewRatings = lead?.leadRatings != null && lead.leadRatings < 50;
  const onGrossing = cs.some((c) => c.grossing !== null);
  const curve = main?.scale?.curve ? smoothCurve(main.scale.curve) : null;
  const g = main?.scale ? genreName(main.scale.genreId) : "";
  if (fewRatings) {
    small = true; parts.scale = 0;
    reasons.push(`量不可知：${who}只有 ${lead!.leadRatings} 个评分，名次可能只是每天几单`);
  } else if (curve && one !== null) {
    equivRank = equivRankOf(curve, one);
    const actual = main?.grossing ?? null;
    if (equivRank === null) { small = true; parts.scale = 0; reasons.push(`量小：${who}每周新增评分 ${Math.max(0, one)} 个，不到${g}畅销榜第 100 名的量`); }
    // 不在畅销榜的：有量，但赚不赚钱看不出，不拿畅销榜的尺子说它「约等于第几名」
    else if (actual === null) {
      parts.scale = 4;
      reasons.push(`不在畅销榜：评分增速像${g}畅销榜第 ${equivRank} 名，赚不赚钱看不出`);
      equivRank = null;
    }
    // 差 3 倍以上、而且差 10 名以上才算对不上（榜首附近 1 和 4 只是抖动）
    else if ((actual > equivRank * 3 || equivRank > actual * 3) && Math.abs(actual - equivRank) >= 10) {
      parts.scale = 5;
      reasons.push(`规模看不出：评分增速像第 ${equivRank} 名，实际第 ${actual} 名`);
      equivRank = null;
    } else {
      parts.scale = equivRank <= 10 ? 10 : equivRank <= 30 ? 8 : equivRank <= 60 ? 6 : 4;
      reasons.push(`量约等于${g}畅销榜第 ${equivRank} 名`);
    }
  } else {
    small = (one ?? 0) < 20;
    parts.scale = small ? 0 : onGrossing ? 5 : 2;
    if (small) reasons.push(`量看不出：${g ? `${g}品类评分太少，` : ""}${who}每周新增评分 ${Math.max(0, one ?? 0)} 个`);
    // 量够、但品类评分太少换算不了名次：写出原因和品类体量，让规模那一行不空着
    else if (main?.scale) {
      const depth = main.scale.overallTop100 ?? null;
      reasons.push(`规模只能看名次：${g}品类评分太少，换算不了；${who}每周新增评分 ${Math.max(0, one ?? 0)} 个${depth !== null && depth > 0 ? `，${g}品类有 ${depth} 个 App 在${CC[main.country]}总畅销榜前 100` : ""}`);
    }
  }
  // 规模参照只在能换算时给：换算不了的，依据里已经有名次或「量看不出」，不再写一句没有信息的话
  if (main?.scale && one !== null && curve && !fewRatings) {
    // 曲线后段是平的（第 50 名和第 100 名一样）时只写到第一个平的点
    const pts = [10, 50, 100].filter((r, i, a) => i === 0 || curve[r - 1]! < curve[a[i - 1]! - 1]!);
    scaleText = `${CC[main.country]}${g}：${who}近 7 天新增评分 +${Math.max(0, one).toLocaleString()}${main.ratings7d !== null && main.ratings7d !== one ? `（成员合计 +${main.ratings7d.toLocaleString()}）` : ""}` +
      `；本品类畅销榜${pts.map((r) => `第 ${r} 名约 +${curve[r - 1]!.toLocaleString()}`).join("、")}`;
  }

  // 广度：在榜、而且每周新增评分至少 5 个的国家才算（只挂个名的不算）
  const n = cs.filter((c) => (c.grossing !== null || c.paid !== null) && (c.ratings7d ?? 0) >= 5).length;
  parts.breadth = n >= 3 ? 5 : n === 2 ? 3 : 1;
  if (n >= 2) reasons.push(`${n} 国在榜且每周新增评分 ≥ 5`);
  const hard = x.hard ?? null;
  if (hard) { parts.space = Math.min(parts.space, 5); reasons.push(`小团队难做：${hard}`); }
  if (x.near) { parts.near = 5; reasons.push("和你的产品同一群用户"); }

  const score = Object.values(parts).reduce((a, b) => a + b, 0);
  const single = (x.devs ?? 2) < 2 && (x.eventCountries ?? 2) < 2;
  if (single) reasons.push("个例：只有一个开发者、一个国家，同类近一年也没有别家新品过 100 评分");
  const rankKey = main?.grossing != null ? 1000 - main.grossing : main?.paid != null ? 500 - main.paid : 0;
  return { score, excluded: null, crowded, small, hard, single, equivRank, devs: x.devs ?? 2, verdict: x.verdict, rankKey, parts, reasons, scaleText, main: main?.country ?? null };
}

/**
 * 进「先看」和通知的门槛，全部是能核对的条件：
 *   不是噪声（噪声判断是复核里唯一跑赢对照组的）
 *   至少两个独立开发者（一个开发者在几国都在榜，说明的是这一个 App 做成了，不是这个市场进得去）
 *   起量国家不拥挤、量看得出、小团队做得了
 * 卡片的值得看 / 观察不再当门槛：复核里值得看的「畅销榜变好」24%，对照组 39%，比随便挑还差。
 */
export function passesTop(p: Priority | undefined): boolean {
  return !!p && p.score !== null && topMisses(p).length === 0;
}

/** 没过「先看」门槛的是哪几条（过线的不到 3 个时，只差一条的拿来补位并写明差哪条） */
export function topMisses(p: Priority): string[] {
  return [
    p.devs < 2 && "只有一个开发者",
    p.crowded && "同类拥挤",
    p.small && "量看不出",
    p.hard && `小团队难做：${p.hard}`,
  ].filter((x): x is string => !!x);
}

/** 名次曲线：每个名次取前后 4 名的中位数去掉单个 App 的抖动，再保证名次越靠后量不会更大；有数据的名次不到 30 个时返回 null */
export function smoothCurve(raw: (number | null)[]): number[] | null {
  // 评分数偶尔会变少（重置、删评），负数当 0
  const xs = raw.map((x) => (x === null ? null : Math.max(0, x)));
  if (xs.filter((x) => x !== null).length < 30) return null;
  const out: number[] = [];
  for (let i = 0; i < 100; i++) {
    const w = xs.slice(Math.max(0, i - 4), i + 5).filter((x): x is number => x !== null).sort((a, b) => a - b);
    const m = w.length ? w[Math.floor(w.length / 2)]! : (out[i - 1] ?? 0);
    out.push(i > 0 ? Math.min(m, out[i - 1]!) : m);
  }
  // 第 10 名每周新增评分不到 20 的品类，评分和名次对不上，换算没有意义；
  // 第 50 名每周不到 5 个评分的，第 10 名之后是断崖，换算出的名次没有意义
  return out[9]! >= 20 && out[49]! >= 5 ? out : null;
}

/** 量 v 相当于第几名：第一个量不超过 v 的名次；比第 100 名还小返回 null */
export function equivRankOf(curve: number[], v: number): number | null {
  if (v <= 0) return null;
  const i = curve.findIndex((x) => x <= v);
  return i === -1 ? null : i + 1;
}

/**
 * 一个机会背后有几个独立开发者：成员 App 的开发者，加上同类搜索里近一年新上架、已过 100 评分的同一种产品（模型筛过的）。
 * 搜索出来的 App 多半不在库里、查不到开发者；不是成员、开发者也不和成员相同的，每个算一个。
 * 卡片标题常说「三个个人开发者同时在榜」，其余几个只是没触发事件，不该算个例。
 * 用在先后分、个例判断和机会页的栏目上（同一条规则），外层表别名必须是 o。
 */
export const oppDevsSql = sql`((select count(distinct a.developer_id) from opportunity_events e join apps a on a.app_id = e.app_id and a.country = e.country where e.opportunity_id = o.id)
  + (select count(distinct (w->>'appId')) from opportunity_markets m cross join jsonb_array_elements(case when jsonb_typeof(m.relevance->'winners') = 'array' then m.relevance->'winners' else '[]'::jsonb end) w
     where m.opportunity_id = o.id
       and (w->>'appId')::bigint not in (select e.app_id from opportunity_events e where e.opportunity_id = o.id)
       and not exists (select 1 from apps a2 where a2.app_id = (w->>'appId')::bigint and a2.developer_id in (
         select a.developer_id from opportunity_events e join apps a on a.app_id = e.app_id and a.country = e.country where e.opportunity_id = o.id))))::int`;
/** 个例：独立开发者不到 2 个、只有一个国家有事件 */
/**
 * 搜索词能不能搜到这个机会自己的 App：m 是 opportunity_markets 的别名。只数搜索候选会收的成员（近 12 个月上架或评分过 1000），
 * eligible 是这样的成员数，found 是其中出现在搜索候选里的。eligible > 0 而 found = 0 时，搜到的多半是另一种产品，同类数不可靠。
 */
export const marketCoverSql = (m: string) => sql.raw(`
  (select count(distinct e.app_id) from opportunity_events e join apps a on a.app_id = e.app_id and a.country = e.country
    where e.opportunity_id = ${m}.opportunity_id and e.country = ${m}.country and (a.release_date >= ${m}.checked_on - 365 or a.rating_count >= 1000))::int "eligible",
  (select count(distinct e.app_id) from opportunity_events e join apps a on a.app_id = e.app_id and a.country = e.country
    where e.opportunity_id = ${m}.opportunity_id and e.country = ${m}.country and (a.release_date >= ${m}.checked_on - 365 or a.rating_count >= 1000)
      and exists (select 1 from jsonb_array_elements(${m}.candidates->'items') i where (i->>'appId')::bigint = e.app_id))::int "found"`);

export const oppSingleSql = sql`(${oppDevsSql} < 2 and (select count(distinct e.country) from opportunity_events e where e.opportunity_id = o.id) < 2)`;

/** 一次取一批机会的输入：今天和 14 天前的每日序列、最新的同类分母、品类规模参照、和你的关系 */
/** forCard：写卡片时用，不看卡片分档和不做的领域，照样算出拥挤、规模这些依据 */
export async function loadPriority(db: Db, ids: number[], genreName?: (id: number) => string, opts: { forCard?: boolean } = {}): Promise<Map<number, Priority>> {
  const out = new Map<number, Priority>();
  if (ids.length === 0) return out;
  const arr = `{${ids.join(",")}}`;
  const rows = await db.execute<{
    id: number; verdict: string | null; fit: { noGo: string | null; near: boolean; team?: string | null } | null; devs: number; ecc: number; country: string; genre: number | null;
    gg: number | null; pg: number | null; g: number | null; p: number | null; g0: number | null; p0: number | null; had0: boolean; r7: number | null; r7m: number | null; r7p: number | null;
    lr: number | null; lr7: number | null; ln: string | null; br: number | null; bc: string | null;
    relevance: Relevance | null; terms: string[] | null; eligible: number | null; found: number | null; curve: (number | null)[] | null; ov: number | null;
    s10: number | null; s50: number | null; s100: number | null; p10: number | null; p50: number | null; sg: number | null;
  }>(sql`
    with o as (select o.id, o.card->>'verdict' verdict, o.fit,
        ${oppDevsSql} devs,
        (select count(distinct e.country) from opportunity_events e where e.opportunity_id = o.id)::int ecc
      from opportunities o where o.id = any(${arr}::bigint[])),
    t as (select max(snapshot_date) d from opportunity_daily),
    cc as (select distinct opportunity_id id, country from opportunity_events where opportunity_id = any(${arr}::bigint[])),
    gen as (
      select distinct on (e.opportunity_id, e.country) e.opportunity_id id, e.country, a.primary_genre_id genre
      from opportunity_events e join apps a on a.app_id = e.app_id and a.country = e.country
      where e.opportunity_id = any(${arr}::bigint[]) and a.primary_genre_id is not null
      group by 1, 2, 3 order by e.opportunity_id, e.country, count(*) desc)
    select o.id::float8 id, o.verdict, o.fit, o.devs, o.ecc, cc.country, gen.genre,
      n.grossing_genre gg, n.paid_genre pg, n.grossing_best g, n.paid_best p, b.grossing_best g0, b.paid_best p0, b.opportunity_id is not null had0,
      n.ratings_7d r7, n.ratings_7d_max r7m, w.ratings_7d r7p, n.lead_ratings lr, n.lead_ratings_7d lr7, n.best_rank br, n.best_chart bc,
      (select la.name from apps la where la.app_id = n.lead_app and la.country = cc.country) ln,
      k.relevance, k.terms, k.eligible, k.found, s.grossing_curve curve, s.overall_top100 ov,
      s.grossing_10 s10, s.grossing_50 s50, s.grossing_100 s100, s.paid_10 p10, s.paid_50 p50, s.genre_id sg
    from o join cc on cc.id = o.id
    left join gen on gen.id = o.id and gen.country = cc.country
    left join opportunity_daily n on n.opportunity_id = o.id and n.country = cc.country and n.snapshot_date = (select d from t)
    left join lateral (select * from opportunity_daily x where x.opportunity_id = o.id and x.country = cc.country
                         and x.snapshot_date between (select d from t) - 17 and (select d from t) - 14 order by x.snapshot_date desc limit 1) b on true
    left join lateral (select * from opportunity_daily x where x.opportunity_id = o.id and x.country = cc.country
                         and x.snapshot_date between (select d from t) - 10 and (select d from t) - 7 order by x.snapshot_date desc limit 1) w on true
    left join lateral (select m.relevance, m.terms, ${marketCoverSql("m")} from opportunity_markets m where m.opportunity_id = o.id and m.country = cc.country
                         and m.relevance is not null order by m.checked_on desc limit 1) k on true
    -- 规模参照用名次所在的品类榜（钱在哪个榜上就和哪个榜比），不在榜时用成员的主品类
    left join category_scale s on s.country = cc.country and s.genre_id = coalesce(n.grossing_genre, n.paid_genre, gen.genre)`);
  const by = new Map<number, PriorityInput>();
  for (const r of rows) {
    const x = by.get(r.id) ?? { id: r.id, verdict: opts.forCard ? null : r.verdict, noGo: opts.forCard ? null : r.fit?.noGo ?? null, near: r.fit?.near ?? false, hard: r.fit?.team ?? null, devs: r.devs, eventCountries: r.ecc, countries: [] };
    x.countries.push({
      country: r.country, genreId: r.genre, grossingGenre: r.gg, paidGenre: r.pg, grossing: r.g, paid: r.p, grossing0: r.g0, paid0: r.p0, had0: r.had0,
      ratings7d: r.r7, ratings7dMax: r.r7m, ratings7dPrev: r.r7p, leadName: r.ln, leadRatings: r.lr, leadRatings7d: r.lr7, best: r.br ?? null, bestChart: r.bc ?? null,
      // 搜不到自己的 App：这个国家的同类数当没有
      relevance: r.eligible && r.found === 0 ? null : r.relevance, searchMiss: r.eligible && r.found === 0 ? r.terms : null,
      scale: r.sg !== null ? { genreId: r.sg, grossing10: r.s10, grossing50: r.s50, grossing100: r.s100, paid10: r.p10, paid50: r.p50, curve: r.curve, overallTop100: r.ov } : null,
    });
    by.set(r.id, x);
  }
  for (const [id, x] of by) out.set(id, priorityOf(x, genreName));
  return out;
}

/**
 * 回测先后分：用 14 天前那天的数据（成员只算那天之前触发的事件）打分，看到今天的结果。
 *   钱变多：成员的最好畅销榜名次比那天靠前（含新进畅销榜）
 *   还在榜：今天还有成员在品类畅销榜前 100 或付费榜前 25
 *   在加速：今天的近 7 天新增评分不低于那天
 * 按分数分成高、中、低三档比。同类数量和规模参照用的是现在的数据（它们变得慢），这是回测里唯一用到「以后」的东西。
 */
export type BacktestRow = { band: "high" | "mid" | "low"; n: number; minScore: number; maxScore: number; better: number; held: number; accel: number };
/** rows 按先后分分档；byRank 是对照：只按那天的畅销榜名次（没有就付费榜）分档，看先后分是不是比「现在排得高」多带了信息 */
export type Backtest = { asOf: string; to: string; days: number; rows: BacktestRow[]; byRank: BacktestRow[] };

/** 能回看多远就回看多远（最多 14 天），至少要 45 个机会 */
export async function computePriorityBacktestAuto(db: Db, genreName: (id: number) => string = String): Promise<Backtest | null> {
  for (const lb of [14, 10, 7]) {
    const r = await computePriorityBacktest(db, genreName, lb);
    if (r && r.rows.reduce((a, x) => a + x.n, 0) >= 45) return r;
  }
  return null;
}

export async function computePriorityBacktest(db: Db, genreName: (id: number) => string = String, lookback = 14): Promise<Backtest | null> {
  const [t] = await db.execute<{ to: string; d: string; d0: string }>(sql`
    select max(snapshot_date)::text "to", (max(snapshot_date) - ${lookback}::int)::text d, (max(snapshot_date) - ${lookback + 7}::int)::text d0 from chart_snapshots`);
  if (!t) return null;
  const rows = await db.execute<{
    id: number; country: string; near: boolean; team: string | null; genre: number | null;
    g: number | null; gg: number | null; p: number | null; pg: number | null; g0: number | null; p0: number | null; had0: boolean;
    gt: number | null; pt: number | null; r7: number | null; r7m: number | null; r7p: number | null; r7t: number | null; relevance: Relevance | null; curve: (number | null)[] | null; ov: number | null;
    s10: number | null; s50: number | null; s100: number | null; sp10: number | null; sp50: number | null; sg: number | null;
  }>(sql`
    with mem as (
      select e.opportunity_id id, e.country, e.app_id from opportunity_events e join opportunities o on o.id = e.opportunity_id
      where e.detected_on <= ${t.d}::date and o.card->>'verdict' in ('follow', 'watch') and o.fit->>'noGo' is null),
    pos as (
      select cs.country, cs.snapshot_date d, u.app_id, cs.genre_id, cs.chart_type, u.rk::int rk
      from chart_snapshots cs cross join lateral unnest(cs.app_ids) with ordinality u(app_id, rk)
      where cs.genre_id <> 0 and cs.chart_type in ('grossing', 'paid')
        and cs.snapshot_date in (${t.d}::date, ${t.d0}::date, ${t.to}::date)
        and exists (select 1 from mem where mem.app_id = u.app_id and mem.country = cs.country)),
    best as (
      select m.id, m.country, p.d,
        min(p.rk) filter (where p.chart_type = 'grossing') g, (array_agg(p.genre_id order by p.rk) filter (where p.chart_type = 'grossing'))[1] gg,
        min(p.rk) filter (where p.chart_type = 'paid') p, (array_agg(p.genre_id order by p.rk) filter (where p.chart_type = 'paid'))[1] pg
      from mem m join pos p on p.app_id = m.app_id and p.country = m.country group by 1, 2, 3),
    rat as (
      select m.id, m.country, x.d,
        sum((select rating_count from app_rating_daily r where r.app_id = m.app_id and r.country = m.country and r.snapshot_date between x.d - 3 and x.d and r.rating_count is not null order by r.snapshot_date desc limit 1)
          - (select rating_count from app_rating_daily r where r.app_id = m.app_id and r.country = m.country and r.snapshot_date between x.d - 10 and x.d - 7 and r.rating_count is not null order by r.snapshot_date desc limit 1))::int r7,
        max((select rating_count from app_rating_daily r where r.app_id = m.app_id and r.country = m.country and r.snapshot_date between x.d - 3 and x.d and r.rating_count is not null order by r.snapshot_date desc limit 1)
          - (select rating_count from app_rating_daily r where r.app_id = m.app_id and r.country = m.country and r.snapshot_date between x.d - 10 and x.d - 7 and r.rating_count is not null order by r.snapshot_date desc limit 1))::int r7m
      from mem m cross join (values (${t.d}::date), (${t.d0}::date), (${t.to}::date)) x(d) group by 1, 2, 3),
    gen as (
      select distinct on (m.id, m.country) m.id, m.country, a.primary_genre_id genre
      from mem m join apps a on a.app_id = m.app_id and a.country = m.country where a.primary_genre_id is not null
      group by 1, 2, 3 order by m.id, m.country, count(*) desc),
    cc as (select distinct id, country from mem)
    select cc.id::float8 id, cc.country, coalesce((o.fit->>'near')::boolean, false) near, o.fit->>'team' team, gen.genre,
      b.g, b.gg, b.p, b.pg, b0.g g0, b0.p p0, true had0, bt.g gt, bt.p pt,
      r.r7, r.r7m, r0.r7 r7p, rt.r7 r7t, k.relevance, s.grossing_curve curve, s.overall_top100 ov,
      s.grossing_10 s10, s.grossing_50 s50, s.grossing_100 s100, s.paid_10 sp10, s.paid_50 sp50, s.genre_id sg
    from cc join opportunities o on o.id = cc.id
    left join gen on gen.id = cc.id and gen.country = cc.country
    left join best b on b.id = cc.id and b.country = cc.country and b.d = ${t.d}::date
    left join best b0 on b0.id = cc.id and b0.country = cc.country and b0.d = ${t.d0}::date
    left join best bt on bt.id = cc.id and bt.country = cc.country and bt.d = ${t.to}::date
    left join rat r on r.id = cc.id and r.country = cc.country and r.d = ${t.d}::date
    left join rat r0 on r0.id = cc.id and r0.country = cc.country and r0.d = ${t.d0}::date
    left join rat rt on rt.id = cc.id and rt.country = cc.country and rt.d = ${t.to}::date
    left join lateral (select relevance from opportunity_markets m where m.opportunity_id = cc.id and m.country = cc.country and m.relevance is not null order by m.checked_on desc limit 1) k on true
    left join category_scale s on s.country = cc.country and s.genre_id = coalesce(b.gg, b.pg, gen.genre)`);
  const by = new Map<number, { input: PriorityInput; out: { gD: number | null; pD: number | null; gT: number | null; held: boolean; r7: number; r7t: number } }>();
  for (const r of rows) {
    const x = by.get(r.id) ?? { input: { id: r.id, verdict: "watch", noGo: null, near: r.near, hard: r.team, countries: [] }, out: { gD: null, pD: null, gT: null, held: false, r7: 0, r7t: 0 } };
    x.input.countries.push({
      country: r.country, genreId: r.genre, grossingGenre: r.gg, paidGenre: r.pg, grossing: r.g, paid: r.p, grossing0: r.g0, paid0: r.p0, had0: r.had0,
      ratings7d: r.r7, ratings7dMax: r.r7m, ratings7dPrev: r.r7p, relevance: r.relevance,
      scale: r.sg !== null ? { genreId: r.sg, grossing10: r.s10, grossing50: r.s50, grossing100: r.s100, paid10: r.sp10, paid50: r.sp50, curve: r.curve, overallTop100: r.ov } : null,
    });
    const o = x.out;
    if (r.g !== null) o.gD = o.gD === null ? r.g : Math.min(o.gD, r.g);
    if (r.p !== null) o.pD = o.pD === null ? r.p : Math.min(o.pD, r.p);
    if (r.gt !== null) o.gT = o.gT === null ? r.gt : Math.min(o.gT, r.gt);
    if ((r.gt !== null && r.gt <= 100) || (r.pt !== null && r.pt <= 25)) o.held = true;
    o.r7 += r.r7 ?? 0;
    o.r7t += r.r7t ?? 0;
    by.set(r.id, x);
  }
  const scored = [...by.values()].map((x) => ({ score: priorityOf(x.input, genreName).score ?? 0, ...x.out }));
  if (scored.length < 15) return null;
  type S = (typeof scored)[number];
  const bandsOf = (xs: S[], key: (x: S) => number): BacktestRow[] => {
    const k = Math.ceil(xs.length / 3);
    const sorted = [...xs].sort((a, b) => key(b) - key(a));
    const parts: [BacktestRow["band"], S[]][] = [["high", sorted.slice(0, k)], ["mid", sorted.slice(k, 2 * k)], ["low", sorted.slice(2 * k)]];
    return parts.map(([band, ys]) => ({
      band, n: ys.length, maxScore: ys[0]?.score ?? 0, minScore: ys.at(-1)?.score ?? 0,
      better: ys.filter((x) => x.gT !== null && (x.gD === null || x.gT < x.gD)).length,
      held: ys.filter((x) => x.held).length,
      accel: ys.filter((x) => x.r7 > 0 && x.r7t >= x.r7).length,
    }));
  };
  // 对照的排序键：畅销榜名次越靠前越高，不在畅销榜的排在后面再按付费榜
  const rankKey = (x: S) => (x.gD !== null ? 1000 - x.gD : x.pD !== null ? 500 - x.pD : 0);
  return { asOf: t.d, to: t.to, days: lookback, rows: bandsOf(scored, (x) => x.score), byRank: bandsOf(scored, rankKey) };
}
