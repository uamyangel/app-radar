/**
 * 赛道汇总（docs/market-method.md 第 5 节）：把成员的月收入按赛道加起来，一个赛道一行写进 market_stats。不调 AI，每次整表重算。
 */
import { marketStats } from "@app-radar/shared";
import { baits, CCS, EARN, shortName, THIN_DAYS, type Cc, type MarketApp, type MarketData, type MarketSide, type Second } from "@app-radar/shared/markets";
import { sql } from "@app-radar/shared/orm";
import { log, recordStep, type RunCtx } from "./runner.ts";

const KEEP = 80;
const DAYS = 35;

type Row = {
  market: number; id: number; cc: Cc; usd: number; prev: number | null; rank: number | null; days: number; last: string; brand: string | null; about: string | null;
  released: string | null; newcomer: boolean; series: number[]; genre: number; as_of: string;
  name: string; icon: string | null; developer: string | null; ratings: number; price: number | null; currency: string | null;
};

/** 那天没采到（-1）用前一天的 */
const fill = (xs: number[]) => { let last = xs.find((x) => x >= 0) ?? 0; return xs.map((x) => (x < 0 ? last : (last = x))); };
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

type SideRow = { id: number; cc: Cc; usd: number; prev: number | null; days: number; series: number[]; newcomer: boolean; bait: boolean };
/** 一个国家里：全部、新人、第二名新人各多少 */
export function sideOf(rows: SideRow[]): MarketSide {
  const s = rows.map((r) => r.usd).filter((x) => x > 0).sort((a, b) => b - a), sum = (xs: { usd: number }[]) => xs.reduce((n, r) => n + r.usd, 0);
  const fresh = rows.filter((r) => r.newcomer && !r.bait && r.usd > 0).sort((a, b) => b.usd - a.usd), two = fresh[1];
  // 一周前谁是第二名不重要，只看那时第二名赚多少；包括现在已经掉出去的
  const week = rows.filter((r) => r.newcomer && !r.bait).map((r) => avg(r.series.slice(-14, -7).filter((x) => x >= 0))).sort((a, b) => b - a)[1] ?? 0;
  const before = rows.map((r) => r.series.slice(-28, -21).filter((x) => x >= 0));
  return {
    usd: sum(rows), prev: before.some((xs) => xs.some((x) => x > 0)) ? Math.round(before.reduce((n, xs) => n + avg(xs), 0)) : null,
    newUsd: sum(fresh), baitUsd: sum(rows.filter((r) => r.newcomer && r.bait)), thinUsd: sum(fresh.filter((r) => r.days < THIN_DAYS)),
    apps: s.length, newEarn: fresh.filter((r) => r.usd >= EARN).length,
    first: fresh[0]?.usd ?? 0, second: two ? { cc: two.cc, id: two.id, usd: two.usd, prev: two.prev, days: two.days, week: Math.round(week) } : null,
    top: s[0] ?? 0, p3: s[2] ?? null, p10: s[9] ?? null,
  };
}

/** 三国合计：钱相加，App 按人头算一次，第二名取最强的那一国 */
export function totalOf(by: Partial<Record<Cc, MarketSide>>, apps: Pick<MarketApp, "usdSum" | "indie" | "reviews">[]): MarketSide {
  const xs = Object.values(by), sum = (f: (s: MarketSide) => number) => xs.reduce((n, x) => n + f(x), 0), on = apps.filter((a) => a.usdSum > 0).sort((a, b) => b.usdSum - a.usdSum);
  const best = xs.reduce<{ first: number; second: Second | null }>((a, b) => ((b.second?.usd ?? 0) > (a.second?.usd ?? 0) || (!a.second && !b.second && b.first > a.first) ? b : a), { first: 0, second: null });
  return {
    usd: sum((x) => x.usd), prev: xs.some((x) => x.prev !== null) ? sum((x) => x.prev ?? 0) : null,
    newUsd: sum((x) => x.newUsd), baitUsd: sum((x) => x.baitUsd), thinUsd: sum((x) => x.thinUsd),
    apps: on.length, newEarn: on.filter((a) => a.indie && !baits(a.reviews) && a.usdSum >= EARN).length, first: best.first, second: best.second,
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
    select coalesce(k.merged_into, k.id)::float8 market, m.app_id::float8 id, m.country cc, m.usd, m.usd_prev prev, m.rank, m.days, m.last_on::text last, x.brand, x.about,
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
    const bait = (id: number) => baits(said.get(id));
    const apps: MarketApp[] = [...Map.groupBy(rs, (r) => r.id).values()].map((xs) => {
      const best = xs.reduce((a, b) => (b.usd > a.usd || (b.usd === a.usd && b.last > a.last) ? b : a));
      return {
        id: best.id, name: best.brand ?? shortName(best.name), about: best.about, icon: best.icon, developer: best.developer, genre: best.genre, released: best.released,
        usd: Object.fromEntries(xs.filter((x) => x.usd > 0).map((x) => [x.cc, x.usd])), usdSum: xs.reduce((n, x) => n + x.usd, 0),
        by: Object.fromEntries(xs.map((x) => [x.cc, { usd: x.usd, prev: x.prev, days: x.days, last: x.last, rank: x.rank }])),
        ratings: xs.reduce((n, x) => n + x.ratings, 0), price: best.price, currency: best.currency,
        fresh: !!best.released && best.released >= yearAgo, indie: best.newcomer,
        ...(said.has(best.id) ? { reviews: { n: said.get(best.id)!.n, charged: said.get(best.id)!.charged } } : {}),
      };
    }).sort((a, b) => b.usdSum - a.usdSum);
    // 重名的后面带开发者，不然列表里分不清
    for (const same of Map.groupBy(apps, (a) => a.name.toLowerCase()).values()) if (same.length > 1) for (const a of same) if (a.developer) a.name = `${a.name}（${a.developer.replace(/,?\s*(Inc|LLC|Ltd|Limited|Co|Corp|GmbH)\b\.?/gi, "").replace(/(有限责任公司|有限公司|株式会社)/g, "").trim()}）`;
    const sum = (sel: Row[]) => { const f = sel.map((r) => fill(r.series)); return days.map((_, i) => Math.round(f.reduce((n, s) => n + s[i]!, 0))); };
    const all = sum(rs), fresh = sum(rs.filter((r) => r.newcomer && !bait(r.id)));
    const from = days.findIndex((_, i) => rs.some((r) => r.series[i]! >= 0));
    const by: MarketData["by"] = Object.fromEntries(CCS.flatMap((cc) => { const c = rs.filter((r) => r.cc === cc); return c.length ? [[cc, sideOf(c.map((r) => ({ ...r, bait: bait(r.id) })))]] : []; }));
    const data: MarketData = {
      total: totalOf(by, apps), by,
      apps: apps.filter((a, i) => i < KEEP || a.indie).slice(0, KEEP * 2),
      daily: days.map((d, i) => ({ d, usd: all[i]!, newUsd: fresh[i]! })).slice(Math.max(0, from)),
    };
    return { marketId: market, asOf, data, computedAt: started };
  });
  await ctx.db.transaction(async (tx) => {
    await tx.delete(marketStats);
    for (let i = 0; i < out.length; i += 200) await tx.insert(marketStats).values(out.slice(i, i + 200));
  });
  log("markets", `${asOf}：${out.length} 个赛道有收入，其中 ${out.filter((o) => o.data.total.newEarn > 0).length} 个有新人在赚钱`);
  await recordStep(ctx, "markets", started, { markets: out.length, asOf }, "ok");
}
