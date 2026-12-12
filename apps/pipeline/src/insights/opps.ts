/**
 * 机会（docs/opportunity-method.md）：把数据事件归成机会，再给每个机会写一页卡片。
 *   group     归并（调 AI）：同一群用户、同一种产品形态的事件归成一个机会，跨 App、跨国家；同一个 App 的事件直接归到一起
 *   oppcards  写卡片（调 AI）：标题写市场在发生什么，正文回答钱、为什么是现在、用户还在骂什么、老大为什么没挡住、风险、接下来看
 * 2026-12-06 起取代按单个事件写的卡片：同一类机会写成几张卡片，标题只说某个 App 排第几，看不出市场在发生什么。
 */
import { GENRES, opportunities } from "@app-radar/shared";
import { loadPriority, marketCoverSql } from "@app-radar/shared/priority";
import { sql } from "@app-radar/shared/orm";
import { z } from "zod";
import { metricsZh, chartZh, KIND_ZH, type EventKind, type Metrics } from "./events.ts";
import { ask, log, recordStep, type RunCtx } from "./runner.ts";

// v1.1：输入加了商店副标题、内购价目和今天的最好名次（提示词没改）
// v1.4：收费类差评只在明显高于同品类时写（程序给占比和同品类基线），去掉每张卡都成立的话，正文不写今天在不在榜、拥不拥挤
// v1.3：名次、周新增评分、规模参照页面标签每天更新，正文不再重复写（写进正文就会和第二天的标签对不上）
// v1.2：输入加了程序算的事实（同类数、拥挤、规模、品类大小、复核日期）；正文的数字只能用输入里的原数，拥挤和规模以程序为准
export const OPP_CARD_VERSION = "opp-card-v1.4";
const GROUP_BATCH = 40;
const addDays = (d: string, n: number) => new Date(Date.parse(d) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * 正文里输入中没有的数字。数字按输入里的写法逐个比（app_id 这类长数字是一个整体，不会被拆开碰巧对上）；
 * 个位整数（几个 App、几国、前 3 名）不查；「17.2 万」按万换算后和输入里的数差 5% 以内算对上；百分比只和输入里的百分比比。
 * byCountry 给了时，只提到一个国家的分句里，数字还要出现在这个国家的那部分输入里（防止把美国的数写到中国头上）。评论原话（「」里）不查国家。
 */
const COUNTRY_RE: [string, RegExp][] = [["us", /美国|美区/], ["jp", /日本|日区/], ["cn", /中国|中区/]];
const NUM_RE = /(\d[\d,]*(?:\.\d+)?)\s*(万|%)?/g;
/** 正文里自己写的规模换算（「像第 12 名」「处于前 50 名的水平」）：页面标签每天更新，正文写了就会和标签打架 */
export const SCALE_PHRASE = /(像|相当于|约等于|处于|大致|上下)[^。；]{0,12}第?\s*\d+\s*名(的水平|上下|左右)?|前\s*\d+\s*名的水平/;

/** 正文里写现状（今天在不在榜、掉没掉出、程序判没判拥挤）：标签每天更新、由程序判，正文写了就会和标签打架（钩针卡写「今天各国不在榜」，标签是美畅销 #41） */
export const STATE_PHRASE = /(今天|现在|现已|目前|已经?|已)[^。；，]{0,10}(不在|掉出|跌出|退出)[^。；]{0,8}榜|程序(标注|看|按|判)[^。；]{0,24}(不在榜|拥挤)/;

/** 卡片正文里程序会挑出来要求重写的说法 */
export function phraseIssues(texts: string[]): string[] {
  const out: string[] = [];
  if (texts.some((x) => SCALE_PHRASE.test(x))) out.push("（正文写了规模换算「像第几名」）");
  if (texts.some((x) => STATE_PHRASE.test(x))) out.push("（正文写了现状「今天不在榜」「程序按……算不拥挤」）");
  return out;
}

export function unknownNumbers(texts: string[], input: string, byCountry?: Record<string, string>): string[] {
  // 「¥48.00」和「48 元」是同一个数：去掉千分位和小数末尾的 0
  const norm = (s: string) => s.replace(/,/g, "").replace(/\.0+$/, "").replace(/(\.\d*?)0+$/, "$1");
  const tokensOf = (s: string) => new Set((s.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map(norm));
  const pctOf = (s: string) => new Set([...s.matchAll(/(\d+(?:\.\d+)?)\s*%/g)].map((m) => m[1]!));
  const tokens = tokensOf(input), pcts = pctOf(input);
  const values = [...tokens].map(Number);
  const cTokens = byCountry ? Object.fromEntries(Object.entries(byCountry).map(([cc, s]) => [cc, { n: tokensOf(s), p: pctOf(s) }])) : null;
  const out = new Set<string>();
  // 句子里提到一个国家后，后面的分句没换国家就还说的是它（「中国近一年新上架 19 个，前 3 名占 98%」）
  for (const t of texts) for (const sentence of t.split(/[。；;！？\n]/)) { let cur: string | null = null; for (const clause of sentence.split(/，|, (?=\D)/)) {
    const plain = clause.replace(/「[^」]*」|“[^”]*”|"[^"]*"/g, "");
    const ccs = COUNTRY_RE.filter(([, re]) => re.test(plain)).map(([cc]) => cc);
    if (ccs.length === 1) cur = ccs[0]!; else if (ccs.length > 1) cur = null;
    const local = cTokens && cur ? cTokens[cur] : null;
    for (const m of clause.matchAll(NUM_RE)) {
      const raw = norm(m[1]!);
      const v = Number(raw);
      if (Number.isInteger(v) && v < 10 && !m[2]) continue;
      if (/^\s*天/.test(clause.slice(m.index! + m[0].length)) && [7, 14, 30, 90].includes(v)) continue;
      // 约数：「约 3000」差 10% 以内，「7000 多」在 7000 到 8000 之间，「不到 3500」比它小 20% 以内（按末尾的 0 定「多」的范围）
      const before = clause.slice(0, m.index!), after = clause.slice(m.index! + m[0].length);
      const scale = m[2] === "万" ? 10_000 : 1;
      const step = m[2] === "万" ? 1 : 10 ** ((raw.match(/0+$/)?.[0].length ?? 0));
      const fits = (x: number) => { const y = x / scale; return /约\s*$/.test(before) ? Math.abs(y - v) <= v * 0.1 : /^\s*多/.test(after) ? y >= v && y < v + step : /不到\s*$/.test(before) ? y < v && y >= v * 0.8 : false; };
      const approx = m[2] !== "%" && (v >= 100 || m[2] === "万") && (/(约|不到)\s*$/.test(before) || /^\s*多/.test(after));
      const near = (vals: number[]) => approx && vals.some(fits);
      const known = m[2] === "%" ? pcts.has(raw) : tokens.has(raw) || near(values) || (m[2] === "万" && values.some((x) => Math.abs(x / 10_000 - v) <= v * 0.05));
      if (!known) { out.add(m[0].trim()); continue; }
      // 国家对不上：只查不在评论原话里的数
      // 「前 10」「前 100」是名次门槛，不是哪个国家的数据
      const threshold = /前\s*$/.test(clause.slice(0, m.index!));
      if (local && !threshold && m[2] !== "万" && plain.includes(m[1]!) && !(m[2] === "%" ? local.p.has(raw) : local.n.has(raw) || near([...local.n].map(Number)))) out.add(`${m[0].trim()}（不是${cur === "us" ? "美国" : cur === "jp" ? "日本" : "中国"}的数）`);
    }
  } }
  return [...out];
}

// ───────── group ─────────

const GroupOut = z.object({
  apps: z.array(z.object({ id: z.coerce.number(), opp: z.number().int().nullable().catch(null) })),
  new_opps: z.array(z.object({
    key: z.coerce.number().int().negative(),
    name: z.string().min(2).transform((t) => t.trim().slice(0, 20)),
    description: z.string().catch("").transform((t) => t.trim().slice(0, 120)),
  })).catch([]),
});

const GROUP_SYSTEM = `你在把应用市场里最近冒头的 App 归成「机会」。一个机会 = 同一群用户、同一种产品形态：这些 App 互为替代品，用户会在它们之间换来换去。国家不同不影响归并。

给你：现有的机会（#编号 名称：说明｜已有的 App），以及一批新冒头的 App（a编号: 名称 / 开发者 / 国家 / 细分场景 / 简介）。
给每个 App 选一个机会：现有机会里有对应的 → opp 填编号；没有 → 新建（在 new_opps 里定义，key 用 -1、-2…，opp 填这个负数）。同一批里属于同一个新机会的 App 用同一个负数。

粒度：
- 按「给谁、帮他做成什么事」归，不按具体功能或交互方式拆。例：逐节刷圣经、读完经文才解锁社交 App、圣经聊天陪伴、每日祷告，都是「基督徒读经与灵修」；胶片模拟相机、CCD 数码风相机、夜拍直闪相机，都是「复古质感相机」。
- 也不要粗到互相替代不了：「AI 工具」「效率工具」「相机」太粗；卡路里记录和力量训练记录是两个机会。
- VPN 加速器、充电返现、刷量换皮这类，也按同样的规则归。

name：简体中文，12 字以内，写人群和产品形态，例「复古质感相机」「GLP-1 用药记录」「集体诉讼索赔查找」。description：一句话，给谁、做什么。
每个 App 都要出现在 apps 里，id 原样返回（数字，不带 a）。只输出 JSON：
{"apps":[{"id":123,"opp":5},{"id":456,"opp":-1}],"new_opps":[{"key":-1,"name":"复古质感相机","description":"模拟胶片、CCD 和老相机成像的拍照 App"}]}`;

type GroupApp = { app_id: number; name: string; developer: string | null; countries: string; scene: string | null; about: string | null };

/** 把还没归到机会的事件归进去；全部国家一起归（机会本来就跨国家） */
export async function runGroup(ctx: RunCtx) {
  const started = new Date();
  const s = { by_app: 0, batches: 0, assigned: 0, new_opps: 0, left: 0 };
  // 同一个 App 在别的国家已经归过：直接跟过去，不问模型
  const same = await ctx.db.execute(sql`
    update opportunity_events e set opportunity_id = o.opportunity_id
    from (select distinct on (app_id) app_id, opportunity_id from opportunity_events where opportunity_id is not null order by app_id, id) o
    where e.app_id = o.app_id and e.opportunity_id is null returning 1`);
  s.by_app = (same as unknown as unknown[]).length;

  const apps = await ctx.db.execute<GroupApp>(sql`
    with t as (select app_id, string_agg(distinct country, ',') countries from opportunity_events where opportunity_id is null group by 1)
    select distinct on (t.app_id) t.app_id::float8 app_id, a.name, a.developer, t.countries, sc.name scene,
      left(regexp_replace(btrim(a.description), '[[:space:]]+', ' ', 'g'), 200) about
    from t join apps a on a.app_id = t.app_id
    left join app_scenes x on x.app_id = t.app_id left join scenes sc on sc.id = x.scene_id
    order by t.app_id, (a.country = 'us') desc`);
  // 同场景的排在一起，尽量落在同一批里
  apps.sort((a, b) => (a.scene ?? "").localeCompare(b.scene ?? "") || a.app_id - b.app_id);
  log("group", `同一 App 跟随已有机会 ${s.by_app} 个事件；待归并的 App ${apps.length} 个`);

  for (let i = 0; i < apps.length && !ctx.stopped; i += GROUP_BATCH) {
    const batch = apps.slice(i, i + GROUP_BATCH);
    const catalog = await ctx.db.execute<{ id: number; name: string; description: string | null; members: string | null }>(sql`
      select o.id::float8 id, o.name, o.description,
        (select string_agg(n, '、') from (select distinct a.name n from opportunity_events e join apps a on a.app_id = e.app_id and a.country = e.country
           where e.opportunity_id = o.id limit 4) m) members
      from opportunities o order by o.id`);
    const user = [
      `现有机会（${catalog.length} 个）：`,
      ...catalog.map((c) => `#${c.id} ${c.name}${c.description ? `：${c.description}` : ""}${c.members ? `｜${c.members}` : ""}`),
      "",
      `新冒头的 App（${batch.length} 个）：`,
      ...batch.map((a) => `a${a.app_id}: ${a.name} / ${a.developer ?? ""} / ${a.countries} / ${a.scene ?? "未标场景"} / ${a.about ?? ""}`),
    ].join("\n");
    const out = await ask(ctx, GroupOut, GROUP_SYSTEM, user);
    s.batches++;
    if (!out) continue;
    const known = new Set(catalog.map((c) => c.id));
    const want = new Set(batch.map((a) => a.app_id));
    const now = new Date();
    const n = await ctx.db.transaction(async (tx) => {
      const used = new Set(out.apps.map((a) => a.opp).filter((x): x is number => x !== null && x < 0));
      const keyToId = new Map<number, number>();
      for (const no of out.new_opps.filter((x) => used.has(x.key))) {
        const [row] = await tx.insert(opportunities).values({
          name: no.name, description: no.description || null, provider: ctx.provider, model: ctx.model ?? "(默认)", createdAt: now,
        }).returning({ id: opportunities.id });
        keyToId.set(no.key, row!.id);
      }
      let assigned = 0;
      for (const a of out.apps) {
        if (!want.has(a.id) || a.opp === null) continue;
        const oppId = a.opp > 0 ? (known.has(a.opp) ? a.opp : undefined) : keyToId.get(a.opp);
        if (oppId === undefined) continue;
        await tx.execute(sql`update opportunity_events set opportunity_id = ${oppId} where app_id = ${a.id} and opportunity_id is null`);
        assigned++;
      }
      return { assigned, created: keyToId.size };
    });
    s.assigned += n.assigned;
    s.new_opps += n.created;
    log("group", `${n.assigned}/${batch.length} 个 App 归好，新建 ${n.created} 个机会（共 ${catalog.length + n.created}，调用 ${ctx.calls}）`);
  }
  const [left] = await ctx.db.execute<{ n: number }>(sql`select count(*)::int n from opportunity_events where opportunity_id is null`);
  s.left = left?.n ?? 0;
  await recordStep(ctx, "group", started, s, ctx.stopped ? "partial" : "ok");
  return s;
}

// ───────── oppcards ─────────

const text = z.string().catch("").transform((t) => t.trim());
const ids = z.array(z.coerce.number()).catch([]);
export const OPP_VERDICTS = ["follow", "watch", "skip"] as const;
export const OppCardSchema = z.object({
  verdict: z.string().transform((v) => {
    const x = v.trim().toLowerCase();
    return (x.includes("follow") || x.includes("值得") ? "follow" : x.includes("watch") || x.includes("观察") ? "watch" : "skip") as (typeof OPP_VERDICTS)[number];
  }),
  title: z.string().min(4).transform((t) => t.trim().slice(0, 90)),
  verdict_reason: z.string().min(4).transform((t) => t.trim()),
  showcase: ids,
  incumbent: z.coerce.number().nullable().catch(null),
  money: text,
  why_now: z.array(z.string()).catch([]).transform((xs) => xs.map((x) => x.trim()).filter(Boolean).slice(0, 3)),
  complaints: text,
  incumbent_note: text,
  risks: text,
  next: text,
  quote_ids: z.array(z.coerce.string()).catch([]),
});
export type OppCard = z.infer<typeof OppCardSchema>;

const CARD_SYSTEM = `你是老板的幕僚，给他写一页机会卡片。老板是个人开发者，在找自己能做的 App 产品。他只花 10 秒看标题和结论，决定要不要再花 1 分钟读下去；那 1 分钟里，要拿到做判断需要的全部事实。

一个机会 = 同一群用户、同一种产品形态的几个 App 最近在应用市场冒头，可能跨国家。数据事件有两类：
- 起量且赚钱：上架两年内，在本品类畅销榜上，近 7 天日均评分增速在这个国家排在前列。
- 付费新品：上架四个月内、评分还少，但近 7 天稳定占住本品类付费榜或畅销榜前列；多是个人或小团队做的，评分少是常态。中国区小品类的付费榜前列可能每天只要几单。

输入：机会名称（opportunity）、成员 App（members：每个 App 在各国的价格、评分、今天的最好名次 best_rank_today 和事件；事件里的 metrics_at_trigger 是触发时的榜单名次和评分增速，review_on 是第 30、90 天的复核日期）、程序算的事实（program：依据、同类拥挤、量太小或看不出、规模参照、同类有多少）、评论（reviews）、同场景的其他 App（peers，按国家，含老产品）、同场景里提到换用或竞品的评论（switching）、老板的情况（owner：不做的领域、正在盯的竞品）、今天（today）。
评分数大致随下载量增长，但各 App 比例差很多；畅销榜名次代表在赚钱，付费榜代表有人买断，免费榜代表下载多。不要换算成下载量或收入金额；能用名次给出上下限就用（例：「美国没有一个进摄影畅销榜前 100」「日本卖 2000 日元进了畅销榜第 70」）。

先分档 verdict（只看信号本身）：
- follow（值得看）：信号真（真在起量，或真有人持续付钱），原因从输入里看得清，不靠大公司资源（硬件、品牌、线下渠道、母产品导流）
- watch（观察）：信号真，但原因看不清，或者刚冒头
- skip（噪声）：刷量或激励换评分、灰色或违规、诱导扣费、大公司或成熟品牌的新产品、继承老版本评分的重新上架、纯买量换皮
落在老板不做的领域照常分档，在 verdict_reason 里点明「你不做这个领域」，再用一句话说出可以借到别的场景的机制；没落在这些领域就不提。成员或同场景 App 里有老板正在盯的竞品时，点明是哪几个；没有就不提竞品。

只输出 JSON（简体中文）：
{
  "verdict": "follow / watch / skip",
  "title": "标题：一句话写市场在发生什么，60 字以内。写这一群 App 共同说明的事，不写某个 App 排第几。例：「胶片相机正在变成个人开发者的买断生意：今年上架的 8 个挤进了美、日、中三国摄影付费榜前 50」",
  "verdict_reason": "1–2 句判断：信号为什么可信（或为什么是噪声）、背后的原因是什么、和老板有什么关系。不复述标题，不罗列名次和评分数",
  "showcase": [从 members 里挑 2–4 个最能代表这个机会的 App 的 app_id，最强的在前],
  "incumbent": "peers 里这个场景的老大（评分最多或名次最好的老产品）的 app_id，数字；没有就 null",
  "money": "钱从哪来：怎么收（买断、订阅、免费加内购，价格），有什么证据说明真有人付，规模的上下限。2–3 句。只写知道的，不写「算不出」「无法判断」这类话",
  "why_now": ["1–3 条：为什么是现在，写「什么变了」：新的人群、新的使用场景、系统或硬件的新能力、老产品改收费、价格变化。上架日期和名次本身不是原因。每条点明证据（评论原话、商店页、版本更新、评分曲线）。你确知的平台背景可以写，但这一条必须以「背景：」开头"],
  "complaints": "用户还在骂什么：跨这几个 App 反复出现、和收费无关的不满（功能故障、缺功能、结果不准、不好用），用评论原话要点并注明哪个 App。program.收费类差评 标了「明显高于同品类」的，才把收费、付费墙、扣费写进来，并写上占比和同品类占比。1–2 句",
  "incumbent_note": "老大为什么没挡住这些新人：老大靠什么，新人卖的是老大给不了的什么。1–2 句；看不出就留空",
  "risks": "最大的 1–2 个风险，只写这个机会特有的：门槛在哪、信号可能是假的（买量、刷评、节日）、要什么小团队没有的资源。不复述 program 里的拥挤和同类数（页面标签里有）。1–2 句",
  "next": "接下来看什么：一句话，具体到 App 和日期（复核在事件触发后第 30、90 天）",
  "quote_ids": ["2–5 个最能说明问题的评论 id，来自 reviews 或 switching"]
}

写法要求：
- 结论先行，每句都要有信息量。换成别的机会也成立的话、空泛形容（「需求是真的」「值得关注」「潜力巨大」）一律删掉。
- 用完整、通顺的句子，像写给人读的简报；不要电报体，不要把短句和数字堆在一起。
- 数字只放改变判断的，并带上参照（在哪个国家、哪个榜、和谁比）。同一个事实只说一次。
- 引用评论写成中文原话要点，加引号，注明是哪个 App 的评论。
- 不替老板想做什么：不写「可以做」「我们」「切口」「建议」。
- 只有一个成员 App 时照样写，标题写清这一个 App 说明了什么。
- skip 只写 verdict、title、verdict_reason（说清它靠什么拿到名次、为什么是噪声），其余字段留空字符串、空数组或 null。
- 只依据输入，不编造；app_id 和 quote_ids 只能用输入里出现过的。正文不出现 id、字段名和内部代号。全卡正文不超过 450 字。
- 数字只用输入里的原数：评分数、价格、个数、百分比都照抄，不自己算比例、倍数和合计，不换算单位。复核日期用 review_on。
- 今天的名次、近 7 天新增评分、「约等于第几名」「第 10 / 50 / 100 名约多少」这几类数，页面上卡片旁边的标签每天更新，正文不要写（写了第二天就和标签对不上）；要用时只写判断（「稳在畅销榜前列」「量够」「量不可知」），或写触发时的名次并注明「触发时」。
- 拥挤、量的大小、品类大小以 program 为准，页面上它和卡片挨着显示。正文不写「拥挤」「不算拥挤」「挤满」「同质化严重」这类结论，也不写「程序标注……」「程序按……算」；你从 peers 或评论里看到具体的同质化迹象，在 risks 里写那个迹象本身（例：「前 4 名的功能几乎一样」）。program 写了「品类小」「规模看不出」的，money 里要提到。
- 今天在不在榜、有没有掉出榜，页面标签每天更新，正文不写现状；要写走势，写「触发时第 N」和写卡时的变化方向（「之后在回落」）。
- 成员的评分总数每天在变，要写就写约数（「约 4500 个」「1500 多个」）。
- 不写对每张卡都成立的话：「不靠大公司资源」「不靠大公司导流」只在开发商确实是大公司、或靠母产品导流时反过来直说；你不做的领域和你盯的竞品，只在这个机会正好落在里面、或和竞品同一赛道时写一句，不沾边就不提。

写法示例（另一个机会的卡片，只示范写法，内容必须来自你的输入）：
{"verdict":"follow","title":"胶片相机正在变成个人开发者的买断生意：今年上架的 8 个挤进了美、日、中三国摄影付费榜前 50","verdict_reason":"三国同时出现，做的人都是个人或小团队，0.99–12.99 美元的买断价有人付。和你正在盯的 YoungPhoto、WayShot 同一赛道。","showcase":[1,2,3],"incumbent":4,"money":"美国和日本卖的是一次买断，评论把「一次付费、以后更新都有」当成好评的理由。单个产品还小：美国没有一个进摄影畅销榜前 100，日本的 Chromagraph 卖 2000 日元，进了畅销榜第 70。中国走免费加会员，Gloam 进过摄影畅销榜第 15，扣费投诉也集中在这一类。","why_now":["订阅疲劳：老牌的 8mm 相机改成年费以后，一星评论要求恢复买断；ROLLIE'S 的五星写「像早年的 iPhone 摄影 App，一次付费，功能全有」。","不用先打开 App：有人把 2AM CAM 设成相机控制键和操作按钮的默认相机，按一下就拍。","背景：iOS 18 起，第三方相机可以挂到相机控制键和锁屏上。"],"complaints":"取景框和成片对不上（Chromagraph：「取景时看到的和出来的完全不一样」），光线一暗就糊（Gloam：「只适合大晴天拍」），不能拍视频、不能用前摄（2AM CAM：「求出前置版」）。","incumbent_note":"Dazz 2018 年上架，靠免费和海量滤镜拿下大众。付费榜上的新人卖的不是滤镜数量，是一种具体的味道加一次买断，正好是 Dazz 的模式给不了的。","risks":"门槛在色彩科学，Gloam 自称是做了多年胶片调色的团队；同质化很快，今年已经 8 个；付费榜前几名的绝对销量可能很小。","next":"12-31 第 30 天复核：ROLLIE'S 和 Chromagraph 还在不在付费榜前 10。","quote_ids":["…"]}`;

type OppRow = { id: number; name: string; description: string | null };
type EventRow = { id: number; kind: EventKind; app_id: number; country: string; detected_on: string; latest: Metrics; checks: Record<string, unknown> };

/** 写卡片的输入：成员事件按 App 合并，加上评论、同场景的其他 App 和换用评论 */
/** 各国各品类近 90 天 1–3 星评论里说收费的占比（评论 AI 归类的 pricing 标签）：订阅 App 普遍被骂收费，只有明显高于同品类才算这个机会的问题 */
let pricingBase: { day: string; m: Map<string, { n: number; m: number }> } | null = null;
async function pricingBaseline(db: RunCtx["db"]) {
  const day = new Date().toISOString().slice(0, 10);
  if (pricingBase?.day === day) return pricingBase.m;
  const rows = await db.execute<{ country: string; g: number; n: number; m: number }>(sql`
    select a.country, a.primary_genre_id g, count(*)::int n, count(*) filter (where 'pricing' = any(r.topics))::int m
    from reviews r join apps a on a.app_id = r.app_id and a.country = r.country
    where r.rating <= 3 and r.reviewed_at > now() - interval '90 days' and r.topics is not null and a.primary_genre_id is not null group by 1, 2`);
  pricingBase = { day, m: new Map(rows.map((r) => [`${r.country}:${r.g}`, { n: r.n, m: r.m }])) };
  return pricingBase.m;
}

export async function oppCardInput(ctx: RunCtx, opp: OppRow) {
  const db = ctx.db;
  const events = await db.execute<EventRow>(sql`
    select id::float8 id, kind, app_id::float8 app_id, country, detected_on::text detected_on, latest_metrics latest, checks
    from opportunity_events where opportunity_id = ${opp.id} order by detected_on desc, (latest_metrics->>'rank')::int`);
  const appIds = [...new Set(events.map((e) => e.app_id))];
  const pairs = events.map((e) => `(${e.app_id},'${e.country}')`).join(",");
  const facts = await db.execute<Record<string, unknown> & { app_id: number; country: string }>(sql`
    select a.app_id::float8 app_id, a.country, a.name, a.developer, coalesce(dv.type, 'normal') dev_type, a.price::float8 price, a.currency,
           a.rating_avg::float8 rating, a.rating_count, a.release_date::date::text released, a.version_date::date::text updated,
           left(regexp_replace(btrim(a.description), '[[:space:]]+', ' ', 'g'), 400) description, left(a.release_notes, 200) release_notes,
           a.subtitle, (select jsonb_agg(i->>'name' || ' ' || (i->>'priceText')) from (select jsonb_array_elements(a.iap) i limit 6) z) iap,
           s.best_rank rank_today, s.best_chart chart_today, s.snapshot_date::text rank_on
    from apps a left join developers dv on dv.developer_id = a.developer_id
    left join lateral (select best_rank, best_chart, snapshot_date from app_signals y where y.app_id = a.app_id and y.country = a.country order by snapshot_date desc limit 1) s on true
    where (a.app_id, a.country) in (${sql.raw(pairs)})`);
  const members = appIds.map((id) => {
    const rows = facts.filter((f) => f.app_id === id);
    const f: Record<string, unknown> = rows[0] ?? {};
    return {
      app_id: id, name: f.name, subtitle: f.subtitle ?? undefined, developer: f.developer, dev_type: f.dev_type, released: f.released, updated: f.updated,
      description: f.description, release_notes: f.release_notes,
      markets: events.filter((e) => e.app_id === id).map((e) => {
        const r = rows.find((x) => x.country === e.country);
        return {
          country: e.country, price: r?.price, currency: r?.currency, in_app_purchases: r?.iap ?? undefined, rating: r?.rating, rating_count: r?.rating_count,
          best_rank_today: r?.rank_today != null ? `${chartZh(r.chart_today)} #${r.rank_today}（${r.rank_on}）` : "今天不在榜",
          event: KIND_ZH[e.kind], detected_on: e.detected_on, review_on: [addDays(e.detected_on, 30), addDays(e.detected_on, 90)],
          metrics_at_trigger: metricsZh(e.latest), checks: Object.keys(e.checks ?? {}).length ? e.checks : undefined,
        };
      }),
    };
  });

  // 评论：每个 App 在有事件的国家取最近的、最低分的、最多人点有用的；App 多时每个少取几条
  const perApp = appIds.length > 6 ? 4 : appIds.length > 3 ? 6 : 8;
  const reviews = await db.execute<{ id: string; app: string; stars: number; date: string; text: string }>(sql`
    with r as (
      select r.review_id id, r.app_id, r.rating::int stars, r.reviewed_at::date::text date, left(coalesce(r.title || '：', '') || r.content, 220) text,
             row_number() over (partition by r.app_id order by r.reviewed_at desc) by_recent,
             row_number() over (partition by r.app_id order by r.rating, r.reviewed_at desc) by_low,
             row_number() over (partition by r.app_id order by r.vote_sum desc nulls last) by_votes
      from reviews r where (r.app_id, r.country) in (${sql.raw(pairs)}))
    select r.id, a.name app, r.stars, r.date, r.text from r
    join lateral (select name from apps where app_id = r.app_id limit 1) a on true
    where by_recent <= ${Math.ceil(perApp / 2)} or by_low <= ${Math.ceil(perApp / 4)} or by_votes <= ${Math.ceil(perApp / 4)}
    order by r.app_id, r.date desc`);

  // 同场景的其他 App：成员所在场景，按国家各取名次最好的 6 个
  const countries = [...new Set(events.map((e) => e.country))];
  const peers: Record<string, unknown[]> = {};
  for (const cc of countries) {
    peers[cc] = (await db.execute<Record<string, unknown>>(sql`
      select distinct on (a.app_id) a.app_id::float8 app_id, a.name, a.subtitle, a.developer, coalesce(dv.type, 'normal') dev_type, a.price::float8 price,
             (select jsonb_agg(i->>'priceText') from (select jsonb_array_elements(a.iap) i limit 3) z) iap_prices,
             a.rating_count, extract(year from a.release_date)::int released_year, s.best_rank, s.best_chart
      from app_scenes x join app_scenes m on m.scene_id = x.scene_id and m.app_id = any(${`{${appIds.join(",")}}`}::bigint[])
      join apps a on a.app_id = x.app_id and a.country = ${cc}
      left join developers dv on dv.developer_id = a.developer_id
      left join lateral (select best_rank, best_chart from app_signals y where y.app_id = a.app_id and y.country = a.country order by snapshot_date desc limit 1) s on true
      where x.app_id <> all(${`{${appIds.join(",")}}`}::bigint[])`))
      .sort((a, b) => ((a.best_rank as number) ?? 999) - ((b.best_rank as number) ?? 999) || ((b.rating_count as number) ?? 0) - ((a.rating_count as number) ?? 0))
      .slice(0, 6).map((p) => ({ ...p, best_chart: chartZh(p.best_chart) }));
  }
  const switching = await db.execute<{ id: string; app: string; stars: number; statement: string; competitor: string | null }>(sql`
    select st.review_id id, a.name app, st.rating::int stars, st.text statement, st.competitor
    from review_statements st join app_scenes x on x.app_id = st.app_id
    join apps a on a.app_id = st.app_id and a.country = st.country
    where x.scene_id in (select scene_id from app_scenes where app_id = any(${`{${appIds.join(",")}}`}::bigint[]))
      and st.country = any(${`{${countries.join(",")}}`}::text[]) and (st.churn or st.competitor is not null)
    order by st.reviewed_at desc limit 12`);

  const watchIds = ctx.cfg.watch.filter((w) => w.rival).map((w) => w.id);
  const watchNames = watchIds.length ? (await db.execute<{ name: string }>(sql`
    select distinct on (app_id) name from apps where app_id = any(${`{${watchIds.join(",")}}`}::bigint[]) order by app_id, (country = 'us') desc`)).map((r) => r.name) : [];
  const [today] = await db.execute<{ d: string }>(sql`select current_date::text d`);

  // 程序算的事实：页面上的依据和「同类有多少」用的同一份数据，卡片正文的拥挤、规模判断以它为准
  const prio = (await loadPriority(db, [opp.id], (g) => GENRES[g]?.zh ?? String(g), { forCard: true })).get(opp.id);
  const mk = await db.execute<{ country: string; eligible: number; found: number; r: { new12m: number; new12m100: number; new12m1000: number; established: number; top3Share: number | null; capped: boolean } }>(sql`
    select distinct on (country) country, relevance r, ${marketCoverSql("m")} from opportunity_markets m
    where opportunity_id = ${opp.id} and relevance is not null order by country, checked_on desc`);
  // 收费类差评：成员近 90 天 1–3 星里说收费的占比，和同国同品类比（成员按国家取最多的主品类）
  const base = await pricingBaseline(db);
  const pr = await db.execute<{ country: string; g: number | null; n: number; m: number }>(sql`
    select r.country, (select a.primary_genre_id from apps a join opportunity_events e on e.app_id = a.app_id and e.country = a.country
                       where e.opportunity_id = ${opp.id} and a.country = r.country and a.primary_genre_id is not null group by 1 order by count(*) desc limit 1) g,
           count(*)::int n, count(*) filter (where 'pricing' = any(r.topics))::int m
    from reviews r where (r.app_id, r.country) in (${sql.raw(pairs)}) and r.rating <= 3 and r.reviewed_at > now() - interval '90 days' and r.topics is not null group by 1`);
  const pct = (a: number, b: number) => Math.round((a / b) * 100);
  const pricing = Object.fromEntries(pr.filter((r) => r.n >= 5).map((r) => {
    const b = r.g !== null ? base.get(`${r.country}:${r.g}`) : undefined;
    const bp = b && b.n >= 50 ? pct(b.m, b.n) : null;
    const high = bp !== null && r.m >= 5 && pct(r.m, r.n) >= bp * 1.5;
    return [r.country, `近 90 天 1–3 星 ${r.n} 条里 ${r.m} 条说收费（${pct(r.m, r.n)}%）${bp !== null ? `，同品类 ${bp}%` : "，同品类评论太少没有基线"}${high ? "，明显高于同品类" : "，不比同品类高"}`];
  }));
  const program = {
    依据: prio?.reasons ?? [],
    收费类差评: Object.keys(pricing).length ? pricing : "成员的 1–3 星评论太少",
    同类拥挤: prio?.crowded ?? false, 量太小或看不出: prio?.small ?? false, 规模参照: prio?.scaleText ?? undefined, 独立开发者数: prio?.devs,
    同类有多少: mk.length === 0 ? "还没算" : Object.fromEntries(mk.map((m) => [m.country, m.eligible > 0 && m.found === 0 ? "搜索词搜不到这个机会自己的 App，这个国家的同类数不可靠，不要用" : {
      近一年新上架: m.r.new12m, 其中过100评分: m.r.new12m100, 过100评分占比: m.r.new12m ? `${Math.round((m.r.new12m100 / m.r.new12m) * 100)}%` : undefined,
      其中过1000评分: m.r.new12m1000, 老牌: m.r.established, 前3名占同类评分: m.r.top3Share !== null ? `${Math.round(m.r.top3Share * 100)}%` : undefined,
      搜索结果满200个实际更多: m.r.capped || undefined,
    }])),
  };

  const input = {
    opportunity: { name: opp.name, description: opp.description },
    members, program, reviews, peers, switching,
    owner: { 不做的领域: ctx.cfg.insights.owner.no_go, 正在盯的竞品: watchNames },
    today: today?.d,
  };
  const peerIds = new Set(Object.values(peers).flat().map((p) => (p as { app_id: number }).app_id));
  // 每个国家的那部分输入：成员在这个国家的市场、这个国家的同类 App、程序算的这个国家的同类数和依据
  const CCZ: Record<string, string> = { us: "美", jp: "日", cn: "中" };
  const byCountry = Object.fromEntries(["us", "jp", "cn"].map((cc) => [cc, JSON.stringify([
    members.map((m) => m.markets.filter((k) => k.country === cc)), peers[cc] ?? [],
    typeof program.同类有多少 === "object" ? program.同类有多少[cc] ?? null : null,
    // 依据里没写国家的（量约等于第几名、几国在榜）说的是主要国家
    program.依据.filter((r) => r.startsWith(CCZ[cc]!) || (prio?.main === cc && !Object.values(CCZ).some((z) => r.startsWith(z)))),
    prio?.main === cc ? program.规模参照 ?? null : null,
    pricing[cc] ?? null,
  ])]));
  return { input, byCountry, hadMarket: mk.length > 0, memberIds: new Set(appIds), peerIds, quoteIds: new Set([...reviews.map((r) => r.id), ...switching.map((r) => r.id)]), eventIds: events.map((e) => e.id).sort((a, b) => a - b) };
}

/** 给没有卡片、提示词版本变了或成员变了的机会写卡片 */
export async function runOppCards(ctx: RunCtx, only?: number[]) {
  const started = new Date();
  const s = { candidates: 0, written: 0, failed: 0, follow: 0, watch: 0, skip: 0, numRewrites: 0, numLeft: 0 };
  const newFollow: string[] = []; // 这次新变成「值得看」的卡片标题（日志用）
  const fresh: { id: number; title: string }[] = []; // 这次第一次写卡片、或从噪声翻成机会的（通知按先后分筛）
  const todo = await ctx.db.execute<OppRow & { prev: string | null; terms: unknown }>(sql`
    select o.id::float8 id, o.name, o.description, o.card->>'verdict' prev, o.search_terms terms from opportunities o
    join lateral (select array_agg(id order by id) ids, max(detected_on) last from opportunity_events where opportunity_id = o.id) m on m.ids is not null
    where (o.card is null or o.card_version <> ${OPP_CARD_VERSION} or o.card_events is distinct from m.ids
      -- 写卡片时同类数还没算（市场一步在卡片之后跑），算出来以后重写一次，让正文和程序的拥挤判断用同一份数
      or (o.card->>'facts' = 'false' and exists (select 1 from opportunity_markets k where k.opportunity_id = o.id and k.relevance is not null))
      -- 搜索词因为搜不到成员重写过：按新词的同类数重写一次卡片
      or ((o.card->>'verdict_reason') || (o.card->>'money') || (o.card->>'risks') || (o.card->>'incumbent_note') || (o.card->'why_now')::text) ~ '(像|相当于|约等于|处于|大致)[^。；]{0,12}第? ?[0-9]+ ?名'
      or (o.search_terms ? 'retried' and (o.card->'terms') is distinct from o.search_terms
          and exists (select 1 from opportunity_markets k where k.opportunity_id = o.id and k.relevance is not null and k.terms = array(select jsonb_array_elements_text(o.search_terms->k.country)))))
      ${only ? sql`and o.id = any(${`{${only.join(",")}}`}::bigint[])` : sql``}
    order by m.last desc, o.id`);
  s.candidates = todo.length;
  let next = 0;
  const write = async (opp: OppRow & { prev: string | null; terms: unknown }) => {
    const { input, byCountry, hadMarket, memberIds, peerIds, quoteIds, eventIds } = await oppCardInput(ctx, opp);
    const user = JSON.stringify(input);
    // 一张卡片要综合几个 App 和三国的数据：Claude Sonnet 约 30 秒，grok-4.7-high 实测 7–10 分钟、有时更久
    let out = await ask(ctx, OppCardSchema, CARD_SYSTEM, user, 20 * 60_000);
    if (!out) { if (!ctx.stopped) s.failed++; return; }
    // 正文里有输入中找不到的数字：指出来重写一次，取找不到的少的那版
    const textsOf = (c: OppCard) => [c.title, c.verdict_reason, c.money, ...c.why_now, c.complaints, c.incumbent_note, c.risks, c.next];
    let missing = [...unknownNumbers(textsOf(out), user, byCountry), ...phraseIssues(textsOf(out))];
    if (missing.length > 0) {
      s.numRewrites++;
      const again = await ask(ctx, OppCardSchema, CARD_SYSTEM,
        `${user}\n\n你上一版的卡片：${JSON.stringify(out)}\n\n上一版正文里这些数字在输入里找不到，或者写到了别的国家头上：${missing.join("、")}。改成输入里那个国家的原数，找不到的删掉那句或改成不带数字的说法；「像第几名」「处于前几名的水平」这类规模换算、「今天不在榜」「已掉出榜」「程序按……算不拥挤」这类现状，页面标签里有，正文删掉；其余内容不变，输出完整 JSON。`, 20 * 60_000);
      const left = again ? [...unknownNumbers(textsOf(again), user, byCountry), ...phraseIssues(textsOf(again))] : missing;
      if (again && left.length < missing.length) { out = again; missing = left; }
    }
    if (missing.length > 0) { s.numLeft++; log("oppcards", `${opp.name}：正文里仍有输入中找不到的数字 ${missing.join("、")}`); }
    out.showcase = out.showcase.filter((id) => memberIds.has(id)).slice(0, 4);
    if (out.showcase.length === 0) out.showcase = [...memberIds].slice(0, 3);
    if (out.incumbent !== null && !peerIds.has(out.incumbent)) out.incumbent = null;
    out.quote_ids = out.quote_ids.filter((id) => quoteIds.has(id)).slice(0, 5);
    await ctx.db.execute(sql`
      update opportunities set card = ${JSON.stringify({ ...out, facts: hadMarket, ...(opp.terms ? { terms: opp.terms } : {}) })}::jsonb, card_version = ${OPP_CARD_VERSION}, card_events = ${`{${eventIds.join(",")}}`}::bigint[],
        card_provider = ${ctx.provider}, card_model = ${ctx.model ?? "(默认)"}, card_at = now()
      where id = ${opp.id}`);
    // 事件第一次上卡片时的结论，之后不改（复核成绩拿它检验卡片的判断）
    await ctx.db.execute(sql`update opportunity_events set first_verdict = ${out.verdict} where opportunity_id = ${opp.id} and first_verdict is null`);
    if (out.verdict === "follow" && opp.prev !== "follow") newFollow.push(out.title);
    if (out.verdict !== "skip" && (opp.prev == null || opp.prev === "skip")) fresh.push({ id: opp.id, title: out.title });
    s.written++;
    s[out.verdict]++;
    log("oppcards", `${opp.name}（${memberIds.size} 个 App）：[${out.verdict}] ${out.title}（调用 ${ctx.calls}）`);
  };
  const worker = async () => { while (!ctx.stopped && next < todo.length) await write(todo[next++]!); };
  await Promise.all(Array.from({ length: Math.min(ctx.concurrency, todo.length) }, worker));
  await recordStep(ctx, "oppcards", started, s, ctx.stopped ? "partial" : "ok");
  return { ...s, newFollow, fresh };
}
