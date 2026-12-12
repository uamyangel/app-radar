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
      (select array_agg(distinct country) from opportunity_events where opportunity_id = o.id) countries,
      -- 同类里近一年新上架的、其中过 100 评分的（模型筛过的同类，没有就用搜索结果）
      (select sum(coalesce((m.relevance->>'new12m')::int, m.new_12m))::int from opportunity_markets m where m.opportunity_id = o.id) "new12m",
      (select sum(coalesce((m.relevance->>'new12m100')::int, m.new_12m_100))::int from opportunity_markets m where m.opportunity_id = o.id) "new12m100"
    -- 你不做的领域、小团队难做的（要网络效应、版权、硬件）都不算来源：搬不过来
    from opportunities o where o.card->>'verdict' in ('follow', 'watch') and o.fit->>'noGo' is null and o.fit->>'team' is null and o.merged_into is null`);
  const byId = new Map(opps.map((o) => [o.id, o]));
  const onlyPaidNew = (o: MechanismOpp) => o.kinds.length > 0 && o.kinds.every((k) => k === "paid_new");
  const baseShare = opps.length ? opps.filter(onlyPaidNew).length / opps.length : 0;
  // 新进入者跑出来的比例：近一年新上架的同类里几个过了 100 评分
  const rate = (os: MechanismOpp[]) => {
    const n = os.reduce((a, o) => a + (o.new12m ?? 0), 0), k = os.reduce((a, o) => a + (o.new12m100 ?? 0), 0);
    return { n, k };
  };
  const base = rate(opps);
  // 来源只算你做的领域、小团队做得了的；剩下不到两个机会的不列（只在一个场景出现的不算机制）
  const out: Mechanism[] = rows.map((m) => {
    const os = m.oppIds.map((id) => byId.get(id)).filter((x): x is MechanismOpp => !!x)
      .sort((a, b) => (a.verdict === "follow" ? 0 : 1) - (b.verdict === "follow" ? 0 : 1));
    const r = rate(os);
    return {
      id: m.id, rank: m.rank, name: m.name, summary: m.summary, borrow: m.borrow, bias: m.bias, opps: os,
      paidNewShare: os.length ? os.filter(onlyPaidNew).length / os.length : 0, baseShare,
      newcomers: r.n, newcomersRan: r.k, baseNewcomers: base.n, baseNewcomersRan: base.k,
    };
  }).filter((m) => m.opps.length >= 2).map((m, i) => ({ ...m, rank: i + 1 }));
  return { builtOn: rows[0]?.builtOn ?? null, rows: out };
});
