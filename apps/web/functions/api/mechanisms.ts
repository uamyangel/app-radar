import { sql } from "@app-radar/shared/orm";
import { z } from "zod";
import { api } from "../_lib/api.ts";
import type { Mechanism, MechanismOpp, MechanismsResp } from "../_lib/types.ts";

/** 机制：跨机会卡片归纳出的、能搬到别的场景的做法（insights 的 mechanisms 步骤）。附上每条的来源机会，和「有多少是筛选方式造成的」的数字 */
export const onRequestGet = api(z.object({}), async (_q, db): Promise<MechanismsResp> => {
  const rows = await db.execute<{ id: number; rank: number; name: string; summary: string; borrow: string; bias: string | null; builtOn: string; oppIds: number[] }>(sql`
    select id::float8 id, rank, name, summary, borrow, bias, built_on::text "builtOn", opportunity_ids::float8[] "oppIds" from mechanisms order by rank`);
  const opps = await db.execute<MechanismOpp>(sql`
    select o.id::float8 id, o.name, o.card->>'verdict' verdict, o.card->>'title' title,
      (select array_agg(distinct kind) from opportunity_events where opportunity_id = o.id) kinds,
      (select array_agg(distinct country) from opportunity_events where opportunity_id = o.id) countries
    from opportunities o where o.card->>'verdict' in ('follow', 'watch')`);
  const byId = new Map(opps.map((o) => [o.id, o]));
  const onlyPaidNew = (o: MechanismOpp) => o.kinds.length > 0 && o.kinds.every((k) => k === "paid_new");
  const baseShare = opps.length ? opps.filter(onlyPaidNew).length / opps.length : 0;
  const out: Mechanism[] = rows.map((m) => {
    const os = m.oppIds.map((id) => byId.get(id)).filter((x): x is MechanismOpp => !!x)
      .sort((a, b) => (a.verdict === "follow" ? 0 : 1) - (b.verdict === "follow" ? 0 : 1));
    return {
      id: m.id, rank: m.rank, name: m.name, summary: m.summary, borrow: m.borrow, bias: m.bias, opps: os,
      paidNewShare: os.length ? os.filter(onlyPaidNew).length / os.length : 0, baseShare,
    };
  });
  return { builtOn: rows[0]?.builtOn ?? null, rows: out };
});
