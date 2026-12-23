/**
 * 赛道汇总（docs/market-method.md 第 5 节）：把成员的月收入按赛道加起来，一个赛道一行写进 market_stats。不调 AI，每次整表重算。
 */
import { marketStats } from "@app-radar/shared";
import { baits, CCS, EARN, type Cc, type MarketApp, type MarketData, type MarketSide } from "@app-radar/shared/markets";
import { sql } from "@app-radar/shared/orm";
import { log, recordStep, type RunCtx } from "./runner.ts";

const KEEP = 80;
const DAYS = 35;

type Row = {
  market: number; id: number; cc: Cc; usd: number; usd30: number; prev: number | null; rank: number | null; days: number;
  released: string | null; newcomer: boolean; series: number[]; genre: number; as_of: string;
  name: string; icon: string | null; developer: string | null; ratings: number; price: number | null; currency: string | null;
};

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2]! : (s[n / 2 - 1]! + s[n / 2]!) / 2) : null; };
/** 逐日相加；那天没采到（-1）用前一天的 */
const fill = (xs: number[]) => { let last = xs.find((x) => x >= 0) ?? 0; return xs.map((x) => (x < 0 ? last : (last = x))); };

export function sideOf(rows: { usd30: number; usd: number; prev: number | null; newcomer: boolean; bait?: boolean }[]): MarketSide {
  const s = rows.map((r) => r.usd30).sort((a, b) => b - a);
  const add = (xs: { usd30: number }[]) => xs.reduce((n, r) => n + r.usd30, 0);
  const fresh = rows.filter((r) => r.newcomer && !r.bait).sort((a, b) => b.usd30 - a.usd30);
  return {
    newEarn: fresh.filter((r) => r.usd30 >= EARN).length, newTop: fresh.slice(0, 3).map((r) => r.usd30),
    usd: s.reduce((a, b) => a + b, 0), newUsd: add(fresh), baitUsd: add(rows.filter((r) => r.newcomer && r.bait)),
    apps: rows.length, newApps: fresh.length,
    top: s[0] ?? 0, p3: s[2] ?? null, p10: s[9] ?? null,
    newMedian: median(fresh.map((r) => r.usd30)),
    now: rows.reduce((n, r) => n + r.usd, 0), prev: rows.some((r) => r.prev !== null) ? rows.reduce((n, r) => n + (r.prev ?? 0), 0) : null,
  };
}

/** 一两星评论里在说被扣费、被骗、要退款的（中、英、日） */
const CHARGED = "扣费|扣钱|扣款|误扣|自动续|自动扣|骗|诱导|误点|退款|退订|scam|charged|refund|cancel|fraud|trick|rip.?off|返金|詐欺|勝手に|解約|課金され|請求";

export async function runMarkets(ctx: RunCtx) {
  const started = new Date();
  const said = new Map((await ctx.db.execute<{ id: number; n: number; charged: number }>(sql`
    select r.app_id::float8 id, count(*)::int n, count(*) filter (where r.rating <= 2 and concat_ws(' ', r.title, r.content) ~* ${CHARGED})::int charged
    from reviews r where r.reviewed_at > now() - interval '120 days' and r.app_id in (select app_id from app_money group by 1 having sum(usd_30) >= 1000) group by 1`)).map((r) => [r.id, r]));
  const rows = await ctx.db.execute<Row>(sql`
    select coalesce(k.merged_into, k.id)::float8 market, m.app_id::float8 id, m.country cc, m.usd, m.usd_30 "usd30", m.usd_prev prev, m.rank, m.days,
           m.released::text released, m.newcomer, m.series, m.genre_id genre, m.as_of::text as_of,
           a.name, a.icon_url icon, a.developer, coalesce(a.rating_count, 0) ratings, a.price::float8 price, a.currency
    from app_money m join app_markets x on x.app_id = m.app_id join markets k on k.id = x.market_id
    join apps a on a.app_id = m.app_id and a.country = m.country`);
  if (!rows.length) return;
  const asOf = rows[0]!.as_of;
  const days = Array.from({ length: DAYS }, (_, i) => new Date(Date.parse(asOf) + (i - DAYS + 1) * 86_400_000).toISOString().slice(0, 10));
  const yearAgo = new Date(Date.parse(asOf) - 365 * 86_400_000).toISOString().slice(0, 10);

  const groups = Map.groupBy(rows, (r) => r.market);
  const out = [...groups].map(([market, rs]) => {
    const apps: MarketApp[] = [...Map.groupBy(rs, (r) => r.id).values()].map((xs) => {
      const best = xs.reduce((a, b) => (b.usd30 > a.usd30 ? b : a));
      return {
        id: best.id, name: best.name, icon: best.icon, developer: best.developer, genre: best.genre, released: best.released,
        usd: Object.fromEntries(xs.map((x) => [x.cc, x.usd30])), usdSum: xs.reduce((n, x) => n + x.usd30, 0),
        now: xs.reduce((n, x) => n + x.usd, 0), prev: xs.some((x) => x.prev !== null) ? xs.reduce((n, x) => n + (x.prev ?? 0), 0) : null,
        days: Math.max(...xs.map((x) => x.days)),
        rank: Object.fromEntries(xs.filter((x) => x.rank !== null).map((x) => [x.cc, x.rank!])),
        ratings: xs.reduce((n, x) => n + x.ratings, 0), price: best.price, currency: best.currency,
        fresh: !!best.released && best.released >= yearAgo, indie: best.newcomer,
        ...(said.has(best.id) ? { reviews: { n: said.get(best.id)!.n, charged: said.get(best.id)!.charged } } : {}),
      };
    }).sort((a, b) => b.usdSum - a.usdSum);
    const sum = (sel: Row[]) => { const f = sel.map((r) => fill(r.series)); return days.map((_, i) => Math.round(f.reduce((n, s) => n + s[i]!, 0))); };
    const all = sum(rs), fresh = sum(rs.filter((r) => r.newcomer && !baits(said.get(r.id))));
    const from = days.findIndex((_, i) => rs.some((r) => r.series[i]! >= 0));
    // 三国合计后，第二名新人这 7 天和前 7 天各多少
    const freshSeries = [...Map.groupBy(rs.filter((r) => r.newcomer && !baits(said.get(r.id))), (r) => r.id).values()].map(sum);
    const secondAt = (a: number, b: number) => Math.round(freshSeries.map((s) => s.slice(a, b).reduce((n, v) => n + v, 0) / (b - a)).sort((x, y) => y - x)[1] ?? 0);
    const data: MarketData = {
      second: { now: secondAt(DAYS - 7, DAYS), week: secondAt(DAYS - 14, DAYS - 7) },
      total: sideOf(apps.map((a) => ({ usd30: a.usdSum, usd: a.now, prev: a.prev, newcomer: a.indie, bait: baits(a.reviews) }))),
      by: Object.fromEntries(CCS.flatMap((cc) => { const c = rs.filter((r) => r.cc === cc); return c.length ? [[cc, sideOf(c.map((r) => ({ ...r, bait: baits(said.get(r.id)) })))]] : []; })),
      apps: apps.filter((a, i) => i < KEEP || a.indie).slice(0, KEEP * 2),
      daily: days.map((d, i) => ({ d, usd: all[i]!, newUsd: fresh[i]! })).slice(Math.max(0, from)),
    };
    return { marketId: market, asOf, data, computedAt: started };
  });
  await ctx.db.transaction(async (tx) => {
    await tx.delete(marketStats);
    for (let i = 0; i < out.length; i += 200) await tx.insert(marketStats).values(out.slice(i, i + 200));
  });
  log("markets", `${asOf}：${out.length} 个赛道有收入，其中 ${out.filter((o) => o.data.total.newApps > 0).length} 个有新人在赚钱`);
  await recordStep(ctx, "markets", started, { markets: out.length, asOf }, "ok");
}
