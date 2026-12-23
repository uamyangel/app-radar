/**
 * 赛道归类（docs/market-method.md 第 2 节）：给在畅销榜或付费榜、免费榜前列出现过的 App 标上赛道。
 * 赛道目录是一份跨品类的清单（markets 表），整份交给模型挑；实在没有对应的才新建。
 * 只处理还没标过的 App，每批写完立刻入库，可以随时中断。
 */
import { readFileSync } from "node:fs";
import { appMarkets, GENRES, markets } from "@app-radar/shared";
import { sql } from "@app-radar/shared/orm";
import { z } from "zod";
import { ask, log, recordStep, type RunCtx } from "./runner.ts";

const BATCH = 40;

const Out = z.object({
  apps: z.array(z.object({
    id: z.coerce.number(),
    m: z.coerce.number().int().nullable().catch(null),
    m2: z.coerce.number().int().positive().nullable().catch(null).optional(),
  })),
  new: z.array(z.object({
    key: z.coerce.number().int().negative(),
    name: z.string().min(2).transform((t) => t.trim().slice(0, 20)),
    description: z.string().catch("").transform((t) => t.trim().slice(0, 100)),
  })).catch([]),
});

const SYSTEM = `你在给 App Store 的 App 归「赛道」。赛道 = 用户会在它们之间二选一的一组 App：在商店搜同一个词，比较几个，装一个。

给你赛道目录（编号 名称：界定）和一批 App（编号 | 品类 | 名称 — 副标题 | 开发者 | 简介开头）。
每个 App：
- m：主赛道编号。按用户装它最主要是为了做什么来选，不按它顺带有的功能选，也不按品类选。名称和副标题里堆的关键词可能是蹭搜索的，以简介写的主功能为准。
- m2：它同时也认真在做的另一个赛道（一半左右的用户会为这个来装），没有就 null。大多数 App 是 null。
- 企业给自己的客户、会员、员工用的 App，归到「……附属」那几个赛道。
- 「其他：……」是兜底，只有目录里确实没有合适的才用。
- 目录里没有、而且它代表一种独立的、别的 App 也会做的产品，才在 new 里新建（key 用 -1、-2…，m 填这个负数）。名称 4–12 字，写清产品是什么。一批里新建不应超过 2 个。

每个 App 都要出现，id 原样返回。只输出 JSON：
{"apps":[{"id":123,"m":5,"m2":null},{"id":456,"m":-1,"m2":12}],"new":[{"key":-1,"name":"蜂箱管理","description":"养蜂人记录蜂箱检查和产蜜"}]}`;

/**
 * 要归类的 App：白名单品类里，不是平台、品牌、内容方的，满足任一条：
 *   近 35 天在品类畅销榜前 100 至少 3 天；付费榜前 10 至少 3 天；上架一年内、付费榜或免费榜前 30 至少 3 天；
 *   在追踪名单、收藏或机会事件里
 */
export const marketUniverse = (cfg: RunCtx["cfg"]) => sql`
  select t.app_id from (
    select u.app_id, c.country,
           count(*) filter (where c.chart_type = 'grossing') gd,
           count(*) filter (where c.chart_type = 'paid' and u.rk <= 10) pd,
           count(*) filter (where c.chart_type in ('paid', 'free') and u.rk <= 30) nd
    from chart_snapshots c, unnest(c.app_ids) with ordinality u(app_id, rk)
    where c.genre_id > 0 and c.snapshot_date > (select max(snapshot_date) from chart_snapshots) - 35
    group by 1, 2) t
  join apps a on a.app_id = t.app_id and a.country = t.country
  left join developers d on d.developer_id = a.developer_id
  where a.primary_genre_id = any(${`{${cfg.insights.include_genres.join(",")}}`}::int[])
    and coalesce(d.type, 'normal') in ('normal', 'major')
    and (t.gd >= 3 or t.pd >= 3 or (t.nd >= 3 and a.release_date > now() - interval '365 days'))
  union select app_id from opportunity_events
  union select app_id from favorites
  union select unnest(${`{${cfg.watch.map((w) => w.id).join(",")}}`}::bigint[])`;

type Row = { id: number; genre: number | null; name: string; developer: string | null; subtitle: string | null; about: string | null };

export const unlabeled = (cfg: RunCtx["cfg"]) => sql`
  select u.app_id from (${marketUniverse(cfg)}) u
  where not exists (select 1 from app_markets m where m.app_id = u.app_id) and exists (select 1 from apps a where a.app_id = u.app_id)`;

/** markets 表为空时用 config/markets.txt 起头 */
async function seed(ctx: RunCtx) {
  const [n] = await ctx.db.execute<{ n: number }>(sql`select count(*)::int n from markets`);
  if (n!.n > 0) return;
  const now = new Date();
  const rows = readFileSync("config/markets.txt", "utf8").split("\n").filter((l) => l.trim() && !l.startsWith("#")).map((l) => {
    const [name, kind, description] = l.split("|").map((x) => x.trim());
    return { name: name!, kind: kind!, description: description || null, provider: "claude", model: "opus", createdAt: now };
  });
  await ctx.db.insert(markets).values(rows).onConflictDoNothing();
  log("label", `赛道目录已导入：${rows.length} 个`);
}

export async function runLabel(ctx: RunCtx) {
  const started = new Date();
  await seed(ctx);
  const s = { batches: 0, labeled: 0, new_markets: 0, left: 0 };
  const rows = await ctx.db.execute<Row>(sql`
    select distinct on (t.app_id) t.app_id::float8 id, a.primary_genre_id genre, a.name, a.developer, a.subtitle,
      left(regexp_replace(btrim(a.description), '[[:space:]]+', ' ', 'g'), 260) about
    from (${unlabeled(ctx.cfg)}) t join apps a on a.app_id = t.app_id
    order by t.app_id, (a.country = 'cn') desc, (a.country = 'us') desc`);
  // 同品类放在一批里，模型对照着判断更稳
  const todo = [...rows].sort((a, b) => (a.genre ?? 0) - (b.genre ?? 0));
  log("label", `待归类的 App：${todo.length}`);
  const batches: Row[][] = [];
  for (let i = 0; i < todo.length; i += BATCH) batches.push(todo.slice(i, i + BATCH));

  let next = 0;
  const worker = async () => {
    while (!ctx.stopped && next < batches.length) {
      const batch = batches[next++]!;
      const catalog = await ctx.db.execute<{ id: number; name: string; description: string | null }>(sql`
        select id::float8 id, name, description from markets where merged_into is null order by id`);
      const out = await ask(ctx, Out, SYSTEM, [
        `赛道目录（${catalog.length} 个）：`,
        ...catalog.map((c) => `${c.id} ${c.name}${c.description ? `：${c.description}` : ""}`),
        "",
        `App（${batch.length} 个）：`,
        ...batch.map((a) => `${a.id} | ${GENRES[a.genre ?? 0]?.zh ?? ""} | ${a.name}${a.subtitle ? ` — ${a.subtitle}` : ""} | ${a.developer ?? ""} | ${a.about ?? ""}`),
      ].join("\n"));
      s.batches++;
      if (!out) continue;
      const known = new Set(catalog.map((c) => c.id));
      const want = new Set(batch.map((a) => a.id));
      const now = new Date();
      const by = { provider: ctx.provider, model: ctx.model ?? "(默认)" };
      const n = await ctx.db.transaction(async (tx) => {
        const used = new Set(out.apps.map((a) => a.m).filter((x): x is number => x !== null && x < 0));
        const ids = new Map<number, number>();
        for (const m of out.new.filter((x) => used.has(x.key))) {
          // 另一批可能刚建了同名的
          const [row] = await tx.insert(markets).values({ name: m.name, kind: "consumer", description: m.description || null, ...by, createdAt: now })
            .onConflictDoUpdate({ target: markets.name, set: { name: sql`excluded.name` } }).returning({ id: markets.id });
          ids.set(m.key, row!.id);
        }
        const vals = out.apps.filter((a) => want.has(a.id) && a.m !== null).flatMap((a) => {
          const id = a.m! > 0 ? (known.has(a.m!) ? a.m! : null) : ids.get(a.m!) ?? null;
          return id === null ? [] : [{ appId: a.id, marketId: id, secondId: a.m2 && known.has(a.m2) && a.m2 !== id ? a.m2 : null, ...by, labeledAt: now }];
        });
        if (vals.length) await tx.insert(appMarkets).values(vals).onConflictDoNothing();
        return { labeled: vals.length, created: ids.size };
      });
      s.labeled += n.labeled;
      s.new_markets += n.created;
      log("label", `${s.batches}/${batches.length} 批：${n.labeled}/${batch.length} 个标好${n.created ? `，新建 ${n.created} 个赛道` : ""}（调用 ${ctx.calls}）`);
    }
  };
  await Promise.all(Array.from({ length: Math.min(ctx.concurrency, Math.max(1, batches.length)) }, worker));
  const [left] = await ctx.db.execute<{ n: number }>(sql`select count(*)::int n from (${unlabeled(ctx.cfg)}) x`);
  s.left = left?.n ?? 0;
  await recordStep(ctx, "label", started, s, ctx.stopped ? "partial" : "ok");
  return s;
}
