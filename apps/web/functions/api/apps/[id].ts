import { apps } from "@app-radar/shared";
import { baits, type Brief, type Cc } from "@app-radar/shared/markets";
import { and, eq, sql } from "@app-radar/shared/orm";
import { z } from "zod";
import { api, AppId, Country } from "../../_lib/api.ts";
import type { AppResp } from "../../_lib/types.ts";

const Q = z.object({ id: AppId, country: Country });

export const onRequestGet = api(Q, async (q, db): Promise<AppResp> => {
  // 这个 App 在哪些国家/地区有数据（切换国家时如果当前国家没有，至少能显示名字）
  const all = await db.select({ appId: apps.appId, country: apps.country, name: apps.name, developer: apps.developer, iconUrl: apps.iconUrl })
    .from(apps).where(eq(apps.appId, q.id));
  const availableIn = all.map((x) => x.country).sort();
  const [a] = await db.select().from(apps).where(and(eq(apps.appId, q.id), eq(apps.country, q.country)));
  if (!a) return { brand: null, about: null, availableIn, other: all[0] ?? null, app: null, money: [], market: null, angle: null, bait: null, positions: [], positionsDate: null, reviewCounts: {} };
  const { bundleId: _b, updatedAt: _u, ...app } = a;

  const money = await db.execute<AppResp["money"][number]>(sql`
    select country cc, usd, usd_prev prev, series, seen, days, last_on::text last, as_of::text "asOf", newcomer, paid_rank paid, floor from app_money where app_id = ${q.id} order by usd desc`);
  const [m] = await db.execute<{ id: number; name: string; kind: string; brand: string | null; about: string | null; angle: Brief["newcomers"] | null; said: { n: number; charged: number } | null }>(sql`
    select m.id::float8 id, m.name, m.kind, x.brand, x.about, b.brief->'newcomers' angle,
           (select a->'reviews' from market_stats s, jsonb_array_elements(s.data->'apps') a where s.market_id = m.id and (a->>'id')::bigint = ${q.id}) said
    from app_markets x join markets m on m.id = x.market_id left join market_briefs b on b.market_id = m.id where x.app_id = ${q.id}`);

  // 最新一天它在哪些榜单上、排第几
  const pos = await db.execute<{ genreId: number; chartType: string; rank: number; d: string }>(sql`
    select genre_id "genreId", chart_type "chartType", array_position(app_ids, ${q.id}::bigint) rank, snapshot_date::text d
    from chart_snapshots
    where country = ${q.country}
      and snapshot_date = (select max(snapshot_date) from chart_snapshots where country = ${q.country})
      and ${q.id}::bigint = any(app_ids)
    order by rank`);

  const counts = await db.execute<{ rating: number; n: number }>(sql`
    select rating::int, count(*)::int n from reviews where app_id = ${q.id} and country = ${q.country} group by 1`);

  return {
    brand: m?.brand ?? null, about: m?.about ?? null,
    availableIn,
    other: null,
    app: {
      ...app,
      releaseDate: app.releaseDate?.toISOString() ?? null,
      versionDate: app.versionDate?.toISOString() ?? null,
    },
    money: [...money] as (AppResp["money"][number] & { cc: Cc })[],
    market: m && m.kind !== "company" && m.kind !== "other" ? { id: m.id, name: m.name, kind: m.kind } : null,
    angle: m?.angle?.find((x) => x.id === q.id)?.angle ?? null,
    bait: m?.said && baits(m.said) ? m.said : null,
    positions: pos.map(({ d: _d, ...p }) => p),
    positionsDate: pos[0]?.d ?? null,
    reviewCounts: Object.fromEntries(counts.map((c) => [String(c.rating), c.n])),
  };
});
