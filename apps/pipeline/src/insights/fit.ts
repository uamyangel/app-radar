/**
 * 和你的关系（调 AI，用标场景的模型）：每个有卡片的机会判断两件事
 *   noGo：落在哪个不做的领域（config.yaml 的 insights.owner.no_go），不在就是 null
 *   near：是不是和你正在做的产品（insights.owner.project 和竞品名单）同一群用户、同一类需求
 *   team：一到三个人的小团队做这个难不难，难就是一句原因（网络效应、内容授权、监管、硬件、后端成本、靠品牌或投放），不难为 null
 * 不做的领域不进「值得看」的排序、本周页和通知，只在机制里当来源；near 的机会排序时加分。
 * 卡片重写后标题会变，所以 fit 跟着卡片时间走：卡片比 fit 新就重判。
 */
import { sql } from "@app-radar/shared/orm";
import { z } from "zod";
import { ask, log, recordStep, type RunCtx } from "./runner.ts";

const BATCH = 25;
/** App Store 的「开发者工具」品类：成员过半在这个品类的机会直接算你不做的领域，不交给模型判断 */
const DEV_TOOLS = 6026;

const Out = z.object({
  items: z.array(z.object({ id: z.coerce.number(), no_go: z.string().nullable().catch(null), near: z.boolean().catch(false), team: z.string().nullable().catch(null).optional() })),
});

const SYSTEM = `你在帮一位做 iOS App 的创业者给应用市场的「机会」分类。每个机会给出：#编号、名称、卡片标题、成员 App。
对每个机会回答：
- no_go：它是否落在他不做的领域里。只能填下面列表里的某一项原文，或者 null。判断看用户是谁、拿它做什么：给程序员、开发调试、编程 Agent 用的是开发者工具；读经、祷告、灵修是宗教。只是用到了 AI 或手机能力的不算
- near：它是否和他正在做的产品服务同一群用户、解决同一类需求（会互相抢用户或者可以直接借鉴做法）。只是同属「摄影」大类不算，要具体到拍照这件事本身
- team：一到三个人、没有融资的小团队做这类产品难不难。不难填 null；难就写一句原因（20 字以内）。只有这几种算难：
  要网络效应或双边供给（交友、社区、撮合，人少就没法用）；要内容或版权授权（音乐、影视、明星、品牌 IP）；受监管或要资质（医疗诊断、金融牌照、彩票）；
  要做硬件；后端成本高（大容量云存储、大量视频生成、实时多人、按分钟计费的实时语音对话）；靠母公司品牌、大额投放或线下渠道才起得来；
  依赖小团队拿不到的外部数据（超市实时价格、票价、房源这类要签数据合作的）；钱主要在中国区、核心功能是生成式 AI 对话或生成的（上线要做大模型和算法备案）。
  只是调 AI 接口做识别、拍照分析、写一段文字，或者要做内容运营的不算难
只输出 JSON：{"items":[{"id":1,"no_go":null,"near":false,"team":null}]}`;

// v3：不做的领域加程序规则（卡片判断里自己写了「你不做……」、成员名里有宗教词），模型判漏时以它为准
const FIT_VERSION = 4;

/** 卡片判断里写明落在不做的领域（「你不做宗教这个领域」「落在你不做的『面向开发者的工具』」「你不做这个领域」），排除否定说法 */
export function noGoFromCard(reason: string | null, members: string | null, noGo: string[]): string | null {
  const religion = noGo.find((x) => x.includes("宗教")) ?? null;
  const dev = noGo.find((x) => x.includes("开发者")) ?? null;
  if (religion && /bible|圣经|聖書|读经|祷告|灵修|church|prayer/i.test(members ?? "")) return religion;
  const r = (reason ?? "").replace(/(不落在|不在|无关|不沾|不涉及|没碰|都不)[^。；]*?你不做[^。；]*|你不做的[^。；]*?(不沾|不涉及|无关|没碰|没有涉及|都不)/g, "");
  if (!/你不做(这个领域|宗教|面向开发者)|落在你不做的/.test(r)) return null;
  if (religion && /宗教|读经|圣经|灵修/.test(r)) return religion;
  if (dev && /开发者/.test(r)) return dev;
  return null;
}

export async function runFit(ctx: RunCtx) {
  const started = new Date();
  const s = { candidates: 0, saved: 0, no_go: 0, near: 0, hard: 0 };
  const todo = await ctx.db.execute<{ id: number; name: string; title: string; members: string | null; dev: number; money: string | null; reason: string | null }>(sql`
    select o.id::float8 id, o.name, o.card->>'title' title, left(o.card->>'money', 160) money, o.card->>'verdict_reason' reason,
      (select string_agg(distinct a.name, '；') from opportunity_events e join apps a on a.app_id = e.app_id and a.country = e.country
        where e.opportunity_id = o.id) members,
      -- 成员里主品类是开发者工具（6026）的比例
      (select avg((a.primary_genre_id = ${DEV_TOOLS})::int)::float8 from opportunity_events e join apps a on a.app_id = e.app_id and a.country = e.country
        where e.opportunity_id = o.id) dev
    from opportunities o
    -- v2：小团队难做加了实时语音成本、外部数据、中国区生成式 AI 备案，旧的全部重判
    where o.card is not null and (o.fit is null or (o.fit->>'at')::timestamptz < o.card_at or coalesce((o.fit->>'v')::int, 1) < ${FIT_VERSION})
    order by o.id`);
  s.candidates = todo.length;
  const owner = ctx.cfg.insights.owner;
  const watchNames = ctx.cfg.watch.filter((w) => w.rival).length ? (await ctx.db.execute<{ name: string }>(sql`
    select distinct on (app_id) name from apps where app_id = any(${`{${ctx.cfg.watch.filter((w) => w.rival).map((w) => w.id).join(",")}}`}::bigint[]) order by app_id, (country = 'us') desc`)).map((r) => r.name) : [];
  const system = `${SYSTEM}\n\n他不做的领域：\n${owner.no_go.map((x) => `- ${x}`).join("\n")}\n\n他正在做的产品：${owner.project || "（未填）"}\n它的竞品：${watchNames.join("、")}`;
  const devNoGo = owner.no_go.find((x) => x.includes("开发者")) ?? null;
  for (let i = 0; i < todo.length && !ctx.stopped; i += BATCH) {
    const batch = todo.slice(i, i + BATCH);
    const out = await ask(ctx, Out, system, batch.map((o) => `#${o.id} ${o.name}｜${o.title}｜钱：${o.money ?? ""}｜${o.members ?? ""}`).join("\n"));
    if (!out) continue;
    const want = new Set(batch.map((o) => o.id));
    for (const it of out.items.filter((x) => want.has(x.id))) {
      const row = batch.find((o) => o.id === it.id);
      // 品类规则只在模型也判了开发者工具时才用（个人 AI 助理挂在开发者工具品类，产品本身不是给开发者的）
      const devRule = (row?.dev ?? 0) >= 0.5 && it.no_go === devNoGo ? devNoGo : null;
      const noGo = devRule ?? noGoFromCard(row?.reason ?? null, row?.members ?? null, owner.no_go) ?? (it.no_go && owner.no_go.includes(it.no_go) ? it.no_go : null);
      const team = it.team && it.team.trim() && it.team.trim() !== "null" ? it.team.trim().slice(0, 40) : null;
      await ctx.db.execute(sql`update opportunities set fit = ${JSON.stringify({ noGo, near: it.near, team, v: FIT_VERSION, at: new Date().toISOString() })}::jsonb where id = ${it.id}`);
      s.saved++;
      if (noGo) s.no_go++;
      if (it.near) s.near++;
      if (team) s.hard++;
    }
    log("fit", `${Math.min(i + BATCH, todo.length)}/${todo.length}（调用 ${ctx.calls}）`);
  }
  log("fit", `判断 ${s.saved} 个机会：不做的领域 ${s.no_go}，和你的产品相关 ${s.near}，小团队难做 ${s.hard}`);
  await recordStep(ctx, "fit", started, s, ctx.stopped ? "partial" : "ok");
  return s;
}
