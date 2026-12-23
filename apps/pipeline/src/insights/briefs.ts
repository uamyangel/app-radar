/**
 * 赛道简报（docs/market-method.md 第 6 节）：给排在前面的赛道写判断材料。数字页面上每天更新，简报只写数字背后的原因。
 * 写法沿用 2026-12-06 定稿的机会卡片：结论先行、每句有信息量、引评论原话、不替老板想做什么。
 * 重写条件：写法版本变了；赚得最多的 5 个新人换了 2 个以上；写了超过 45 天。
 */
import { marketBriefs } from "@app-radar/shared";
import { baits, type Brief, type MarketApp, type MarketData } from "@app-radar/shared/markets";
import { ladder, PERIOD_ZH, type IapItem, type Period } from "@app-radar/shared/price";
import { sql } from "@app-radar/shared/orm";
import { z } from "zod";
import { unknownNumbers } from "./opps.ts";
import { ask, log, recordStep, type RunCtx } from "./runner.ts";

export const BRIEF_VERSION = "market-brief-v2";
const OLD = 7, NEW = 10, BAIT = 3, MAX_AGE_DAYS = 45;

const Out = z.object({
  headline: z.string().min(8), payer: z.string().min(4),
  newcomers: z.array(z.object({ id: z.coerce.number(), angle: z.string().min(4) })),
  gap: z.array(z.object({ text: z.string().min(4), quotes: z.array(z.object({ id: z.coerce.string(), zh: z.string().nullish() })).catch([]) })).transform((x) => x.slice(0, 4)),
  pricing: z.string().catch(""), risks: z.array(z.string()).transform((x) => x.slice(0, 3)), check: z.string(),
});

const SYSTEM = `你是老板的幕僚。老板连续做过几家公司，现在自己做 App，在找下一个能做的赛道。他打开这个赛道的页面，先看你写的一句话，再决定要不要往下看。页面上已经有每个国家的收入、每个 App 的收入和名次、价格图、截图，你不用复述；你要写的是数字背后的原因：钱为什么在这些人手里，新人为什么进得来。

输入：赛道（market）、老产品（old：赚得最多的）、新人（new：一年内上架、已经在赚钱的小团队 App，只列收入最高的几个；new_total 是一共有多少个）、扣费投诉集中的新 App（bait：近 4 个月两成以上评论在骂扣费、骗人，页面上单独列，不算进新人），每个 App 有简介、价格、各国月收入的量级；评论（reviews，注明 App、国家、星级）。

只输出 JSON（简体中文）：
{
  "headline": "一句话，40 字以内：这个赛道最值得知道的一件事，多半是新人为什么进得来，或者为什么进不来。例：「老相机卖滤镜数量，新人每个只卖一种胶片味道，照样有人买断」「搜家人定位的人都很急，新 App 靠这份急收周费」「四个新人做的是同一件事：把菜谱视频变成购物清单」。几十个赛道的这句话会排成一列，不要写成「大头在某某手里，新人靠某某挤进来」这种谁都能套的句式",
  "payer": "谁在付钱、在什么时刻付、付了换来什么。1–2 句，写具体的人和场景，不写「有需求的用户」",
  "newcomers": [{"id": 新人的 id, "angle": "它和老产品不一样的那一点，30 字左右：做窄了什么、换了什么人群、省了哪一步、怎么收钱。看不出不一样，就直说「和老产品没有明显差别」"}],
  "gap": [2–4 条，{"text": "老产品或新人的用户反复抱怨的一件事，写清是哪几个 App。只写做得不好、缺了什么，收费抱怨只有特别集中时才写", "quotes": [1–2 条最能说明这件事的评论，{"id": "评论 id", "zh": "原文不是中文时，译成通顺的中文，不增不减；原文是中文就给 null"}]}],
  "pricing": "收费方式里值得注意的差别：谁敢收贵的、新人比老产品便宜还是贵、按周收还是买断。1–2 句",
  "risks": ["1–3 条这个赛道特有的风险：门槛在哪、可能是买量堆出来的、苹果或大模型自带了、节日性、要什么小团队没有的资源。写依据"],
  "check": "动手前最该先弄清的一件事，以及怎么弄清。一句话"
}

写法要求：
- 每句都要有信息量。换一个赛道也成立的话一律删掉（「竞争激烈」「需求真实」「体验很重要」）。
- 用完整、通顺的句子，像当面讲给人听；不要电报体，不要堆名词，不要用「不是……而是……」。
- 不写收入金额、名次、评分数、涨跌：页面上每天更新，写进来第二天就对不上。可以写价格和上架多久。
- new 里的每个 App 都要写 angle（bait 里的不写），从简介和评论里看它具体做了什么，不照抄它的宣传语。
- bait 不为空，或几个新人名字、描述几乎一样，在 risks 里直说这个赛道有人靠投放和诱导订阅赚钱，写清是哪几个；它们占大头时写进 headline。
- new_total 比 new 里的多时，不能写成「新人都……」「五个新人都……」，要写明说的是收入最高的几个。
- 读者看不到这份输入，正文里不提「输入里」「资料里」「没有数据」。查不到的事就不写；真要紧的，写成事实（「商店页没标价」「评论里没人提到收费」）。
- 不替老板出主意：不写「可以做」「建议」「机会在于」「切入点」。
- 只依据输入；你确知的平台背景可以写，但要以「背景：」开头。引用的数字必须是输入里的原数。id 只能用输入里出现过的，正文里不出现 id。
- 汉字和数字、字母之间不加空格。`;

const freshOf = (d: MarketData): MarketApp[] => d.apps.filter((a) => a.indie && !baits(a.reviews));
const lv = (n: number) => (n >= 1e6 ? "百万美元级" : n >= 1e5 ? "十万美元级" : n >= 1e4 ? "万美元级" : "千美元级");

/** 要写的赛道：第二名新人赚得最多的在前，关注的一定写，不做的不写 */
export const briefTargets = (limit: number) => sql`
  with r as (
    select s.market_id::float8 id, m.name, m.description, s.data, k.mark, b.version, b.basis, b.created_at,
           row_number() over (order by (k.mark = 'follow') desc nulls last, coalesce((s.data->'total'->'newTop'->>1)::float8, 0) desc) rn
    from market_stats s join markets m on m.id = s.market_id left join market_marks k on k.market_id = m.id left join market_briefs b on b.market_id = m.id
    where m.kind = 'consumer' and m.merged_into is null and coalesce(k.mark, '') <> 'drop' and coalesce((s.data->'total'->>'newEarn')::int, 0) >= 1)
  select * from r where rn <= ${limit} order by rn`;

type Target = { id: number; name: string; description: string | null; data: MarketData; version: string | null; basis: { fresh: number[] } | null; created_at: string | Date | null };
export function needsBrief(t: Pick<Target, "data" | "version" | "basis" | "created_at">): boolean {
  if (t.version !== BRIEF_VERSION || !t.basis) return true;
  const top = freshOf(t.data).slice(0, 5).map((a) => a.id);
  return top.filter((id) => !t.basis!.fresh.includes(id)).length >= 2 || Date.now() - new Date(t.created_at!).getTime() > MAX_AGE_DAYS * 86_400_000;
}

export async function runBriefs(ctx: RunCtx, opts: { markets: number; only?: number[] }) {
  const started = new Date();
  const all = await ctx.db.execute<Target>(briefTargets(opts.only ? 100_000 : opts.markets));
  const todo = all.filter((t) => (opts.only ? opts.only.includes(t.id) : needsBrief(t)));
  const s = { targets: all.length, todo: todo.length, written: 0, failed: 0 };
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(ctx.concurrency, Math.max(1, todo.length)) }, async () => {
    while (!ctx.stopped && next < todo.length) {
      const t = todo[next++]!;
      const b = await write(ctx, t);
      if (b) s.written++; else if (!ctx.stopped) s.failed++;
      if (b) log("briefs", `${s.written}/${todo.length} ${t.name}：${b.headline}`);
    }
  }));
  await recordStep(ctx, "briefs", started, s, ctx.stopped ? "partial" : "ok");
  return s;
}

async function write(ctx: RunCtx, t: Target): Promise<Brief | null> {
  const old = t.data.apps.filter((a) => !a.indie).slice(0, OLD), fresh = freshOf(t.data).slice(0, NEW), bait = t.data.apps.filter((a) => a.indie && baits(a.reviews)).slice(0, BAIT);
  const ids = [...old, ...fresh, ...bait].map((a) => a.id);
  const arr = sql`${`{${ids.join(",")}}`}::bigint[]`;
  const info = await ctx.db.execute<{ id: number; cc: string; subtitle: string | null; about: string | null; iap: IapItem[] | null; price: number | null; currency: string | null }>(sql`
    select app_id::float8 id, country cc, subtitle, left(description, 700) about, iap, price::float8 price, currency from apps where app_id = any(${arr})`);
  // 每个 App 近半年的评论：低分的给老产品多一点，新人好坏都要；太短的没内容，太长的截断
  const reviews = await ctx.db.execute<{ id: string; app: number; cc: string; stars: number; text: string }>(sql`
    select id, app, cc, stars, text from (
      select r.review_id id, r.app_id::float8 app, r.country cc, r.rating::int stars, left(trim(concat_ws(' ', r.title, r.content)), 260) "text",
             row_number() over (partition by r.app_id, (r.rating <= 3) order by (length(r.content) between 40 and 500) desc, r.reviewed_at desc) rn
      from reviews r where r.app_id = any(${arr}) and r.reviewed_at > now() - interval '200 days' and length(r.content) >= 15) x
    where rn <= case when stars <= 3 then 5 else 2 end`);
  const row = (a: MarketData["apps"][number]) => {
    const cc = Object.entries(a.usd).sort((x, y) => y[1] - x[1])[0]?.[0];
    const mine = info.filter((i) => i.id === a.id), i = mine.find((x) => x.cc === cc) ?? mine[0], store = mine.find((x) => x.cc === cc && x.iap?.length) ?? mine.find((x) => x.iap?.length);
    const l = ladder(store?.iap);
    const priced = (Object.keys(l) as Period[]).map((p) => `${PERIOD_ZH[p]} ${l[p]!.text}`);
    return {
      id: a.id, name: a.name, subtitle: i?.subtitle ?? undefined, released: a.released, income: Object.fromEntries(Object.entries(a.usd).map(([k, v]) => [k, lv(v)])),
      price: i?.price ? `下载 ${i.price} ${i.currency}` : priced.length ? priced.join("，") : store?.iap?.length ? `内购 ${store.iap.slice(0, 4).map((x) => `${x.name} ${x.priceText}`).join("，")}` : "商店页没有价格",
      price_country: i?.price ? i.cc : store?.cc, about: i?.about,
    };
  };
  const user = JSON.stringify({
    today: new Date().toISOString().slice(0, 10), market: { name: t.name, scope: t.description },
    old: old.map(row), new_total: t.data.total.newEarn, new: fresh.map(row), bait: bait.map((a) => ({ ...row(a), complaints: `近 4 个月 ${a.reviews!.n} 条评论，${a.reviews!.charged} 条说被扣费或被骗` })),
    reviews: reviews.map((r) => ({ id: r.id, app: t.data.apps.find((a) => a.id === r.app)?.name, country: r.cc, stars: r.stars, text: r.text })),
  });
  const texts = (o: z.infer<typeof Out>) => [o.headline, o.payer, o.pricing, o.check, ...o.risks, ...o.gap.map((g) => g.text), ...o.newcomers.map((n) => n.angle)];
  const issues = (o: z.infer<typeof Out>) => {
    const bad = unknownNumbers(texts(o), user).map((n) => `输入里没有的数字 ${n}`);
    for (const w of ["可以做", "建议", "切入点", "机会在于", "竞争激烈"]) if (texts(o).some((x) => x.includes(w))) bad.push(`用了「${w}」`);
    if (texts(o).some((x) => /不是[^，。]{1,20}[，,]?而是/.test(x))) bad.push("用了「不是……而是……」");
    if (texts(o).some((x) => /(输入|资料|材料)(里|中|的)|(没有|缺少)[^，。]{0,6}数据/.test(x))) bad.push("提到了「输入里」「资料里」或「没有数据」，读者看不到输入，查不到的就不写");
    if (texts(o).some((x) => /(百万|十万|万|千)美元级/.test(x))) bad.push("写了收入量级，页面上已经有");
    const missing = fresh.filter((a) => !o.newcomers.some((n) => n.id === a.id));
    if (missing.length) bad.push(`漏写了新人：${missing.map((a) => a.name).join("、")}`);
    return bad;
  };
  let out = await ask(ctx, Out, SYSTEM, user, 10 * 60_000);
  if (!out) return null;
  const bad = issues(out);
  if (bad.length) {
    const again = await ask(ctx, Out, SYSTEM, `${user}\n\n你上一版有这些问题，改掉后重新输出完整 JSON：${bad.join("；")}\n上一版：${JSON.stringify(out)}`, 10 * 60_000);
    if (again && issues(again).length <= bad.length) out = again;
  }
  const known = new Set(reviews.map((r) => r.id));
  const brief: Brief = {
    ...out,
    newcomers: out.newcomers.filter((n) => fresh.some((a) => a.id === n.id)),
    gap: out.gap.map((g) => ({ ...g, quotes: g.quotes.filter((q) => known.has(q.id)).slice(0, 2) })),
  };
  const v = { version: BRIEF_VERSION, brief, basis: { fresh: freshOf(t.data).slice(0, 5).map((a) => a.id) }, provider: ctx.provider, model: ctx.model ?? "默认", createdAt: new Date() };
  await ctx.db.insert(marketBriefs).values({ marketId: t.id, ...v }).onConflictDoUpdate({ target: marketBriefs.marketId, set: v });
  return brief;
}
