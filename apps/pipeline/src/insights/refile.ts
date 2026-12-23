/**
 * 拿商店搜索结果复查归类：归类时看的是简介，搜索结果是另一个独立的信号。用户搜这个赛道的词，前 10 名里有个收入不小、
 * 却归在别处的 App（ThriftAI 排在「thrift」第一，却归在古董旧物估价），赛道的总额和新人占比就都偏了。
 * 每一对（App、赛道）只问一次，问过的记在 insight_cache 的 refile 里。
 */
import { sql } from "@app-radar/shared/orm";
import { z } from "zod";
import { RELABELED } from "./label.ts";
import { ask, log, recordStep, type RunCtx } from "./runner.ts";

const BATCH = 30;
const Out = z.object({ apps: z.array(z.object({ id: z.coerce.number(), to: z.coerce.number().nullable().catch(null) })) });
const SYSTEM = `你在核对 App 归的赛道。赛道 = 用户会在里面的 App 之间二选一的一组：同一个需求，比较几个，装一个。

每个 App 给你：id、名称和副标题、简介开头、现在归的赛道（now），以及它在商店搜索里排进前 10 名的别的赛道（others：编号 名称：界定）。
判断它的主功能，也就是大多数人为什么装它，更该和哪个赛道的 App 放在一起选。现在归得对就写 to: null；明显更该归到 others 里的某一个，to 写那个编号。
搜索前 10 名里本来就会有沾边的大产品，大多数 App 不该动；拿不准写 null。

每个 App 都要出现，id 原样返回。只输出 JSON：{"apps":[{"id":123,"to":null}]}`;

type Row = { id: number; now: string; names: string[]; about: string | null; others: { id: number; text: string }[] };

/** 返回换了赛道的个数 */
export async function runRefile(ctx: RunCtx): Promise<number> {
  const started = new Date();
  const rows = await ctx.db.execute<Row>(sql`
    with t as (select distinct s.market_id mid, (a->>'id')::bigint app_id from market_supply s cross join lateral jsonb_array_elements(s.data->'pages') p cross join lateral jsonb_array_elements(p->'top') a),
    u as (select app_id, sum(usd) usd from app_money group by 1),
    asked as (select jsonb_array_elements_text(value) k from insight_cache where key = 'refile'),
    c as (select t.app_id, k.name || coalesce('：' || k.description, '') "now", u.usd, jsonb_agg(jsonb_build_object('id', m.id, 'text', m.name || coalesce('：' || m.description, ''))) others
          from t join markets m on m.id = t.mid and m.merged_into is null and m.kind = 'consumer' join app_markets x on x.app_id = t.app_id
          join markets k0 on k0.id = x.market_id join markets k on k.id = coalesce(k0.merged_into, k0.id) join u on u.app_id = t.app_id join market_stats s on s.market_id = t.mid
          where k.id <> t.mid and k.kind = 'consumer' and u.usd >= 5000
            -- 比整个赛道还大几倍的，是 ChatGPT、多邻国这种什么词都搜得到的
            and u.usd between 0.1 * (s.data->'total'->>'usd')::float8 and 3 * greatest(1, (s.data->'total'->>'usd')::float8)
            and not exists (select 1 from asked where asked.k = t.app_id || ':' || t.mid)
          group by 1, 2, 3)
    select c.app_id::float8 id, c."now", c.others, (select array_agg(distinct a.name || coalesce(' — ' || a.subtitle, '')) from apps a where a.app_id = c.app_id) names,
           (select left(regexp_replace(btrim(a.description), '[[:space:]]+', ' ', 'g'), 420) from apps a where a.app_id = c.app_id order by (a.country = 'cn') desc, (a.country = 'us') desc limit 1) about
    from c order by c.usd desc`);
  const batches: Row[][] = [];
  for (let i = 0; i < rows.length; i += BATCH) batches.push(rows.slice(i, i + BATCH));
  const s = { asked: 0, moved: 0 };
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(ctx.concurrency, Math.max(1, batches.length)) }, async () => {
    while (!ctx.stopped && next < batches.length) {
      const batch = batches[next++]!, by = new Map(batch.map((b) => [b.id, b]));
      const out = await ask(ctx, Out, SYSTEM, JSON.stringify(batch.map((b) => ({ id: b.id, names: b.names, about: b.about, now: b.now, others: b.others.map((o) => `${o.id} ${o.text}`) }))));
      if (!out) continue;
      await ctx.db.transaction(async (tx) => {
        for (const o of out.apps) {
          const b = by.get(o.id), to = b?.others.find((x) => x.id === o.to);
          if (!b) continue;
          s.asked++;
          if (to) { s.moved++; log("refile", `${b.names[0]}：${b.now.split("：")[0]} → ${to.text.split("：")[0]}`); await tx.execute(sql`update app_markets set market_id = ${to.id}, model = replace(model, ${RELABELED}, '') || ${RELABELED} where app_id = ${b.id}`); }
        }
        const keys = JSON.stringify(out.apps.flatMap((o) => by.get(o.id)?.others.map((x) => `${o.id}:${x.id}`) ?? []));
        await tx.execute(sql`insert into insight_cache (key, value, computed_at) values ('refile', ${keys}::jsonb, now()) on conflict (key) do update set value = insight_cache.value || excluded.value, computed_at = now()`);
      });
    }
  }));
  log("refile", `对着搜索结果复查了 ${s.asked} 个 App，${s.moved} 个换了赛道`);
  await recordStep(ctx, "refile", started, s, ctx.stopped ? "partial" : "ok");
  return s.moved;
}
