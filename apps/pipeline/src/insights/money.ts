/**
 * 收入折算（docs/market-method.md 第 3 节）：把每天的畅销榜名次换成月收入，写进 app_money。不调 AI，每次整表重算。
 * 不在畅销榜、但在付费榜的日子，收入按付费榜名次一天卖几份 × 单价算：摄影这类门槛高的品类，付费榜前几名也进不了畅销榜前 100。
 */
import { appMoney, GAMES_GENRE_ID } from "@app-radar/shared";
import type { Cc } from "@app-radar/shared/markets";
import { dailyUsd, fitMoney, floorUsd, FX, monthlyUsd, paidUsd, topRanks, usdOn, type Snapshot } from "@app-radar/shared/money";
import { sql } from "@app-radar/shared/orm";
import { log, recordStep, type RunCtx } from "./runner.ts";

const DAYS = 35;
/** 换算线只用最近这么多天的榜单定：市场在变，太早的不算数 */
const FIT_DAYS = 60;
/** 开发者名下上架超过一年的产品每月合计赚到这个数，它的新产品就不算新人（有现成的流量和投放能力） */
const ESTABLISHED = 50_000;
/** 只在付费榜上、一个月不到这个数的不留：付费榜后半段一天卖不出一份，列出来全是噪声 */
const PAID_MIN = 300;

const addDays = (d: string, n: number) => new Date(Date.parse(d) + n * 86_400_000).toISOString().slice(0, 10);
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export async function runMoney(ctx: RunCtx) {
  const started = new Date();
  const snaps = await ctx.db.execute<Snapshot>(sql`
    select country, genre_id::int "genreId", snapshot_date::text date, app_ids::float8[] "appIds"
    from chart_snapshots where chart_type = 'grossing' order by snapshot_date`);
  const paid = await ctx.db.execute<Snapshot>(sql`
    select country, genre_id::int "genreId", snapshot_date::text date, app_ids::float8[] "appIds"
    from chart_snapshots where chart_type = 'paid' order by snapshot_date`);
  // iap 是空数组：商店页查过，确实没有内购。null 是没查过
  const priced = await ctx.db.execute<{ id: number; cc: Cc; price: number; pure: boolean }>(sql`
    select app_id::float8 id, country cc, price::float8 price, coalesce(iap = '[]'::jsonb, false) pure from apps where price > 0`);
  const price = new Map(priced.map((p) => [`${p.cc}:${p.id}`, p.price]));
  const pure = new Map(priced.filter((p) => p.pure).map((p) => [`${p.cc}:${p.id}`, p.price * FX[p.cc]]));
  const meta = await ctx.db.execute<{ id: number } & AppInfo>(sql`
    select a.app_id::float8 id, min(a.release_date)::date::text released, min(a.developer_id)::float8 dev, coalesce(min(d.type), 'normal') type, bool_or(a.primary_genre_id = ${GAMES_GENRE_ID}) game
    from apps a left join developers d on d.developer_id = a.developer_id
    where a.app_id in (select unnest(app_ids) from chart_snapshots where chart_type in ('grossing', 'paid'))
    group by 1`);
  const { model, rows, asOf } = moneyRows({ snaps, paid, price, pure, info: new Map(meta.map((m) => [m.id, m])) });
  await ctx.db.transaction(async (tx) => {
    await tx.delete(appMoney);
    for (let i = 0; i < rows.length; i += 1000) await tx.insert(appMoney).values(rows.slice(i, i + 1000));
    await tx.execute(sql`insert into insight_cache (key, value, computed_at) values ('money-model', ${JSON.stringify(model)}::jsonb, now())
      on conflict (key) do update set value = excluded.value, computed_at = excluded.computed_at`);
  });
  const sum = (cc: string) => Math.round(rows.filter((r) => r.country === cc).reduce((n, r) => n + r.usd, 0) / 1e6);
  log("money", `${asOf}：${rows.length} 行，新人 ${new Set(rows.filter((r) => r.newcomer).map((r) => r.appId)).size} 个；榜上月收入合计（百万美元）us ${sum("us")} jp ${sum("jp")} cn ${sum("cn")}`);
  await recordStep(ctx, "money", started, { rows: rows.length, asOf }, "ok");
}

export type AppInfo = { released: string | null; dev: number | null; type: string; game: boolean | null };
/** 只看传进来的榜单，按最后一天算每个 App 在每个国家的收入。回测用同一个函数：传截到某天的榜单，得到的就是那天会看到的 */
export function moneyRows({ snaps, paid, price, pure, info }: { snaps: Snapshot[]; paid: Snapshot[]; price: Map<string, number>; pure: Map<string, number>; info: Map<number, AppInfo> }) {
  const asOf = snaps[snaps.length - 1]!.date, since = addDays(asOf, -FIT_DAYS), recent = (xs: Snapshot[]) => xs.filter((s) => s.date > since);
  const games = new Set([...[...info].flatMap(([id, i]) => (i.game ? [id] : [])), ...snaps.flatMap((s) => (s.genreId === GAMES_GENRE_ID ? s.appIds : []))]);
  const model = fitMoney(recent(snaps), { snaps: recent(paid), pure, games }), top = topRanks(snaps, games);

  // 哪些天采到了：按国家和品类分开记，不然哪天少采一张榜，整个品类都会被当成掉出去了。总榜没采到的那天也不算，头部的收入会被压低
  const dates = new Map<string, Set<string>>(), chartOf = (s: { country: string; genreId: number }) => `${s.country}:${s.genreId}`;
  type Acc = { cc: Cc; genre: number; id: number; at: Map<string, number>; rank: Map<string, number>; paid: Map<string, number> };
  const acc = new Map<string, Acc>();
  for (const s of snaps) {
    const o = top.get(`${s.country}:${s.date}`);
    if (s.genreId === 0 || s.genreId === GAMES_GENRE_ID || !o || !s.appIds.length) continue;
    dates.set(chartOf(s), (dates.get(chartOf(s)) ?? new Set()).add(s.date));
    s.appIds.forEach((id, i) => {
      const k = `${id}:${s.country}`;
      const a = acc.get(k) ?? { cc: s.country, genre: s.genreId, id, at: new Map(), rank: new Map(), paid: new Map() };
      a.genre = s.genreId; // 换过品类的以最新的为准
      a.at.set(s.date, monthlyUsd(model, s.country, s.genreId, i + 1, o.get(id) ?? null));
      a.rank.set(s.date, i + 1);
      acc.set(k, a);
    });
  }
  // 畅销榜看不见的日子，用付费榜补：下载收入是它收入的下限，又不会高过畅销榜第 100 名
  for (const s of paid) {
    if (s.genreId === 0 || s.genreId === GAMES_GENRE_ID || !dates.get(chartOf(s))?.has(s.date)) continue;
    const floor = floorUsd(model, s.country, s.genreId);
    s.appIds.forEach((id, i) => {
      const k = `${id}:${s.country}`, p = price.get(`${s.country}:${id}`), a = acc.get(k);
      if (!p || a?.rank.has(s.date)) return;
      const usd = paidUsd(model, s.country, s.genreId, i + 1, p);
      if (usd < PAID_MIN) return;
      const b = a ?? { cc: s.country, genre: s.genreId, id, at: new Map(), rank: new Map(), paid: new Map() };
      b.at.set(s.date, floor ? Math.min(usd, floor) : usd);
      b.paid.set(s.date, i + 1);
      acc.set(k, b);
    });
  }

  const window = Array.from({ length: DAYS }, (_, i) => addDays(asOf, i - DAYS + 1));
  const rows = [...acc.values()].flatMap((a) => {
    const rel = info.get(a.id)?.released ?? null;
    const floor = floorUsd(model, a.cc, a.genre);
    // 上架以后、采到了榜单的日子。上架前是 0，没采到是 -1
    const caught = dates.get(chartOf({ country: a.cc, genreId: a.genre })), live = window.filter((d) => a.at.has(d) || (caught?.has(d) && !(rel && d < rel)));
    // 没有内购的付费 App，掉出两张榜以后最多也就是付费榜第 100 名的下载费
    const p = price.get(`${a.cc}:${a.id}`), last = p && pure.has(`${a.cc}:${a.id}`) ? paidUsd(model, a.cc, a.genre, 100, p) : Infinity;
    // 榜尾是凑数的品类没有门槛（floor 是 0）；一个上限都没有就不补
    const caps = [...(floor > 0 ? [floor] : []), last, ...(a.rank.size ? [] : a.at.values())].filter(Number.isFinite), below = caps.length ? Math.min(...caps) : 0;
    const day = dailyUsd(live, a.at, below), usd = new Map(live.map((d, i) => [d, day[i]!]));
    const series = window.map((d) => usd.get(d) ?? (caught?.has(d) ? 0 : -1)), on35 = window.map((d) => a.at.has(d));
    const part = (from: number, to: number) => avg(series.slice(DAYS - to, DAYS - from).filter((x) => x >= 0));
    const on = window.slice(-30).filter((d) => a.at.has(d));
    if (!on.length) return [];
    const ranks = on.flatMap((d) => a.rank.get(d) ?? []);
    const prevOn = window.slice(DAYS - 28, DAYS - 21).some((d) => a.at.has(d)), seen = [...a.at.keys()].sort();
    return [{
      appId: a.id, country: a.cc, genreId: a.genre,
      usd: Math.round(usdOn({ series, seen: on35 })), usd30: Math.round(part(0, 30) ?? 0), usdPrev: prevOn ? Math.round(part(21, 28) ?? 0) : null,
      rank: a.rank.get(asOf) ?? null, paidRank: a.rank.has(asOf) ? null : a.paid.get(asOf) ?? null, bestRank: ranks.length ? Math.min(...ranks) : null, days: on.length, floor: Math.round(floor),
      firstOn: seen[0]!, lastOn: seen.at(-1)!, released: rel, newcomer: false, series: series.map(Math.round), seen: on35, asOf,
    }];
  });

  // 新人：一年内上架；开发者是普通开发者，名下一年以上的老产品合计月收入不到 ESTABLISHED
  const yearAgo = addDays(asOf, -365);
  const old = new Map<number, number>();
  for (const r of rows) { const i = info.get(r.appId); if (i?.dev && r.released && r.released < yearAgo) old.set(i.dev, (old.get(i.dev) ?? 0) + r.usd30); }
  for (const r of rows) { const i = info.get(r.appId); r.newcomer = !!r.released && r.released >= yearAgo && i!.type === "normal" && (old.get(i!.dev ?? -1) ?? 0) < ESTABLISHED; }
  return { model, rows, asOf };
}
