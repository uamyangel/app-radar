/**
 * 赛道汇总（docs/market-method.md 第 5 节）：把成员的月收入按赛道加起来，一个赛道一行写进 market_stats。不调 AI，每次整表重算。
 */
import { GENRES, marketStats } from "@app-radar/shared";
import { baits, CCS, EARN, near, seenDays, shortName, spotOf, steady, THIN_DAYS, whyNot, type Cc, type Change, type MarketApp, type MarketData, type MarketSide, type Second, type Trying } from "@app-radar/shared/markets";
import { beforeUsd, evenLine, type Line } from "@app-radar/shared/money";
import { sql } from "@app-radar/shared/orm";
import { log, recordStep, type RunCtx } from "./runner.ts";

const KEEP = 80;
const DAYS = 35;
/** 每个赛道带几个新人的走势 */
const LINES = 24;
/** 每个赛道每国列几个在下载榜上的新人 */
const TRYING = 12;

type Row = {
  market: number; id: number; cc: Cc; usd: number; prev: number | null; rank: number | null; paid: number | null; floor: number; days: number; last: string; brand: string | null; about: string | null;
  released: string | null; newcomer: boolean; series: number[]; seen: boolean[]; genre: number; as_of: string;
  name: string; icon: string | null; developer: string | null; dev: number | null; person: boolean | null; alive: boolean | null; first: string; ratings: number; stars: number | null; price: number | null; currency: string | null;
};

/** 那天没采到（-1）用前一天的 */
const fill = (xs: number[]) => { let last = xs.find((x) => x >= 0) ?? 0; return xs.map((x) => (x < 0 ? last : (last = x))); };
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

/** 只留三位有效数字：走势只用来画 */
const trim3 = (x: number) => { const m = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(1, x))) - 2); return Math.round(x / m) * m; };
const weekOf = (xs: number[]) => avg(xs.slice(-14, -7).filter((x) => x >= 0));

type SideRow = { id: number; name: string; icon: string | null; cc: Cc; usd: number; prev: number | null; days: number; last: string; paid?: number | null; series: number[]; seen: boolean[]; newcomer: boolean; bait: boolean; floor: number; stars: number | null; ratings: number; /** 哪一家做的 */ maker: string; person?: boolean; released?: string | null };
const bits = (r: { seen: boolean[]; series: number[] }, from = 0) => seenDays(r.seen, r.series).slice(from).map(Number).join("");
/** 同一家的几个 App 只留赚得最多的：一家占了前两名，不等于有第二家做成了 */
const oneEach = <T extends { maker: string }>(xs: T[]) => { const had = new Set<string>(); return xs.filter((x) => !had.has(x.maker) && had.add(x.maker)); };
/** 从高到低的新人，和拿来排第二名的那几个：站稳的凑得够两家，就在它们里面排。刚露头几天的冲得再高，也还不算站住 */
function poolOf<T extends Pick<SideRow, "newcomer" | "bait" | "usd" | "days" | "last" | "stars" | "ratings" | "maker">>(rows: T[], asOf: string) {
  const fresh = rows.filter((r) => r.newcomer && !r.bait && r.usd > 0).sort((a, b) => b.usd - a.usd), solid = oneEach(fresh.filter((r) => steady(r, asOf)));
  // 凑不够两家站稳的，才看还没站稳的；已经掉榜的不算，它说明的是这条路没走通
  return { fresh, solid: solid.length >= 2, pool: solid.length >= 2 ? solid : oneEach(fresh.filter((r) => near(r.last, asOf))) };
}
/** 开发者的短名字。有人拿邮箱当开发者名，取 @ 后面的那个词 */
export const makerOf = (s: string) => (s.match(/@([\w-]+)/)?.[1] ?? s.replace(/,?\s*(Inc|LLC|Ltd|Limited|Co|Corp|GmbH)\b\.?/gi, "").replace(/(有限责任公司|有限公司|株式会社)/g, "")).trim();
/** 比涨跌用的那条线 */
const lineFor = (r: Pick<SideRow, "series" | "seen" | "floor" | "released">, asOf: string): Line => ({ series: r.series, seen: r.seen, floor: r.floor, from: r.released ? Math.max(0, r.series.length - 1 - Math.round((Date.parse(asOf) - Date.parse(r.released)) / 86_400_000)) : 0 });
/** 赛道的门槛：成员所在品类的门槛，取中间的那个（成员多在同一个品类） */
const floorOf = (xs: number[]) => { const s = xs.filter((x) => x > 0).sort((a, b) => a - b); return s[Math.floor((s.length - 1) / 2)] ?? 0; };
/** 一个国家里：全部、新人、第二名新人各多少 */
export function sideOf(rows: SideRow[], asOf: string): MarketSide {
  const all = rows.filter((r) => r.usd > 0).sort((a, b) => b.usd - a.usd), s = all.map((r) => r.usd), sum = (xs: { usd: number }[]) => xs.reduce((n, r) => n + r.usd, 0);
  const { fresh, solid, pool } = poolOf(rows, asOf), today = rows.map((r) => r.last).sort().at(-1), held = fresh.filter((r) => steady(r, asOf)), ok = oneEach(held);
  const second = (r: SideRow | undefined, isSolid: boolean, from: SideRow[]): Second | null => (r ? {
    cc: r.cc, id: r.id, name: r.name, icon: r.icon, usd: r.usd, prev: r.prev, days: r.days, week: Math.round(weekOf(r.series)), solid: isSolid, stars: r.stars, ratings: r.ratings, paid: !!r.paid, floor: r.floor, line: fill(r.series).map(trim3), on: bits(r),
    ...(isSolid ? {} : { why: whyNot(r, asOf) }),
    skipped: fresh.filter((x) => x.usd > r.usd && !from.includes(x)).map((x) => ({ id: x.id, name: x.name, days: x.days, stars: x.stars, usd: x.usd, ratings: x.ratings, why: whyNot(x, asOf) ?? "same" })),
  } : null);
  // 刚冒出的第二家：一周前谁是第二名不重要，只看那时第二家赚多少；包括现在已经掉出去的
  const week = oneEach(rows.filter((r) => r.newcomer && !r.bait).map((r) => ({ maker: r.maker, usd: weekOf(r.series) })).sort((a, b) => b.usd - a.usd))[1]?.usd ?? 0;
  const ups = oneEach(fresh.filter((r) => r.last === today)), up = ups[1], isNew = !!up && up.usd >= 5000 && up.days >= 3 && week <= up.usd * 0.45 && Math.max(0, ...up.series.slice(0, -7)) <= up.usd * 0.6;
  return {
    usd: sum(rows), prev: beforeUsd(sum(rows), rows.map((r) => lineFor(r, asOf))),
    newUsd: sum(fresh), baitUsd: sum(rows.filter((r) => r.newcomer && r.bait)), thinUsd: sum(fresh.filter((r) => r.days < THIN_DAYS)),
    apps: s.length, newEarn: fresh.filter((r) => r.usd >= EARN).length, steady: ok.length, held: held.length, solo: ok.filter((r) => r.person).length,
    first: pool[0]?.usd ?? 0, second: second(pool[1], solid, pool), just: isNew ? second(up, steady(up, asOf), ups) : null, floor: floorOf(rows.map((r) => r.floor)), leader: all[0]?.name ?? null,
    top: s[0] ?? 0, p3: s[2] ?? null, p10: s[9] ?? null,
  };
}

/** 掉榜满这么多天才算掉出去：第 100 名上下的天天进出，掉 1 天的有六成一周内会回来 */
const OUT_DAYS = 3;
type ChangeRow = SideRow & { market: number; about: string | null; /** 第一次在榜 */ first: string; gone?: boolean };
/** 最近 7 天的变化：第一次上榜、现在还在榜的（露一天脸就走的不算）、掉出去满 3 天的、第二名换了人的（和一周前比）。days 和 series 对齐，最后一天是最新的 */
export function changesOf(rows: ChangeRow[], days: string[], back = 7): Change[] {
  const out: Change[] = [], n = days.length, asOf = days[n - 1]!, from = days[n - back]!;
  const at = (r: ChangeRow, kind: Change["kind"], on: string, usd = r.usd): Change => ({ on, kind, market: r.market, cc: r.cc, id: r.id, name: r.name, icon: r.icon, about: r.about, usd: Math.round(usd) });
  // 站在第 k 天看：那天以前 7 天的平均、30 天里上榜几天、最近一次在榜
  const usdAt = (r: ChangeRow, k: number) => { const first = r.seen.indexOf(true); return first >= 0 && r.seen.slice(Math.max(0, k - 6), k + 1).some(Boolean) ? avg(r.series.slice(Math.max(first, k - 6, 0), k + 1).filter((x) => x >= 0)) : 0; };
  const view = (r: ChangeRow, k: number): ChangeRow => ({ ...r, usd: k === n - 1 ? r.usd : usdAt(r, k), days: r.seen.slice(Math.max(0, k - 29), k + 1).filter(Boolean).length, last: days[r.seen.lastIndexOf(true, k)] ?? "2000-01-01" });
  for (const g of Map.groupBy(rows, (r) => `${r.market}:${r.cc}`).values()) {
    const caught = days.map((_, i) => g[0]!.series[i]! >= 0);
    for (const r of g) {
      if (!r.newcomer || r.bait) continue;
      const usd = r.usd || usdAt(r, days.indexOf(r.first));
      if (r.first >= from && usd >= EARN && near(r.last, asOf)) out.push(at(r, "in", r.first, usd));
      const L = r.seen.lastIndexOf(true), miss = days.flatMap((_, i) => (i > L && caught[i] ? [i] : [])), k = miss[OUT_DAYS - 1];
      if (L >= 0 && k !== undefined && days[k]! >= from) { const v = view(r, L); if (v.days >= THIN_DAYS && v.usd >= EARN) out.push({ ...at(r, "out", days[k]!, v.usd), since: days[miss[0]!]!, ...(r.gone !== undefined ? { gone: r.gone } : {}) }); }
    }
    const secondAt = (k: number) => { const p = poolOf(g.map((r) => view(r, k)), days[k]!); return p.solid ? p.pool[1] : undefined; };
    if (!caught[n - 1]) continue;
    const a = secondAt(n - 1), b = secondAt(n - 1 - back);
    // 换上来的得今天在榜：两家都掉了榜、按补的数比出来的先后不算换人。收入差不多、天天互换位置的也不算
    const left = b ? g.find((r) => r.id === b.id)!.usd : 0;
    if (!a || a.last !== asOf || a.id === b?.id || (b && a.maker === b.maker) || Math.abs(Math.log(a.usd / Math.max(1, left))) <= 0.1) continue;
    let k = n - 1; while (k > n - back && secondAt(k - 1)?.id === a.id) k--;
    // 一周前没有第二名，多半是因为原来的那家刚掉榜或者下架：说清它是补上来的，不是新开出来的路
    const old = b ?? g.filter((r) => r.newcomer && !r.bait && r.maker !== a.maker && !near(r.last, asOf)).map((r) => view(r, r.seen.lastIndexOf(true))).filter((r) => r.days >= THIN_DAYS && r.usd >= EARN).sort((x, y) => y.usd - x.usd)[0];
    const now = old && g.find((r) => r.id === old.id)!, out_ = now && !near(now.last, asOf) ? (now.gone ? "gone" as const : "off" as const) : undefined;
    out.push({ ...at(a, "second", days[k]!), ...(old ? { was: { id: old.id, name: old.name, usd: b ? left : old.usd, ...(out_ ? { out: out_ } : {}) } } : {}) });
  }
  return out.sort((a, b) => b.usd - a.usd);
}

/** 三国合计：钱相加，App 按人头算一次，第二名取最强的那一国。prev 要拿三国的 App 放在一起算，不能把每国的加起来：有的国家看不准、没有 */
export function totalOf(by: Partial<Record<Cc, MarketSide>>, apps: Pick<MarketApp, "id" | "developer" | "name" | "usdSum" | "indie" | "reviews" | "by" | "person">[], asOf: string, prev: number | null): MarketSide {
  const xs = Object.values(by), sum = (f: (s: MarketSide) => number) => xs.reduce((n, x) => n + f(x), 0), on = apps.filter((a) => a.usdSum > 0).sort((a, b) => b.usdSum - a.usdSum);
  // 站住的第二名优先，再比多少
  const at = (s: { second: Second | null }) => (s.second ? s.second.usd + (s.second.solid ? 1e12 : 0) : 0);
  const best = xs.reduce<{ first: number; second: Second | null; floor: number }>((a, b) => (at(b) > at(a) || (!a.second && !b.second && b.first > a.first) ? b : a), { first: 0, second: null, floor: 0 });
  const just = xs.reduce<Second | null>((a, b) => (b.just && (!a || b.just.usd > a.usd) ? b.just : a), null), earn = on.filter((a) => a.indie && !baits(a.reviews) && a.usdSum >= EARN), held = earn.filter((a) => steady(spotOf(a.by, "all")!, asOf)), ok = oneEach(held.map((a) => ({ person: a.person, maker: a.developer ?? String(a.id) })));
  return {
    usd: sum((x) => x.usd), prev,
    newUsd: sum((x) => x.newUsd), baitUsd: sum((x) => x.baitUsd), thinUsd: sum((x) => x.thinUsd),
    apps: on.length, newEarn: earn.length, steady: ok.length, held: held.length, solo: ok.filter((a) => a.person).length, leader: on[0]?.name ?? null, first: best.first, second: best.second, just, floor: best.floor,
    top: on[0]?.usdSum ?? 0, p3: on[2]?.usdSum ?? null, p10: on[9]?.usdSum ?? null,
  };
}

/** 一两星评论里在说被扣费、被骗、要退款的（中、英、日） */
const CHARGED = "扣费|扣钱|扣款|误扣|自动续|自动扣|骗|诱导|误点|退款|退订|scam|charged|refund|cancel|fraud|trick|rip.?off|返金|詐欺|勝手に|解約|課金され|請求";

export async function runMarkets(ctx: RunCtx) {
  const started = new Date();
  const said = new Map((await ctx.db.execute<{ id: number; n: number; charged: number }>(sql`
    select r.app_id::float8 id, count(*)::int n, count(*) filter (where r.rating <= 2 and concat_ws(' ', r.title, r.content) ~* ${CHARGED})::int charged
    from reviews r where r.reviewed_at > now() - interval '120 days' and r.app_id in (select app_id from app_money group by 1 having greatest(sum(usd), sum(usd_30)) >= 1000) group by 1`)).map((r) => [r.id, r]));
  const rows = await ctx.db.execute<Row>(sql`
    select coalesce(k.merged_into, k.id)::float8 market, m.app_id::float8 id, m.country cc, m.usd, m.usd_prev prev, m.rank, m.paid_rank paid, m.floor, m.days, m.last_on::text last, x.brand, x.about,
           m.released::text released, m.newcomer, m.series, m.seen, m.genre_id genre, m.as_of::text as_of,
           a.name, a.icon_url icon, a.developer, a.developer_id::float8 dev, d.person, p.alive, m.first_on::text "first", coalesce(a.rating_count, 0) ratings, a.rating_avg::float8 stars, a.price::float8 price, a.currency
    from app_money m join app_markets x on x.app_id = m.app_id join markets k on k.id = x.market_id
    join apps a on a.app_id = m.app_id and a.country = m.country left join developers d on d.developer_id = a.developer_id
    left join store_presence p on p.app_id = m.app_id and p.country = m.country`);
  if (!rows.length) return;
  const asOf = rows[0]!.as_of;
  const days = Array.from({ length: DAYS }, (_, i) => new Date(Date.parse(asOf) + (i - DAYS + 1) * 86_400_000).toISOString().slice(0, 10));
  const yearAgo = new Date(Date.parse(asOf) - 365 * 86_400_000).toISOString().slice(0, 10);

  // 在下载榜上、但收入还看不见的新人：没进畅销榜不等于没人在做，也不等于没赚到钱
  const paying = new Set(rows.filter((r) => r.usd >= 500).map((r) => `${r.id}:${r.cc}`));
  const down = await ctx.db.execute<Trying & { market: number }>(sql`
    with d as (
      select c.country cc, c.chart_type chart, u.id, min(u.rk)::int best, max(c.snapshot_date) last, (array_agg(u.rk order by c.snapshot_date desc))[1]::int rank
      from chart_snapshots c cross join lateral unnest(c.app_ids) with ordinality u(id, rk)
      where c.chart_type in ('free', 'paid') and c.genre_id not in (0, 6014) and c.snapshot_date > ${asOf}::date - 14 group by 1, 2, 3),
    one as (select distinct on (id, cc) * from d order by id, cc, best)
    select coalesce(k.merged_into, k.id)::float8 market, o.id::float8 id, o.cc, o.chart, o.best, o.rank, o.last::text last, x.brand, x.about,
           coalesce(x.brand, a.name) name, a.icon_url icon, a.developer, coalesce(a.rating_count, 0)::int ratings, r.released::text released
    from one o join app_markets x on x.app_id = o.id join markets k on k.id = x.market_id join apps a on a.app_id = o.id and a.country = o.cc
    left join developers v on v.developer_id = a.developer_id
    join lateral (select min(release_date)::date released from apps z where z.app_id = o.id) r on true
    where r.released >= ${yearAgo}::date and coalesce(v.type, 'normal') = 'normal'
      and not exists (select 1 from app_money m where m.app_id = o.id and not m.newcomer)`);
  const trying = new Map([...Map.groupBy(down.filter((r) => !paying.has(`${r.id}:${r.cc}`)), (r) => r.market)].map(([m, xs]) => [m,
    CCS.flatMap((cc) => xs.filter((x) => x.cc === cc).sort((a, b) => a.best - b.best).slice(0, TRYING)).map(({ id, cc, name, about, icon, developer, released, ratings, chart, best, rank, last }): Trying => ({ id, cc, name: shortName(name), about, icon, developer, released, ratings, chart, best, rank, last }))]));

  const genreFloor = new Map(rows.map((r) => [`${r.cc}:${r.genre}`, r.floor]));
  const groups = Map.groupBy(rows, (r) => r.market);
  /** 掉榜以后查过商店的：true 已下架，false 还在架 */
  const goneOf = (r: Row) => (r.alive === null || near(r.last, asOf) ? undefined : !r.alive);
  const side = (r: Row, name: string): SideRow => ({ ...r, name, bait: baits(said.get(r.id)), maker: String(r.dev ?? r.developer ?? r.id), person: !!r.person });
  /** 有新人在赚钱的品类里门槛最低的那个，比赛道常见的门槛低一半以上才值得说 */
  const doorOf = (rs: Row[], floor: number) => { const d = rs.filter((r) => r.newcomer && r.usd >= EARN && r.floor > 0).sort((a, b) => a.floor - b.floor)[0]; return d && d.floor < floor * 0.5 ? { genre: GENRES[d.genre]?.zh ?? "", floor: d.floor } : null; };
  const out = [...groups].map(([market, rs]) => {
    const bait = (id: number) => baits(said.get(id));
    const apps: MarketApp[] = [...Map.groupBy(rs, (r) => r.id).values()].map((xs) => {
      const best = xs.reduce((a, b) => (b.usd > a.usd || (b.usd === a.usd && b.last > a.last) ? b : a));
      return {
        id: best.id, name: best.brand ?? shortName(best.name), about: best.about, icon: best.icon, developer: best.developer, ...(best.person ? { person: true } : {}), genre: best.genre, released: best.released,
        usd: Object.fromEntries(xs.filter((x) => x.usd > 0).map((x) => [x.cc, x.usd])), usdSum: xs.reduce((n, x) => n + x.usd, 0),
        by: Object.fromEntries(xs.map((x) => [x.cc, { usd: x.usd, prev: x.prev, week: Math.round(weekOf(x.series)), days: x.days, last: x.last, rank: x.rank, stars: x.stars, ratings: x.ratings, ...(x.paid ? { paid: x.paid } : {}), ...(goneOf(x) !== undefined ? { gone: goneOf(x) } : {}), ...(x.usd ? {} : { peak: Math.max(...x.series) }) }])),
        ratings: xs.reduce((n, x) => n + x.ratings, 0), stars: best.stars, starsN: best.ratings, price: best.price, currency: best.currency,
        fresh: !!best.released && best.released >= yearAgo, indie: best.newcomer,
        ...(said.has(best.id) ? { reviews: { n: said.get(best.id)!.n, charged: said.get(best.id)!.charged } } : {}),
      };
    }).sort((a, b) => b.usdSum - a.usdSum);
    // 重名的后面带开发者，不然列表里分不清
    for (const same of Map.groupBy(apps, (a) => a.name.toLowerCase()).values()) if (same.length > 1) for (const a of same) if (a.developer) { const by = [...makerOf(a.developer)]; a.name = `${a.name}（${by.length > 16 ? `${by.slice(0, 15).join("").trim()}…` : by.join("")}）`; }
    const nameOf = new Map(apps.map((a) => [a.id, a.name]));
    const from = Math.max(0, days.findIndex((_, i) => rs.some((r) => r.series[i]! >= 0)));
    const line = (sel: Row[]) => {
      const n = sel.filter((r) => r.newcomer && !bait(r.id)).map((r) => fill(r.series)), even = sel.map((r) => fill(evenLine(lineFor(r, asOf))));
      // 整个赛道的线和涨跌的百分比用同一把尺子（evenLine），再按比例放到页面写的那个数上：图和数说的是一回事
      const all = days.map((_, i) => even.reduce((t, x) => t + x[i]!, 0)), scale = sel.reduce((t, r) => t + r.usd, 0) / Math.max(1, avg(all.slice(-7))), usd = all.map((x) => Math.round(x * scale)), only = sel.every((r) => !r.usd || (r.newcomer && !bait(r.id)));
      return {
        usd: usd.slice(from),
        // 那天一个新人都看不见，就断开，不画成 0；钱全在新人手里的，两条线是同一条
        newUsd: days.map((_, i) => { const t = n.reduce((k, x) => k + x[i]!, 0); return t <= 0 ? null : only ? usd[i]! : Math.min(usd[i]!, Math.round(t)); }).slice(from),
      };
    };
    const by: MarketData["by"] = Object.fromEntries(CCS.flatMap((cc) => { const c = rs.filter((r) => r.cc === cc); return c.length ? [[cc, sideOf(c.map((r) => side(r, nameOf.get(r.id)!)), asOf)]] : []; }));
    const genre = [...Map.groupBy(rs, (r) => r.genre)].sort((a, b) => b[1].length - a[1].length)[0]![0];
    const drawn = [...apps.filter((a) => a.indie && a.usdSum > 0).slice(0, LINES), ...apps.filter((a) => a.indie && !a.usdSum).slice(0, 8)];
    const each = <T,>(f: (r: Row) => T) => Object.fromEntries(drawn.map((a) => [a.id, Object.fromEntries(rs.filter((r) => r.id === a.id).map((r) => [r.cc, f(r)]))]));
    const data: MarketData = {
      floors: Object.fromEntries(CCS.flatMap((cc) => { const f = by[cc]?.floor || genreFloor.get(`${cc}:${genre}`); return f ? [[cc, f]] : []; })),
      total: totalOf(by, apps, asOf, beforeUsd(rs.reduce((n, r) => n + r.usd, 0), rs.map((r) => lineFor(r, asOf)))), by, doors: Object.fromEntries(CCS.flatMap((cc) => { const d = doorOf(rs.filter((r) => r.cc === cc), by[cc]?.floor ?? 0); return d ? [[cc, d]] : []; })),
      apps: apps.filter((a, i) => i < KEEP || a.indie).slice(0, KEEP * 2),
      days: days.slice(from), daily: { all: line(rs), us: line(rs.filter((r) => r.cc === "us")), jp: line(rs.filter((r) => r.cc === "jp")), cn: line(rs.filter((r) => r.cc === "cn")) },
      trying: trying.get(market) ?? [],
      lines: each((r) => fill(r.series).slice(from).map(trim3)), on: each((r) => bits(r, from)),
    };
    return { marketId: market, asOf, data, computedAt: started };
  });
  const changes = changesOf(rows.map((r) => ({ ...side(r, r.brand ?? shortName(r.name)), market: r.market, about: r.about, first: r.first, gone: goneOf(r) })), days);
  await ctx.db.transaction(async (tx) => {
    await tx.execute(sql`insert into insight_cache (key, value, computed_at) values ('market-changes', ${JSON.stringify({ asOf, items: changes })}::jsonb, now())
      on conflict (key) do update set value = excluded.value, computed_at = excluded.computed_at`);
    await tx.delete(marketStats);
    for (let i = 0; i < out.length; i += 200) await tx.insert(marketStats).values(out.slice(i, i + 200));
  });
  log("markets", `${asOf}：${out.length} 个赛道有收入，其中 ${out.filter((o) => o.data.total.newEarn > 0).length} 个有新人在赚钱`);
  await recordStep(ctx, "markets", started, { markets: out.length, asOf }, "ok");
}
