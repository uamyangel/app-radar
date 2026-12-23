import { baits, EARN, type Brief, type Cc, type Change, type MarketApp, type MarketData, type MarketSide, type Trying } from "@app-radar/shared/markets";
import { sql } from "@app-radar/shared/orm";
import { z } from "zod";
import { api } from "../../_lib/api.ts";
import { triedOf } from "../../_lib/tried.ts";
import type { MarketRow, MarketsResp, MiniApp, Tries } from "../../_lib/types.ts";

const Q = z.object({ rivals: z.string().regex(/^[\d,]*$/).default("") });
type Fresh = Pick<MarketApp, "id" | "name" | "icon" | "usd" | "usdSum" | "reviews">;
type Quiet = Pick<MarketApp, "id" | "name" | "icon" | "about" | "by" | "reviews">;
const mini = (a: Fresh): MiniApp => ({ id: a.id, name: a.name, icon: a.icon, usd: a.usd, usdSum: a.usdSum });
const CCS: Cc[] = ["us", "jp", "cn"];

/** 全部赛道的数：流水线算好的一行一个，这里只从里面挑列表和图要用的字段（在数据库里就挑好，不把整份明细搬过来）。带你的标注，所以不缓存 */
export const onRequestGet = api(Q, async (q, db): Promise<MarketsResp> => {
  const rows = await db.execute<{ id: number; name: string; kind: string; local: boolean; desc: string | null; as_of: string; total: MarketSide; by: MarketData["by"]; fresh: Fresh[] | null; quiet: Quiet[] | null; trying: Pick<Trying, "id" | "cc" | "name" | "icon" | "chart" | "best" | "rank" | "last">[] | null; daily: MarketData["daily"]["all"] | null; days: string[] | null; headline: string | null; heads: Brief["by"] | null; caution: { cc: Cc[]; text: string } | null; outside: Cc[] | null; supply: Parameters<typeof triedOf>[0] | null; mark: "follow" | "drop" | null; note: string | null; rival: boolean }>(sql`
    select m.id::float8 id, m.name, m.kind, coalesce(m.local, false) local, m.description "desc", s.as_of::text as_of, s.data->'total' total, s.data->'by' "by",
           (select jsonb_agg(jsonb_build_object('id', a->'id', 'name', a->'name', 'icon', a->'icon', 'usd', a->'usd', 'usdSum', a->'usdSum', 'reviews', a->'reviews'))
            from jsonb_array_elements(s.data->'apps') a where a->'indie' = 'true'::jsonb and (a->>'usdSum')::float8 > 0) fresh,
           (select jsonb_agg(jsonb_build_object('id', a->'id', 'name', a->'name', 'icon', a->'icon', 'about', a->'about', 'by', a->'by', 'reviews', a->'reviews'))
            from jsonb_array_elements(s.data->'apps') a where a->'indie' = 'true'::jsonb) quiet,
           (select jsonb_agg(t - 'about' - 'developer' - 'released' - 'ratings') from jsonb_array_elements(s.data->'trying') t) trying,
           case when z.mine then s.data->'daily'->'all' end daily, case when z.mine then s.data->'days' end days,
           b.brief->>'headline' headline, b.brief->'by' heads, case when jsonb_typeof(b.brief->'caution') = 'object' then b.brief->'caution' end caution, case when b.brief->'outside'->>'most' = 'true' then b.brief->'outside'->'cc' end outside,
           (select jsonb_agg(jsonb_build_object('cc', p.country, 'ids', p.data->'newIds', 'capped', p.data->'capped')) from market_supply p where p.market_id = m.id) supply,
           k.mark, k.note, z.rival
    from market_stats s join markets m on m.id = s.market_id
    left join market_briefs b on b.market_id = m.id left join market_marks k on k.market_id = m.id
    cross join lateral (select r.rival, r.rival or coalesce(k.mark, '') = 'follow' mine from (select count(*) >= 3 rival from app_markets x where x.market_id = m.id and x.app_id = any(${`{${q.rivals}}`}::bigint[])) r) z
    where m.merged_into is null and m.kind not in ('company', 'other')`);
  const [d] = await db.execute<{ since: string | null }>(sql`select min(snapshot_date)::text since from chart_snapshots`);
  const totals: MarketsResp["totals"] = { all: 0, us: 0, jp: 0, cn: 0 };
  // 三国合计的前几名，加上每一国自己的前几名：切换国家时图标不缺
  const heads = (f: Fresh[]) => [...new Set([...f.slice(0, 5), ...CCS.flatMap((cc) => f.filter((a) => a.usd[cc]).sort((a, b) => b.usd[cc]! - a.usd[cc]!).slice(0, 4))])].map(mini);
  const goneOf = (apps: Quiet[]): MarketRow["gone"] => apps.flatMap((a) => {
    const xs = Object.entries(a.by) as [Cc, NonNullable<Quiet["by"][Cc]>][];
    if (xs.some(([, s]) => s.usd > 0)) return [];
    const [cc, s] = xs.sort((x, y) => y[1].last.localeCompare(x[1].last))[0]!, prev = xs.some(([, x]) => x.prev !== null) ? xs.reduce((n, [, x]) => n + (x.prev ?? 0), 0) : null;
    return (prev ?? 0) >= 1000 || s.days > 1 ? [{ id: a.id, cc, name: a.name, icon: a.icon, about: a.about, prev, days: s.days, last: s.last }] : [];
  }).sort((a, b) => b.last.localeCompare(a.last)).slice(0, 5);
  /** 还没有新人做成的国家：谁试过。先列看见过收入的，再列只在下载榜上的 */
  const triesOf = (cc: Cc, quiet: Quiet[], trying: NonNullable<(typeof rows)[number]["trying"]>): Tries => {
    // 收入可以忽略的，写它在下载榜上的名次更说明问题
    const on = (id: number) => { const t = trying.find((t) => t.cc === cc && t.id === id); return t ? { chart: t.chart, best: t.best } : {}; };
    const paid = quiet.flatMap((a) => { const s = a.by[cc]; return s ? [{ id: a.id, name: a.name, icon: a.icon, usd: s.usd, last: s.last, ...(s.peak ? { peak: s.peak } : {}), ...(s.usd < 500 ? on(a.id) : {}) }] : []; }).sort((a, b) => b.usd - a.usd || (b.peak ?? 0) - (a.peak ?? 0));
    const down = trying.filter((t) => t.cc === cc && !paid.some((p) => p.id === t.id)).map((t) => ({ id: t.id, name: t.name, icon: t.icon, usd: 0, last: t.last, chart: t.chart, best: t.best }));
    return { n: paid.length + down.length, top: [...paid, ...down].slice(0, 3) };
  };
  const out = rows.map((r): MarketRow => {
    const mine = r.rival || r.mark === "follow", fresh = (r.fresh ?? []).filter((a) => !baits(a.reviews)), quiet = (r.quiet ?? []).filter((a) => !baits(a.reviews));
    if (r.kind === "consumer") { totals.all += r.total.steady; for (const cc of CCS) totals[cc] += r.by[cc]?.steady ?? 0; }
    // 只有别的国家有第二家做成、这里还没有的才要列谁试过
    const open = CCS.filter((cc) => !r.by[cc]?.newEarn && Object.values(r.by).some((s) => s.second && s.second.cc !== cc && s.second.usd >= EARN));
    return {
      id: r.id, name: r.name, kind: r.kind, desc: r.desc, headline: r.headline, heads: r.heads ?? {}, caution: r.caution, outside: r.outside ?? [], total: r.total, by: r.by,
      fresh: heads(fresh), tried: triedOf(r.supply ?? []), tries: Object.fromEntries(open.map((cc) => [cc, triesOf(cc, quiet, r.trying ?? [])])),
      local: r.local, mark: r.mark ? { mark: r.mark, note: r.note } : null, rival: r.rival,
      daily: r.daily && r.days ? { days: r.days, ...r.daily } : null, gone: mine ? goneOf(quiet) : [],
    };
  });
  const [t] = await db.execute<{ items: Change[] | null }>(sql`select value->'items' items from insight_cache where key = 'market-changes'`);
  const shown = new Set(out.filter((r) => r.kind === "consumer" && r.mark?.mark !== "drop").map((r) => r.id));
  return { asOf: rows[0]?.as_of ?? null, since: d?.since ?? null, totals, changes: (t?.items ?? []).filter((c) => shown.has(c.market)), rows: out };
}, { cache: false });
