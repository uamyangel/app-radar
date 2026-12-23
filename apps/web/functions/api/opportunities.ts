import { sql } from "@app-radar/shared/orm";
import { stripBoilerplate } from "@app-radar/shared/digest";
import { z } from "zod";
import { api } from "../_lib/api.ts";
import type { OppCard, OppQuote, OppRow, OppsResp } from "../_lib/types.ts";

// liked：你标了有用的；ids：指定看哪几张
const Q = z.object({ view: z.literal("liked").default("liked"), ids: z.string().regex(/^\d+(,\d+){0,99}$/).optional().transform((s) => s?.split(",").map(Number)) });
const arr = (xs: (number | string)[]) => `{${xs.join(",")}}`;

/** 卡片正文里的「今天」指写卡那天，换成日期 */
function dated(c: OppCard, day: string): OppCard {
  const f = (s: string) => s.replace(/今天/g, `${Number(day.slice(5, 7))}月${Number(day.slice(8, 10))}日`);
  return { ...c, title: f(c.title), verdict_reason: stripBoilerplate(f(c.verdict_reason)), money: f(c.money), why_now: c.why_now.map(f), complaints: f(c.complaints), incumbent_note: f(c.incumbent_note), risks: f(c.risks), next: f(c.next) };
}

/** 2026-12-23 之前写的机会卡片：不再新写，只留正文和它说到的 App；现在的数去赛道页看 */
export const onRequestGet = api(Q, async (q, db): Promise<OppsResp> => {
  const opps = await db.execute<{ id: number; name: string; card: OppCard; day: string; feedback: OppRow["feedback"] }>(sql`
    select o.id::float8 id, o.name, o.card, o.card_at::date::text "day",
           case when f.opportunity_id is null then null else json_build_object('verdict', f.verdict, 'note', f.note,
             'updatedAt', to_char(f.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')) end feedback
    from opportunities o left join opportunity_feedback f on f.opportunity_id = o.id
    where o.card is not null and ${q.ids ? sql`o.id = any(${arr(q.ids)}::bigint[])` : sql`f.verdict = 'up'`}
    order by o.card_at desc`);
  if (!opps.length) return { rows: [] };
  const apps = await db.execute<{ id: number; country: string; name: string; icon: string | null; shots: string[] | null }>(sql`
    select distinct on (app_id) app_id::float8 id, country, name, icon_url icon, screenshot_urls shots from apps
    where app_id = any(${arr([...new Set(opps.flatMap((o) => o.card.showcase ?? []))])}::bigint[]) order by app_id, (country = 'us') desc, (country = 'jp') desc`);
  const quotes = await db.execute<OppQuote>(sql`
    select distinct on (r.review_id) r.review_id id, r.app_id::float8 "appId", a.name app, r.rating::int stars, r.reviewed_at::date::text date,
           left(coalesce(r.title || '：', '') || r.content, 400) text, left(coalesce(r.title_zh || '：', '') || r.content_zh, 400) "textZh"
    from reviews r left join apps a on a.app_id = r.app_id and a.country = r.country
    where r.review_id = any(${arr([...new Set(opps.flatMap((o) => o.card.quote_ids ?? []))])}::text[])`);
  // 成员 App 最集中的那个赛道
  const markets = await db.execute<{ opp: number; id: number; name: string }>(sql`
    select distinct on (e.opportunity_id) e.opportunity_id::float8 opp, m.id::float8 id, m.name
    from (select distinct opportunity_id, app_id from opportunity_events where opportunity_id = any(${arr(opps.map((o) => o.id))}::bigint[])) e
    join app_markets x on x.app_id = e.app_id join markets m on m.id = x.market_id and m.kind not in ('company', 'other')
    group by e.opportunity_id, m.id, m.name order by e.opportunity_id, count(*) desc, m.id`);
  return {
    rows: opps.map((o) => ({
      id: o.id, name: o.name, day: o.day, card: dated(o.card, o.day), feedback: o.feedback,
      apps: (o.card.showcase ?? []).flatMap((id) => { const a = apps.find((x) => x.id === id); return a ? [{ ...a, shots: a.shots ?? [] }] : []; }),
      quotes: (o.card.quote_ids ?? []).flatMap((id) => quotes.find((x) => x.id === id) ?? []),
      market: (() => { const m = markets.find((x) => x.opp === o.id); return m ? { id: m.id, name: m.name } : null; })(),
    })),
  };
}, { cache: false });
