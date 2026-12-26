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
/** 记在 model 后面：重归过一次的不再复查 */
export const RELABELED = "(重归)";

const Out = z.object({
  apps: z.array(z.object({
    id: z.coerce.number(),
    m: z.coerce.number().int().nullable().catch(null),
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
- 借着做菜、健身、学外语、练面试的名义，实际卖的是和陌生人视频通话的（日本常见，商店名里写着「ビデオ通話」「見せ合い」），归到陌生人聊天，不归到它借名的那个赛道。
- 企业给自己的客户、会员、员工用的 App，归到「……附属」那几个赛道。
- 「其他：……」是兜底，只有目录里确实没有合适的才用。
- 目录里没有、而且它代表一种独立的、别的 App 也会做的产品，才在 new 里新建（key 用 -1、-2…，m 填这个负数）。名称 4–12 字，写清产品是什么。一批里新建不应超过 2 个。

每个 App 都要出现，id 原样返回。只输出 JSON：
{"apps":[{"id":123,"m":5},{"id":456,"m":-1}],"new":[{"key":-1,"name":"蜂箱管理","description":"养蜂人记录蜂箱检查和产蜜"}]}`;

/** 20 个品类都归：少了社交、购物、新闻、娱乐这四类，赛道的总收入和占比就是错的：Life360 在社交里，AI 角色聊天大半在娱乐里 */
const genres = (cfg: RunCtx["cfg"]) => `{${cfg.genres.filter((g) => g > 0).join(",")}}`;
/**
 * 要归类的 App：不是品牌方的，满足任一条（平台和内容方只看第一条：它们不算新人，但赛道的钱里少了 ChatGPT、Spotify 就不成立）：
 *   近 35 天在品类畅销榜前 100 至少 3 天；付费榜前 10 至少 3 天；上架一年内、付费榜或免费榜前 30 至少 3 天；
 *   在追踪名单或收藏里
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
  where a.primary_genre_id = any(${genres(cfg)}::int[])
    and (coalesce(d.type, 'normal') in ('normal', 'major') and (t.gd >= 3 or t.pd >= 3 or (t.nd >= 3 and a.release_date > now() - interval '365 days'))
      or d.type in ('platform', 'content') and t.gd >= 3)
  -- 只在付费榜上、名次不到前 10，但单价高，一样能赚到钱的
  union select m.app_id from app_money m join apps b on b.app_id = m.app_id and b.country = m.country
    where m.usd >= 1000 and b.primary_genre_id = any(${genres(cfg)}::int[])
  union select unnest(${`{${cfg.watch.map((w) => w.id).join(",")}}`}::bigint[])
  union select app_id from favorites`;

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

type Stat = { batches: number; labeled: number; new_markets: number; moved: number; left: number };
const FIELDS = sql`t.app_id::float8 id, a.primary_genre_id genre, a.name, a.developer, a.subtitle, left(regexp_replace(btrim(a.description), '[[:space:]]+', ' ', 'g'), 260) about`;

export async function runLabel(ctx: RunCtx) {
  const started = new Date();
  await seed(ctx);
  const s: Stat = { batches: 0, labeled: 0, new_markets: 0, moved: 0, left: 0 };
  const rows = await ctx.db.execute<Row>(sql`
    select distinct on (t.app_id) ${FIELDS} from (${unlabeled(ctx.cfg)}) t join apps a on a.app_id = t.app_id
    order by t.app_id, (a.country = 'cn') desc, (a.country = 'us') desc`);
  await assign(ctx, rows, s);
  const [left] = await ctx.db.execute<{ n: number }>(sql`select count(*)::int n from (${unlabeled(ctx.cfg)}) x`);
  s.left = left?.n ?? 0;
  await recordStep(ctx, "label", started, s);
}

/** 复查发现放错赛道的（App → 现在的赛道名）：告诉模型它不属于那里，重新挑一次。返回换了赛道的个数 */
export async function relabel(ctx: RunCtx, wrong: Map<number, string>): Promise<number> {
  const s: Stat = { batches: 0, labeled: 0, new_markets: 0, moved: 0, left: 0 };
  const rows = await ctx.db.execute<Row>(sql`
    select distinct on (t.app_id) ${FIELDS} from (select unnest(${`{${[...wrong.keys()].join(",")}}`}::bigint[]) app_id) t join apps a on a.app_id = t.app_id
    order by t.app_id, (a.country = 'cn') desc, (a.country = 'us') desc`);
  await assign(ctx, rows, s, wrong);
  return s.moved;
}

const Dup = z.object({
  merge: z.array(z.object({ from: z.coerce.number(), into: z.coerce.number() })),
  kinds: z.array(z.object({ id: z.coerce.number(), kind: z.enum(["developer", "religion", "content"]) })).catch([]),
});
const DUP_SYSTEM = `你在维护一份 App 赛道目录。赛道 = 用户会在里面的 App 之间二选一的一组。几批同时归类时会各自新建意思一样的赛道，你来找出来。

给你整份目录和要查的几个，每个后面列了里面赚得最多的几个 App。界定是当初建的时候写的，会为了和别的赛道区分开而写得比实际窄，以里面的 App 实际做的事为准。对每个要查的，看目录里有没有另一个和它是同一件事（名字不同、范围基本一样，或者它整个装得进那一个，用户会放在一起选）。有就合并进去，并进先有的、范围更完整的那个。只是相近、用户不会二选一的不合并（汉语词典和日语词典、看直播和看长视频）。拿不准就不合并。

再挑出要查的里面，专门给程序员、运维用的（kind=developer：写代码、调接口、管服务器、监控自己的 App），宗教用的（kind=religion：祷告、读经、敬拜），和靠版权内容或者人与人的网络才转得起来的（kind=content：短剧影视、直播、在线音乐、连载小说漫画、新闻、交友、陌生人聊天、社区、网游、综合商城；AI 生成内容的、给这些平台打下手的工具不算）。其余不用列。

只输出 JSON：{"merge":[{"from":要查的 id,"into":并进去的 id}],"kinds":[{"id":要查的 id,"kind":"developer"}]}，没有就给空数组。`;

/** 新建的赛道：和已有的重复就合并，顺便标出不排名的三类（开发者、宗教、内容和社交平台）。只动新建的那几个 */
export async function dedupe(ctx: RunCtx, fresh: number[]): Promise<number> {
  if (!fresh.length || ctx.stopped) return 0;
  const catalog = await ctx.db.execute<{ id: number; name: string; description: string | null; n: number; apps: string | null }>(sql`
    select k.id::float8 id, k.name, k.description, coalesce(t.n, 0)::int n, t.apps from markets k
    left join (select market_id, count(*) n, string_agg(coalesce(brand, (select left(a.name, 40) from apps a where a.app_id = y.app_id limit 1), '') || coalesce('（' || about || '）', ''), '、' order by usd desc nulls last) filter (where r <= 3) apps
               from (select x.*, m.usd, row_number() over (partition by x.market_id order by m.usd desc nulls last) r from app_markets x left join (select app_id, sum(usd) usd from app_money group by 1) m using (app_id)) y group by 1) t on t.market_id = k.id
    where k.merged_into is null order by k.id`);
  const line = (c: (typeof catalog)[number]) => `${c.id} ${c.name}${c.description ? `：${c.description}` : ""}（${c.n} 个 App${c.apps ? `：${c.apps}` : ""}）`, isNew = new Set(fresh);
  const out = await ask(ctx, Dup, DUP_SYSTEM, ["目录：", ...catalog.map(line), "", "要查的：", ...catalog.filter((c) => isNew.has(c.id)).map(line)].join("\n"));
  const into = new Map<number, number>(), known = new Set(catalog.map((c) => c.id));
  for (const m of out?.merge ?? []) {
    let to = m.into;
    while (into.has(to)) to = into.get(to)!; // 要并进去的那个自己也并走了，就跟着走
    if (isNew.has(m.from) && known.has(to) && to !== m.from) into.set(m.from, to);
  }
  for (const [from, to] of into) {
    await ctx.db.execute(sql`update markets set merged_into = ${to} where id = ${from} or merged_into = ${from}`);
    // App 一起改过去：只靠 merged_into 找，漏掉一处，同一个 App 在两页就归在不同的赛道
    await ctx.db.execute(sql`update app_markets set market_id = ${to} where market_id = ${from}`);
  }
  for (const k of out?.kinds ?? []) if (isNew.has(k.id)) await ctx.db.execute(sql`update markets set kind = ${k.kind} where id = ${k.id}`);
  const name = (id: number) => catalog.find((c) => c.id === id)?.name;
  if (into.size) log("label", `合并重复的赛道：${[...into].map(([a, b]) => `${name(a)}→${name(b)}`).join("，")}`);
  return into.size;
}

const Traits = z.object({ markets: z.array(z.object({ id: z.coerce.number(), aliases: z.string().transform((t) => t.trim().slice(0, 200)), local: z.boolean().catch(false) })) });
const TRAITS_SYSTEM = `给你一批 App 赛道（编号 名称：界定）。每个写两样：
- aliases：在美国、日本的 App Store 里找这类 App 会搜的词，英文 3–5 个、日文 2–4 个，再加中文里另外的常见叫法 1–3 个（名称里已经有的不重复），空格隔开，英文小写。例：卡路里与饮食记录 → calorie counter macro tracker food diary カロリー計算 食事記録 减肥 热量。
- local：这类产品的内容或数据是不是只对一个国家有用，在一个国家做成了搬不到另一个国家。考试题库、报税、彩票、赛马、政务办事、本国公交票务是 true；语言学习、健身、修图、记账、星座、AI 工具这类换个语言就能卖的是 false。拿不准填 false。
只输出 JSON：{"markets":[{"id":1,"aliases":"…","local":false}]}`;

/** 每个赛道的别名和能不能跨国：新建的赛道第一次归完类就补上 */
export async function describeMarkets(ctx: RunCtx): Promise<number> {
  const rows = await ctx.db.execute<{ id: number; name: string; description: string | null }>(sql`
    select id::float8 id, name, description from markets where merged_into is null and kind <> 'other' and aliases is null order by id`);
  let done = 0, next = 0;
  const batches = Array.from({ length: Math.ceil(rows.length / 60) }, (_, i) => rows.slice(i * 60, i * 60 + 60));
  const worker = async () => {
    while (!ctx.stopped && next < batches.length) {
      const batch = batches[next++]!, want = new Set(batch.map((r) => r.id));
      const out = await ask(ctx, Traits, TRAITS_SYSTEM, batch.map((r) => `${r.id} ${r.name}${r.description ? `：${r.description}` : ""}`).join("\n"));
      for (const m of out?.markets ?? []) if (want.has(m.id)) { await ctx.db.execute(sql`update markets set aliases = ${m.aliases}, local = ${m.local} where id = ${m.id}`); done++; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(ctx.concurrency, Math.max(1, batches.length)) }, worker));
  if (done) log("label", `补了 ${done} 个赛道的别名`);
  return done;
}

async function assign(ctx: RunCtx, rows: Row[], s: Stat, wrong?: Map<number, string>) {
  // 同品类放在一批里，模型对照着判断更稳
  const todo = [...rows].sort((a, b) => (a.genre ?? 0) - (b.genre ?? 0));
  log("label", `待归类的 App：${todo.length}`);
  const batches: Row[][] = [];
  for (let i = 0; i < todo.length; i += BATCH) batches.push(todo.slice(i, i + BATCH));

  let next = 0;
  const made = new Set<number>();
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
        ...batch.map((a) => `${a.id} | ${GENRES[a.genre ?? 0]?.zh ?? ""} | ${a.name}${a.subtitle ? ` — ${a.subtitle}` : ""} | ${a.developer ?? ""} | ${a.about ?? ""}${wrong ? ` | 复查过，不属于「${wrong.get(a.id)}」` : ""}`),
      ].join("\n"));
      s.batches++;
      if (!out) continue;
      const known = new Set(catalog.map((c) => c.id));
      const want = new Set(batch.map((a) => a.id));
      const now = new Date();
      const by = { provider: ctx.provider, model: `${ctx.model ?? "(默认)"}${wrong ? RELABELED : ""}` };
      const n = await ctx.db.transaction(async (tx) => {
        const used = new Set(out.apps.map((a) => a.m).filter((x): x is number => x !== null && x < 0));
        const ids = new Map<number, number>();
        for (const m of out.new.filter((x) => used.has(x.key))) {
          // 另一批可能刚建了同名的
          const [row] = await tx.insert(markets).values({ name: m.name, kind: "consumer", description: m.description || null, ...by, createdAt: now })
            .onConflictDoUpdate({ target: markets.name, set: { name: sql`excluded.name` } }).returning({ id: markets.id });
          ids.set(m.key, row!.id);
          if (!known.has(row!.id)) made.add(row!.id);
        }
        const vals = out.apps.filter((a) => want.has(a.id) && a.m !== null).flatMap((a) => {
          const id = a.m! > 0 ? (known.has(a.m!) ? a.m! : null) : ids.get(a.m!) ?? null;
          return id === null ? [] : [{ appId: a.id, marketId: id, ...by, labeledAt: now }];
        });
        if (wrong) for (const v of vals) {
          const r = await tx.execute(sql`update app_markets set market_id = ${v.marketId}, model = ${v.model}, labeled_at = now() where app_id = ${v.appId} and market_id <> ${v.marketId} returning 1`);
          s.moved += (r as unknown as unknown[]).length;
        } else if (vals.length) await tx.insert(appMarkets).values(vals).onConflictDoNothing();
        return { labeled: vals.length, created: ids.size };
      });
      s.labeled += n.labeled;
      s.new_markets += n.created;
      log("label", `${s.batches}/${batches.length} 批：${n.labeled}/${batch.length} 个标好${n.created ? `，新建 ${n.created} 个赛道` : ""}（调用 ${ctx.calls}）`);
    }
  };
  await Promise.all(Array.from({ length: Math.min(ctx.concurrency, Math.max(1, batches.length)) }, worker));
  s.new_markets -= await dedupe(ctx, [...made]);
  await describeMarkets(ctx);
}
