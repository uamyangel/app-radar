/**
 * 赛道汇总（docs/market-method.md 第 5 节）：把成员的月收入按赛道加起来，一个赛道一行写进 market_stats。不调 AI，每次整表重算。
 */
import { marketStats } from "@app-radar/shared";
import { baits, CCS, EARN, seenDays, shortName, spotOf, steady, THIN_DAYS, type Cc, type Change, type MarketApp, type MarketData, type MarketSide, type Second, type Trying } from "@app-radar/shared/markets";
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
  name: string; icon: string | null; developer: string | null; ratings: number; stars: number | null; price: number | null; currency: string | null;
};

/** 那天没采到（-1）用前一天的 */
const fill = (xs: number[]) => { let last = xs.find((x) => x >= 0) ?? 0; return xs.map((x) => (x < 0 ? last : (last = x))); };
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

/** 只留三位有效数字：走势只用来画 */
const trim3 = (x: number) => { const m = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(1, x))) - 2); return Math.round(x / m) * m; };
const weekOf = (xs: number[]) => avg(xs.slice(-14, -7).filter((x) => x >= 0));

type SideRow = { id: number; name: string; icon: string | null; cc: Cc; usd: number; prev: number | null; days: number; last: string; paid?: number | null; series: number[]; seen: boolean[]; newcomer: boolean; bait: boolean; floor: number; stars: number | null; ratings: number };
const bits = (r: { seen: boolean[]; series: number[] }, from = 0) => seenDays(r.seen, r.series).slice(from).map(Number).join("");
/** 从高到低的新人，和拿来排第二名的那几个：站稳的凑得够两个，就在它们里面排。刚露头几天的冲得再高，也还不算站住 */
function poolOf<T extends Pick<SideRow, "newcomer" | "bait" | "usd" | "days" | "stars" | "ratings">>(rows: T[]) {
  const fresh = rows.filter((r) => r.newcomer && !r.bait && r.usd > 0).sort((a, b) => b.usd - a.usd), solid = fresh.filter(steady);
  return { fresh, solid: solid.length >= 2, pool: solid.length >= 2 ? solid : fresh };
}
/** 开发者的短名字。有人拿邮箱当开发者名，取 @ 后面的那个词 */
export const makerOf = (s: string) => (s.match(/@([\w-]+)/)?.[1] ?? s.replace(/,?\s*(Inc|LLC|Ltd|Limited|Co|Corp|GmbH)\b\.?/gi, "").replace(/(有限责任公司|有限公司|株式会社)/g, "")).trim();
/** 赛道的门槛：成员所在品类的门槛，取中间的那个（成员多在同一个品类） */
const floorOf = (xs: number[]) => { const s = xs.filter((x) => x > 0).sort((a, b) => a - b); return s[Math.floor((s.length - 1) / 2)] ?? 0; };
/** 一个国家里：全部、新人、第二名新人各多少 */
export function sideOf(rows: SideRow[]): MarketSide {
  const s = rows.map((r) => r.usd).filter((x) => x > 0).sort((a, b) => b - a), sum = (xs: { usd: number }[]) => xs.reduce((n, r) => n + r.usd, 0);
  const { fresh, solid, pool } = poolOf(rows), today = rows.map((r) => r.last).sort().at(-1);
  const second = (r: SideRow | undefined, ok: boolean): Second | null => (r ? {
    cc: r.cc, id: r.id, name: r.name, icon: r.icon, usd: r.usd, prev: r.prev, days: r.days, week: Math.round(weekOf(r.series)), solid: ok, stars: r.stars, ratings: r.ratings, paid: !!r.paid, line: fill(r.series).map(trim3), on: bits(r),
    skipped: ok ? fresh.filter((x) => x.usd > r.usd && !steady(x)).map((x) => ({ id: x.id, name: x.name, days: x.days, stars: x.stars })) : [],
  } : null);
  // 刚冒出的第二家：一周前谁是第二名不重要，只看那时第二名赚多少；包括现在已经掉出去的
  const week = rows.filter((r) => r.newcomer && !r.bait).map((r) => weekOf(r.series)).sort((a, b) => b - a)[1] ?? 0;
  const up = fresh.filter((r) => r.last === today)[1], isNew = !!up && up.usd >= 5000 && up.days >= 3 && week <= up.usd * 0.45 && Math.max(0, ...up.series.slice(0, -7)) <= up.usd * 0.6;
  const before = rows.map((r) => r.series.slice(-28, -21).filter((x) => x >= 0));
  return {
    usd: sum(rows), prev: before.some((xs) => xs.some((x) => x > 0)) ? Math.round(before.reduce((n, xs) => n + avg(xs), 0)) : null,
    newUsd: sum(fresh), baitUsd: sum(rows.filter((r) => r.newcomer && r.bait)), thinUsd: sum(fresh.filter((r) => r.days < THIN_DAYS)),
    apps: s.length, newEarn: fresh.filter((r) => r.usd >= EARN).length, steady: fresh.filter((r) => r.usd >= EARN && steady(r)).length,
    first: pool[0]?.usd ?? 0, second: second(pool[1], solid), just: isNew ? second(up, steady(up)) : null, floor: floorOf(rows.map((r) => r.floor)),
    top: s[0] ?? 0, p3: s[2] ?? null, p10: s[9] ?? null,
  };
}

type ChangeRow = SideRow & { market: number; about: string | null };
/** 和前一天比：今天第一次上榜的、昨天还在今天掉出去的、第二名换了人的赛道 */
export function changesOf(rows: ChangeRow[]): Change[] {
  const out: Change[] = [], at = (r: ChangeRow, kind: Change["kind"], usd = r.usd): Change => ({ kind, market: r.market, cc: r.cc, id: r.id, name: r.name, icon: r.icon, about: r.about, usd });
  const n = rows[0]?.seen.length ?? 0, before = (r: ChangeRow) => { const first = r.seen.indexOf(true), k = r.series.flatMap((x, i) => (i >= first && i >= n - 8 && i < n - 1 && x >= 0 ? [x] : [])); return r.seen.slice(n - 8, n - 1).some(Boolean) ? Math.round(avg(k)) : 0; };
  for (const g of Map.groupBy(rows, (r) => `${r.market}:${r.cc}`).values()) {
    const caught = g[0]!.series[n - 1]! >= 0 && g[0]!.series[n - 2]! >= 0; // 两天都采到了榜单才能比
    if (!caught) continue;
    for (const r of g) {
      if (!r.newcomer || r.bait) continue;
      if (r.seen[n - 1] && r.seen.indexOf(true) === n - 1 && r.usd >= EARN) out.push(at(r, "in"));
      if (!r.seen[n - 1] && r.seen[n - 2] && r.days >= THIN_DAYS && before(r) >= EARN) out.push(at(r, "out"));
    }
    // 换上来的得今天在榜：两家都掉了榜、按补的数比出来的先后不算换人
    const now = poolOf(g), old = poolOf(g.map((r) => ({ ...r, usd: before(r), days: r.days - Number(r.seen[n - 1]) })));
    const a = now.solid ? now.pool[1] : undefined, b = old.solid ? old.pool[1] : undefined;
    // 两家收入差不多、天天互换位置的不算
    const left = b ? g.find((r) => r.id === b.id)!.usd : 0;
    if (a && a.seen[n - 1] && a.usd >= EARN && a.id !== b?.id && Math.abs(Math.log(a.usd / Math.max(1, left))) > 0.1) out.push({ ...at(a, "second"), ...(b ? { was: { id: b.id, name: b.name, usd: left } } : {}) });
  }
  return out.sort((a, b) => b.usd - a.usd);
}

/** 三国合计：钱相加，App 按人头算一次，第二名取最强的那一国 */
export function totalOf(by: Partial<Record<Cc, MarketSide>>, apps: Pick<MarketApp, "usdSum" | "indie" | "reviews" | "by" | "stars" | "starsN">[]): MarketSide {
  const xs = Object.values(by), sum = (f: (s: MarketSide) => number) => xs.reduce((n, x) => n + f(x), 0), on = apps.filter((a) => a.usdSum > 0).sort((a, b) => b.usdSum - a.usdSum);
  // 站住的第二名优先，再比多少
  const at = (s: { second: Second | null }) => (s.second ? s.second.usd + (s.second.solid ? 1e12 : 0) : 0);
  const best = xs.reduce<{ first: number; second: Second | null; floor: number }>((a, b) => (at(b) > at(a) || (!a.second && !b.second && b.first > a.first) ? b : a), { first: 0, second: null, floor: 0 });
  const just = xs.reduce<Second | null>((a, b) => (b.just && (!a || b.just.usd > a.usd) ? b.just : a), null), earn = on.filter((a) => a.indie && !baits(a.reviews) && a.usdSum >= EARN);
  return {
    usd: sum((x) => x.usd), prev: xs.some((x) => x.prev !== null) ? sum((x) => x.prev ?? 0) : null,
    newUsd: sum((x) => x.newUsd), baitUsd: sum((x) => x.baitUsd), thinUsd: sum((x) => x.thinUsd),
    apps: on.length, newEarn: earn.length, steady: earn.filter((a) => steady({ days: spotOf(a.by, "all")!.days, stars: a.stars, ratings: a.starsN })).length, first: best.first, second: best.second, just, floor: best.floor,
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
           a.name, a.icon_url icon, a.developer, coalesce(a.rating_count, 0) ratings, a.rating_avg::float8 stars, a.price::float8 price, a.currency
    from app_money m join app_markets x on x.app_id = m.app_id join markets k on k.id = x.market_id
    join apps a on a.app_id = m.app_id and a.country = m.country`);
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
  const out = [...groups].map(([market, rs]) => {
    const bait = (id: number) => baits(said.get(id));
    const apps: MarketApp[] = [...Map.groupBy(rs, (r) => r.id).values()].map((xs) => {
      const best = xs.reduce((a, b) => (b.usd > a.usd || (b.usd === a.usd && b.last > a.last) ? b : a));
      return {
        id: best.id, name: best.brand ?? shortName(best.name), about: best.about, icon: best.icon, developer: best.developer, genre: best.genre, released: best.released,
        usd: Object.fromEntries(xs.filter((x) => x.usd > 0).map((x) => [x.cc, x.usd])), usdSum: xs.reduce((n, x) => n + x.usd, 0),
        by: Object.fromEntries(xs.map((x) => [x.cc, { usd: x.usd, prev: x.prev, week: Math.round(weekOf(x.series)), days: x.days, last: x.last, rank: x.rank, ...(x.paid ? { paid: x.paid } : {}), ...(x.usd ? {} : { peak: Math.max(...x.series) }) }])),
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
      const f = sel.map((r) => fill(r.series)), n = sel.filter((r) => r.newcomer && !bait(r.id)).map((r) => ({ f: fill(r.series), seen: r.seen }));
      return {
        usd: days.map((_, i) => Math.round(f.reduce((t, x) => t + x[i]!, 0))).slice(from),
        // 那天一个新人都看不见，就断开，不画成 0
        newUsd: days.map((_, i) => { const t = n.reduce((k, x) => k + x.f[i]!, 0); return t > 0 ? Math.round(t) : null; }).slice(from),
      };
    };
    const by: MarketData["by"] = Object.fromEntries(CCS.flatMap((cc) => { const c = rs.filter((r) => r.cc === cc); return c.length ? [[cc, sideOf(c.map((r) => ({ ...r, name: nameOf.get(r.id)!, bait: bait(r.id) })))]] : []; }));
    const genre = [...Map.groupBy(rs, (r) => r.genre)].sort((a, b) => b[1].length - a[1].length)[0]![0];
    const drawn = [...apps.filter((a) => a.indie && a.usdSum > 0).slice(0, LINES), ...apps.filter((a) => a.indie && !a.usdSum).slice(0, 8)];
    const each = <T,>(f: (r: Row) => T) => Object.fromEntries(drawn.map((a) => [a.id, Object.fromEntries(rs.filter((r) => r.id === a.id).map((r) => [r.cc, f(r)]))]));
    const data: MarketData = {
      floors: Object.fromEntries(CCS.flatMap((cc) => { const f = by[cc]?.floor || genreFloor.get(`${cc}:${genre}`); return f ? [[cc, f]] : []; })),
      total: totalOf(by, apps), by,
      apps: apps.filter((a, i) => i < KEEP || a.indie).slice(0, KEEP * 2),
      days: days.slice(from), daily: { all: line(rs), us: line(rs.filter((r) => r.cc === "us")), jp: line(rs.filter((r) => r.cc === "jp")), cn: line(rs.filter((r) => r.cc === "cn")) },
      trying: trying.get(market) ?? [],
      lines: each((r) => fill(r.series).slice(from).map(trim3)), on: each((r) => bits(r, from)),
    };
    return { marketId: market, asOf, data, computedAt: started };
  });
  const today = changesOf(rows.map((r) => ({ ...r, name: r.brand ?? shortName(r.name), bait: baits(said.get(r.id)) })));
  await ctx.db.transaction(async (tx) => {
    await tx.execute(sql`insert into insight_cache (key, value, computed_at) values ('market-today', ${JSON.stringify({ asOf, items: today })}::jsonb, now())
      on conflict (key) do update set value = excluded.value, computed_at = excluded.computed_at`);
    await tx.delete(marketStats);
    for (let i = 0; i < out.length; i += 200) await tx.insert(marketStats).values(out.slice(i, i + 200));
  });
  log("markets", `${asOf}：${out.length} 个赛道有收入，其中 ${out.filter((o) => o.data.total.newEarn > 0).length} 个有新人在赚钱`);
  await recordStep(ctx, "markets", started, { markets: out.length, asOf }, "ok");
}
