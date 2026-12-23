/**
 * 收入折算（docs/market-method.md 第 3 节）：把每天的畅销榜名次换成月收入，写进 app_money。不调 AI，每次整表重算。
 */
import { appMoney } from "@app-radar/shared";
import type { Cc } from "@app-radar/shared/markets";
import { fitMoney, monthlyUsd, offChart, steady, type Snapshot } from "@app-radar/shared/money";
import { sql } from "@app-radar/shared/orm";
import { log, recordStep, type RunCtx } from "./runner.ts";

const DAYS = 35;
const GAMES = 6014;
/** 开发者名下上架超过一年的产品每月合计赚到这个数，它的新产品就不算新人（有现成的流量和投放能力） */
const ESTABLISHED = 50_000;

const addDays = (d: string, n: number) => new Date(Date.parse(d) + n * 86_400_000).toISOString().slice(0, 10);
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export async function runMoney(ctx: RunCtx) {
  const started = new Date();
  const snaps = await ctx.db.execute<Snapshot>(sql`
    select country, genre_id::int "genreId", snapshot_date::text date, app_ids::float8[] "appIds"
    from chart_snapshots where chart_type = 'grossing' order by snapshot_date`);
  const model = fitMoney(snaps);
  const asOf = snaps[snaps.length - 1]!.date;
  const meta = await ctx.db.execute<{ id: number; released: string | null; dev: number | null; type: string }>(sql`
    select a.app_id::float8 id, min(a.release_date)::date::text released, min(a.developer_id)::float8 dev, coalesce(min(d.type), 'normal') type
    from apps a left join developers d on d.developer_id = a.developer_id
    where a.app_id in (select unnest(app_ids) from chart_snapshots where chart_type = 'grossing')
    group by 1`);
  const info = new Map(meta.map((m) => [m.id, m]));

  // 每国每天总榜的名次
  const overall = new Map<string, Map<number, number>>();
  const dates: Record<string, Set<string>> = {};
  for (const s of snaps) {
    if (s.genreId === 0) overall.set(`${s.country}:${s.date}`, new Map(s.appIds.map((id, i) => [id, i + 1])));
    else (dates[s.country] ??= new Set()).add(s.date);
  }
  type Acc = { cc: Cc; genre: number; id: number; at: Map<string, { usd: number; rank: number }> };
  const acc = new Map<string, Acc>();
  for (const s of snaps) {
    if (s.genreId === 0 || s.genreId === GAMES) continue;
    const o = overall.get(`${s.country}:${s.date}`);
    s.appIds.forEach((id, i) => {
      const k = `${id}:${s.country}`;
      const a = acc.get(k) ?? { cc: s.country, genre: s.genreId, id, at: new Map() };
      a.genre = s.genreId; // 换过品类的以最新的为准
      a.at.set(s.date, { usd: monthlyUsd(model, s.country, s.genreId, i + 1, o?.get(id) ?? null), rank: i + 1 });
      acc.set(k, a);
    });
  }

  const window = Array.from({ length: DAYS }, (_, i) => addDays(asOf, i - DAYS + 1));
  const rows = [...acc.values()].flatMap((a) => {
    const rel = info.get(a.id)?.released ?? null;
    const c = model.curves[`${a.cc}:${a.genre}`];
    // 上架以后、采到了榜单的日子里，不在榜的按经验倍数补；上架前是 0，没采到是 -1
    const live = [...(dates[a.cc] ?? [])].filter((d) => a.at.has(d) || !(rel && d < rel)).sort();
    const floor = c ? monthlyUsd(model, a.cc, a.genre, 100, null) : 0, mult = offChart(live.map((d) => a.at.has(d)));
    const day = steady(live.map((d, i) => a.at.get(d)?.usd ?? floor * mult[i]!)), usd = new Map(live.map((d, i) => [d, day[i]!]));
    const series = window.map((d) => (!dates[a.cc]?.has(d) ? -1 : usd.get(d) ?? 0));
    const part = (from: number, to: number) => avg(series.slice(DAYS - to, DAYS - from).filter((x) => x >= 0));
    const on = window.slice(-30).filter((d) => a.at.has(d));
    if (!on.length) return [];
    const prevOn = window.slice(DAYS - 28, DAYS - 21).some((d) => a.at.has(d));
    return [{
      appId: a.id, country: a.cc, genreId: a.genre,
      usd: Math.round(part(0, 7) ?? 0), usd30: Math.round(part(0, 30) ?? 0), usdPrev: prevOn ? Math.round(part(21, 28) ?? 0) : null,
      rank: a.at.get(asOf)?.rank ?? null, bestRank: Math.min(...on.map((d) => a.at.get(d)!.rank)), days: on.length,
      firstOn: [...a.at.keys()].sort()[0]!, released: rel, newcomer: false, series: series.map(Math.round), asOf,
    }];
  });

  // 新人：一年内上架；开发者是普通开发者，名下一年以上的老产品合计月收入不到 ESTABLISHED
  const yearAgo = addDays(asOf, -365);
  const old = new Map<number, number>();
  for (const r of rows) { const i = info.get(r.appId); if (i?.dev && r.released && r.released < yearAgo) old.set(i.dev, (old.get(i.dev) ?? 0) + r.usd30); }
  for (const r of rows) { const i = info.get(r.appId); r.newcomer = !!r.released && r.released >= yearAgo && i!.type === "normal" && (old.get(i!.dev ?? -1) ?? 0) < ESTABLISHED; }

  await ctx.db.transaction(async (tx) => {
    await tx.delete(appMoney);
    for (let i = 0; i < rows.length; i += 1000) await tx.insert(appMoney).values(rows.slice(i, i + 1000));
    await tx.execute(sql`insert into insight_cache (key, value, computed_at) values ('money-model', ${JSON.stringify(model)}::jsonb, now())
      on conflict (key) do update set value = excluded.value, computed_at = excluded.computed_at`);
  });
  const sum = (cc: string) => Math.round(rows.filter((r) => r.country === cc).reduce((n, r) => n + r.usd30, 0) / 1e6);
  log("money", `${asOf}：${rows.length} 行，新人 ${new Set(rows.filter((r) => r.newcomer).map((r) => r.appId)).size} 个；榜上月收入合计（百万美元）us ${sum("us")} jp ${sum("jp")} cn ${sum("cn")}`);
  await recordStep(ctx, "money", started, { rows: rows.length, asOf }, "ok");
}
