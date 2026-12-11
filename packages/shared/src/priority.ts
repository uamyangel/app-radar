/**
 * 机会的先后（不调 AI）：把程序算得出来的几件事加成一个分，并写出每一项的依据，方便你不同意时知道是哪项。
 *   钱    30  各国本品类畅销榜最好名次（没上畅销榜看付费榜）
 *   势头  25  和 14 天前比，畅销榜（没有就付费榜）名次上去还是下来；近 7 天新增评分比上一周多一半以上再加分
 *   空间  25  同一类（模型筛过的搜索结果）过去 12 个月新上架几个、几个评分过 100；很多人试、没人跑出来的扣分，少有人做的加分
 *   规模  10  机会成员近 7 天新增评分合计，和这个品类畅销榜 11–50 名的中位数比
 *   广度   5  出现在几个国家
 *   相关   5  和你正在做的产品同一群用户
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
export type Scale = { genreId: number; grossing10: number | null; grossing50: number | null; grossing100: number | null; paid10: number | null; paid50: number | null };
export type PriorityCountry = {
  country: string; genreId: number | null;
  grossing: number | null; paid: number | null; grossing0: number | null; paid0: number | null; had0: boolean;
  ratings7d: number | null; ratings7dPrev: number | null;
  relevance: Relevance | null; scale: Scale | null;
};
export type PriorityInput = { id: number; verdict: string | null; noGo: string | null; near: boolean; countries: PriorityCountry[] };
export type Priority = {
  score: number | null; // 不排的为 null
  excluded: "no_go" | "skip" | null;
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
  if (x.noGo) return { score: null, excluded: "no_go", parts, reasons: [`你不做的领域：${x.noGo.replace(/（.*$/, "")}`], scaleText: null, main: null };
  if (x.verdict === "skip") return { score: null, excluded: "skip", parts, reasons: [], scaleText: null, main: null };
  const reasons: string[] = [];
  const cs = x.countries;
  // 主要国家：钱最多的那个
  const main = [...cs].sort((a, b) => moneyOf(b) - moneyOf(a) || (b.ratings7d ?? 0) - (a.ratings7d ?? 0))[0] ?? null;

  if (main) {
    parts.money = moneyOf(main);
    const g = main.genreId !== null ? genreName(main.genreId) : "";
    if (main.grossing !== null) reasons.push(`${CC[main.country]}${g}畅销榜 #${main.grossing}`);
    else if (main.paid !== null) reasons.push(`${CC[main.country]}${g}付费榜 #${main.paid}，没上畅销榜`);
    else reasons.push("今天各国都不在榜");
  }

  // 势头：每个国家看畅销榜（没有就付费榜）和 14 天前比，取最好的
  let best = -1;
  let why = "";
  for (const c of cs.filter((c) => c.had0)) {
    const [now, then, chart] = c.grossing !== null || c.grossing0 !== null ? [c.grossing, c.grossing0, "畅销榜"] : [c.paid, c.paid0, "付费榜"];
    let m: number;
    let w: string;
    if (now !== null && then === null) { m = 20; w = `${CC[c.country]}新进${chart}`; }
    else if (now !== null && then !== null && then - now >= 10) { m = 20; w = `${CC[c.country]}${chart} 14 天上升 ${then - now} 名`; }
    else if (now !== null && then !== null && now - then >= 10) { m = 0; w = `${CC[c.country]}${chart} 14 天下降 ${now - then} 名`; }
    else if (now === null && then !== null) { m = 0; w = `${CC[c.country]}掉出${chart}`; }
    else if (now !== null) { m = 10; w = `${CC[c.country]}${chart}名次稳住`; }
    else continue;
    if (m > best) { best = m; why = w; }
  }
  if (best >= 0) { parts.momentum = best; reasons.push(why); }
  const accel = cs.find((c) => (c.ratings7d ?? 0) >= 20 && c.ratings7dPrev !== null && c.ratings7dPrev > 0 && (c.ratings7d ?? 0) >= c.ratings7dPrev * 1.5);
  if (accel) { parts.momentum = Math.min(25, parts.momentum + 5); reasons.push(`${CC[accel.country]}周新增评分 ${accel.ratings7dPrev} → ${accel.ratings7d}`); }

  // 空间：主要国家的同类，没有就任一有数据的国家
  const rc = [main, ...cs].find((c) => c?.relevance) ?? null;
  const r = rc?.relevance ?? null;
  if (r) {
    const at = CC[rc!.country];
    if (r.new12m >= 5) {
      const rate = r.new12m100 / r.new12m;
      parts.space = rate >= 0.25 ? 22 : rate >= 0.1 ? 15 : rate > 0 ? 8 : 3;
      reasons.push(`${at}同类近一年新上架 ${r.new12m} 个，${r.new12m100} 个过 100 评分`);
    } else {
      parts.space = r.established <= 2 ? 20 : 12;
      reasons.push(r.new12m === 0 && r.established === 0 ? `${at}搜不到同类` : `${at}同类少：近一年新上架 ${r.new12m} 个，老产品 ${r.established} 个`);
    }
    if (r.top3Share !== null && r.top3Share >= 0.85 && r.established >= 3) { parts.space = Math.max(0, parts.space - 5); reasons.push(`前 3 名占同类评分 ${Math.round(r.top3Share * 100)}%`); }
  } else parts.space = 10;

  // 规模：和品类畅销榜 11–50 名的中位数比。参照太小（周新增评分不到 20）时倍数没意义，只给原始数
  let scaleText: string | null = null;
  if (main?.scale && main.ratings7d !== null) {
    const s = main.scale;
    const ref = s.grossing50;
    const usable = ref !== null && ref >= 20;
    // 机会的评分增速是所有成员加起来的，参照是单个 App 的中位数：够得上前 10 时说「约几个前 10 App 的量」，不说倍数
    const top = s.grossing10 !== null && s.grossing10 >= 20 ? s.grossing10 : null;
    if (usable) {
      const ratio = main.ratings7d / ref;
      parts.scale = ratio >= 1 ? 10 : ratio >= 0.3 ? 6 : ratio > 0 ? 3 : 0;
      if (top !== null && main.ratings7d >= top) {
        const n = Math.round(main.ratings7d / top);
        reasons.push(n <= 1 ? "规模约等于畅销榜前 10 的一个 App" : `规模约等于 ${n} 个畅销榜前 10 的 App`);
      } else reasons.push(`规模约畅销榜 11–50 名单个 App 的 ${ratio >= 10 ? Math.round(ratio) : ratio.toFixed(1)} 倍`);
    } else parts.scale = 3;
    const g = genreName(s.genreId);
    const fmt = (v: number | null) => (v === null ? "–" : `+${v.toLocaleString()}`);
    scaleText = `${CC[main.country]}${g}：这个机会的成员近 7 天新增评分合计 ${fmt(main.ratings7d)}；同品类畅销榜前 10 的中位数 ${fmt(s.grossing10)}、11–50 名 ${fmt(s.grossing50)}，付费榜前 10 ${fmt(s.paid10)}` +
      (usable ? "" : "。这个品类评分量太少，规模比不出来");
  }

  const n = cs.filter((c) => c.grossing !== null || c.paid !== null || (c.ratings7d ?? 0) > 0).length;
  parts.breadth = n >= 3 ? 5 : n === 2 ? 3 : 1;
  if (n >= 2) reasons.push(`${n} 国都有`);
  if (x.near) { parts.near = 5; reasons.push("和你的产品同一群用户"); }

  const score = Object.values(parts).reduce((a, b) => a + b, 0);
  return { score, excluded: null, parts, reasons, scaleText, main: main?.country ?? null };
}

/** 一次取一批机会的输入：今天和 14 天前的每日序列、最新的同类分母、品类规模参照、和你的关系 */
export async function loadPriority(db: Db, ids: number[], genreName?: (id: number) => string): Promise<Map<number, Priority>> {
  const out = new Map<number, Priority>();
  if (ids.length === 0) return out;
  const arr = `{${ids.join(",")}}`;
  const rows = await db.execute<{
    id: number; verdict: string | null; fit: { noGo: string | null; near: boolean } | null; country: string; genre: number | null;
    g: number | null; p: number | null; g0: number | null; p0: number | null; had0: boolean; r7: number | null; r7p: number | null;
    relevance: Relevance | null;
    s10: number | null; s50: number | null; s100: number | null; p10: number | null; p50: number | null; sg: number | null;
  }>(sql`
    with o as (select id, card->>'verdict' verdict, fit from opportunities where id = any(${arr}::bigint[])),
    t as (select max(snapshot_date) d from opportunity_daily),
    cc as (select distinct opportunity_id id, country from opportunity_events where opportunity_id = any(${arr}::bigint[])),
    gen as (
      select distinct on (e.opportunity_id, e.country) e.opportunity_id id, e.country, a.primary_genre_id genre
      from opportunity_events e join apps a on a.app_id = e.app_id and a.country = e.country
      where e.opportunity_id = any(${arr}::bigint[]) and a.primary_genre_id is not null
      group by 1, 2, 3 order by e.opportunity_id, e.country, count(*) desc)
    select o.id::float8 id, o.verdict, o.fit, cc.country, gen.genre,
      n.grossing_best g, n.paid_best p, b.grossing_best g0, b.paid_best p0, b.opportunity_id is not null had0,
      n.ratings_7d r7, w.ratings_7d r7p, k.relevance,
      s.grossing_10 s10, s.grossing_50 s50, s.grossing_100 s100, s.paid_10 p10, s.paid_50 p50, s.genre_id sg
    from o join cc on cc.id = o.id
    left join gen on gen.id = o.id and gen.country = cc.country
    left join opportunity_daily n on n.opportunity_id = o.id and n.country = cc.country and n.snapshot_date = (select d from t)
    left join lateral (select * from opportunity_daily x where x.opportunity_id = o.id and x.country = cc.country
                         and x.snapshot_date between (select d from t) - 17 and (select d from t) - 14 order by x.snapshot_date desc limit 1) b on true
    left join lateral (select * from opportunity_daily x where x.opportunity_id = o.id and x.country = cc.country
                         and x.snapshot_date between (select d from t) - 10 and (select d from t) - 7 order by x.snapshot_date desc limit 1) w on true
    left join lateral (select relevance from opportunity_markets m where m.opportunity_id = o.id and m.country = cc.country
                         and m.relevance is not null order by m.checked_on desc limit 1) k on true
    left join category_scale s on s.country = cc.country and s.genre_id = gen.genre`);
  const by = new Map<number, PriorityInput>();
  for (const r of rows) {
    const x = by.get(r.id) ?? { id: r.id, verdict: r.verdict, noGo: r.fit?.noGo ?? null, near: r.fit?.near ?? false, countries: [] };
    x.countries.push({
      country: r.country, genreId: r.genre, grossing: r.g, paid: r.p, grossing0: r.g0, paid0: r.p0, had0: r.had0,
      ratings7d: r.r7, ratings7dPrev: r.r7p, relevance: r.relevance,
      scale: r.sg !== null ? { genreId: r.sg, grossing10: r.s10, grossing50: r.s50, grossing100: r.s100, paid10: r.p10, paid50: r.p50 } : null,
    });
    by.set(r.id, x);
  }
  for (const [id, x] of by) out.set(id, priorityOf(x, genreName));
  return out;
}
