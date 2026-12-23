import { baits, spotOf, type Brief, type Cc, type MarketApp, type MarketData } from "@app-radar/shared/markets";
import { sql } from "@app-radar/shared/orm";
import { z } from "zod";
import { api } from "../../_lib/api.ts";
import { triedOf } from "../../_lib/tried.ts";
import type { MarketRow, MarketsResp, MiniApp } from "../../_lib/types.ts";

const Q = z.object({ rivals: z.string().regex(/^[\d,]*$/).default("") });
const mini = (a: MarketApp): MiniApp => ({ id: a.id, name: a.name, icon: a.icon, usd: a.usd, usdSum: a.usdSum });

/** 全部赛道的数：流水线算好的一行一个，这里只挑列表和图要用的字段。带你的标注，所以不缓存 */
export const onRequestGet = api(Q, async (q, db): Promise<MarketsResp> => {
  const rows = await db.execute<{ id: number; name: string; kind: string; desc: string | null; as_of: string; data: MarketData; headline: string | null; heads: Brief["by"] | null; supply: Parameters<typeof triedOf>[0] | null; mark: "follow" | "drop" | null; note: string | null; rival: boolean }>(sql`
    select m.id::float8 id, m.name, m.kind, m.description "desc", s.as_of::text as_of, s.data, b.brief->>'headline' headline, b.brief->'by' heads,
           (select jsonb_agg(jsonb_build_object('cc', p.country, 'ids', p.data->'newIds', 'capped', p.data->'capped')) from market_supply p where p.market_id = m.id) supply,
           k.mark, k.note,
           (select count(*) from app_markets x where x.market_id = m.id and x.app_id = any(${`{${q.rivals}}`}::bigint[])) >= 3 rival
    from market_stats s join markets m on m.id = s.market_id
    left join market_briefs b on b.market_id = m.id left join market_marks k on k.market_id = m.id
    where m.merged_into is null and m.kind not in ('company', 'other')`);
  const zero = () => ({ newUsd: 0, newEarn: 0, baitUsd: 0 });
  const totals: MarketsResp["totals"] = { all: zero(), us: zero(), jp: zero(), cn: zero() };
  const add = (k: Cc | "all", s: MarketData["total"]) => { totals[k].newUsd += s.newUsd; totals[k].newEarn += s.newEarn; totals[k].baitUsd += s.baitUsd; };
  // 三国合计的前几名，加上每一国自己的前几名：切换国家时图标不缺
  const heads = (apps: MarketApp[]) => {
    const f = apps.filter((a) => a.indie && a.usdSum > 0 && !baits(a.reviews));
    return [...new Set([...f.slice(0, 5), ...(["us", "jp", "cn"] as Cc[]).flatMap((cc) => f.filter((a) => a.usd[cc]).sort((a, b) => b.usd[cc]! - a.usd[cc]!).slice(0, 4))])].map(mini);
  };
  const goneOf = (apps: MarketApp[]): MarketRow["gone"] => apps.filter((a) => a.indie && !a.usdSum && !baits(a.reviews)).flatMap((a) => {
    const s = spotOf(a.by, "all"), cc = (Object.entries(a.by) as [Cc, { last: string }][]).sort((x, y) => y[1].last.localeCompare(x[1].last))[0]?.[0];
    return s && cc && ((s.prev ?? 0) >= 1000 || s.days > 1) ? [{ id: a.id, cc, name: a.name, icon: a.icon, about: a.about, prev: s.prev, days: s.days, last: s.last }] : [];
  }).sort((a, b) => b.last.localeCompare(a.last)).slice(0, 5);
  const out = rows.map((r): MarketRow => {
    const mine = r.rival || r.mark === "follow";
    add("all", r.data.total);
    for (const [cc, s] of Object.entries(r.data.by)) add(cc as Cc, s);
    return {
      id: r.id, name: r.name, kind: r.kind, desc: r.desc, headline: r.headline, heads: r.heads ?? {}, total: r.data.total, by: r.data.by,
      fresh: heads(r.data.apps), tried: triedOf(r.supply ?? []), mark: r.mark ? { mark: r.mark, note: r.note } : null, rival: r.rival,
      daily: mine ? r.data.daily : null, gone: mine ? goneOf(r.data.apps) : [],
    };
  }).sort((a, b) => (b.total.second?.usd ?? 0) - (a.total.second?.usd ?? 0));
  return { asOf: rows[0]?.as_of ?? null, since: rows[0]?.data.daily[0]?.d ?? null, totals, rows: out };
}, { cache: false });
