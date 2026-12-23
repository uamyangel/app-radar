/**
 * 开发者类型的 AI 补充判断（docs/insights-design.md 第 4.1 节）：
 * 前 300 名由 config/developers.yaml 手工定（source=manual，始终优先）；其余在 AI 分析范围内、还没分类的开发者，
 * 由 AI 批量判断（source=ai），只处理一次，之后只处理新出现的。
 */
import { developers } from "@app-radar/shared";
import { DEVELOPER_TYPES } from "@app-radar/shared/config";
import { sql } from "@app-radar/shared/orm";
import { z } from "zod";
import { pgIntArray } from "../stages/scope.ts";
import { ask, log, recordStep, type RunCtx } from "./runner.ts";

const BATCH = 150;
const Out = z.object({
  devs: z.array(z.object({
    id: z.coerce.number(),
    type: z.string().transform((t) => ((DEVELOPER_TYPES as readonly string[]).includes(t) ? t : "normal")),
  })),
});

const SYSTEM = `你在给 App Store 的开发者分类，用来判断他们的 App 里有没有个人开发者能切入的机会。给你开发者名称和他们的代表 App，每个开发者选一类：
- platform：大型科技平台或其子公司（如 Google、腾讯、字节、阿里、微软、亚马逊、Meta、百度、LINE、乐天）
- brand：非软件公司的自家服务 App，用户用它是因为这家公司的业务（银行、保险、券商、支付、零售、餐饮、航空、酒店、出行、物流、运营商、政府机构、医院、学校、招聘平台、车企、家电设备配套）
- content：靠版权内容或者人与人的网络撑起来的平台（流媒体、短剧、新闻媒体、社交、交友、直播、UGC 社区、出版社的内容 App、游戏公司）。内容由模型现场生成的不算：AI 聊天陪伴、AI 互动故事、AI 生成图片视频音乐，小团队也能做，选 normal
- major：大公司的单个产品（有名的大型 App 公司，但产品本身是工具，如 Duolingo、Canva、MyFitnessPal），以及拿过千万美元以上融资的创业公司（如 PixVerse、LiblibAI）
- normal：个人开发者、小团队、工具类工作室、普通软件公司（拿不准时选这个）

判断依据是「用户的需求能不能被一个独立开发者的同类产品满足」：银行 App 的用户要的是这家银行的服务，所以是 brand；记账 App 不管谁做都行，所以是 normal。
每个开发者都要返回，id 原样返回。只输出 JSON：{"devs":[{"id":123,"type":"normal"}]}`;

export async function runDevs(ctx: RunCtx) {
  const started = new Date();
  const s = { classified: 0, batches: 0, by_type: {} as Record<string, number> };
  const include = pgIntArray(ctx.genres ?? ctx.cfg.genres.filter((g) => g > 0));
  for (;;) {
    if (ctx.stopped) break;
    // 有近期评论或者能赚到钱的新 App（算不算新人要看开发者类型）、还没分类的开发者；评分多的先做（更可能是品牌）
    const rows = await ctx.db.execute<{ id: number; name: string; apps: string }>(sql`
      select a.developer_id::float8 id, max(a.developer) name,
             string_agg(distinct left(a.name, 40), ' / ') filter (where a.name is not null) apps
      from apps a
      left join developers d on d.developer_id = a.developer_id
      where d.developer_id is null and a.developer_id is not null
        and a.primary_genre_id = any(${include}::int[])
        and (exists (select 1 from reviews r where r.app_id = a.app_id and r.country = a.country and r.reviewed_at > now() - interval '90 days')
          or exists (select 1 from app_money m where m.app_id = a.app_id and m.newcomer and m.usd >= 500))
      group by a.developer_id
      order by max(a.rating_count) desc nulls last
      limit ${BATCH}`);
    if (rows.length === 0) break;
    const out = await ask(ctx, Out, SYSTEM, rows.map((r) => `#${r.id} ${r.name}｜${(r.apps ?? "").split(" / ").slice(0, 3).join(" / ")}`).join("\n"));
    s.batches++;
    if (!out) break;
    const want = new Map(rows.map((r) => [r.id, r]));
    const got = out.devs.filter((d) => want.has(d.id));
    // 模型漏掉的按 normal 记，避免反复取到同一批；手工分类（manual）不覆盖
    const map = new Map(got.map((d) => [d.id, d.type]));
    const now = new Date();
    await ctx.db.insert(developers)
      .values(rows.map((r) => ({ developerId: r.id, name: r.name, type: map.get(r.id) ?? "normal", source: "ai", updatedAt: now })))
      .onConflictDoNothing();
    for (const r of rows) { const t = map.get(r.id) ?? "normal"; s.by_type[t] = (s.by_type[t] ?? 0) + 1; }
    s.classified += rows.length;
    log("devs", `已分类 ${s.classified} 个开发者：${Object.entries(s.by_type).map(([k, v]) => `${k} ${v}`).join("、")}（调用 ${ctx.calls}）`);
  }
  await recordStep(ctx, "devs", started, s, ctx.stopped ? "partial" : "ok");
  return s;
}

const MAKERS_BATCH = 40;
/** 中文个人账号固定写成「名 姓」，不用问模型 */
const ZH_NAME = /^[\u4e00-\u9fff]{1,3} [\u4e00-\u9fff]{1,2}$/;
/** 每月赚到这个数的新人才核对：再小的，谁做的都不影响判断 */
const MAKERS_MIN = 500;
const Makers = z.object({ devs: z.array(z.object({ id: z.coerce.number(), person: z.boolean(), backed: z.boolean(), why: z.string().nullish() })) });
const MAKERS_SYSTEM = `你在核对 App Store 上新 App 的开发者。读者是一个人做 App 的独立开发者，他要知道：这个新 App 是个人做成的，还是背后有大公司、大钱。
每个开发者给两个判断：
- person：开发者名是不是一个人的姓名。苹果的个人账号必须显示本人姓名，中文常写成「名 姓」（「伟 强」「秋芳 曹」），英文、日文、土耳其文等是名加姓（「Kota Suzuki」「okan oguz」）。带 Inc、LLC、Ltd、GmbH、有限公司、株式会社、Studio、Labs、Apps、Tech、Software 等字样，或者明显是品牌、团队名、网名的，都是 false。每个名字单独看，「SHU-CHIH LIN」「Seokyong Kim」这样的也是人名。
- backed：你确知这个产品或开发者属于大公司、上市公司，或者拿过合计千万美元以上的融资（包括它的主品牌：「PixVerse Lite」属于 PixVerse，「LibTV」属于 LiblibAI）。开发者名常是海外壳公司，要连 App 的名字和它做什么一起看。只凭名字像大牌、蹭名字的不算（一家无关的小公司叫「某某妙记」是蹭名字，backed 是 false）。没有把握就是 false。
- why：backed 是 true 时，写属于哪家、你知道的融资或母公司，20 字以内；否则 null。
每个都要返回，id 原样返回。只输出 JSON：{"devs":[{"id":123,"person":false,"backed":true,"why":"爱诗科技，融资过亿美元"}]}`;

/** 新人的开发者：是不是个人账号，背后有没有大公司、大额融资。有的改成 major，不再算新人。手工定过类型的不改 */
export async function runMakers(ctx: RunCtx): Promise<number> {
  const started = new Date(), s = { checked: 0, person: 0, backed: 0 };
  const rows = await ctx.db.execute<{ id: number; name: string; apps: string }>(sql`
    select a.developer_id::float8 id, max(a.developer) name, string_agg(distinct coalesce(x.brand, left(a.name, 40)) || coalesce('（' || x.about || '）', ''), ' / ') apps
    from app_money m join apps a on a.app_id = m.app_id and a.country = m.country left join app_markets x on x.app_id = m.app_id join developers d on d.developer_id = a.developer_id
    where m.newcomer and m.usd >= ${MAKERS_MIN} and d.person is null group by 1 order by max(m.usd) desc`);
  const batches: (typeof rows[number])[][] = [];
  for (let i = 0; i < rows.length; i += MAKERS_BATCH) batches.push(rows.slice(i, i + MAKERS_BATCH));
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(ctx.concurrency, Math.max(1, batches.length)) }, async () => {
    while (!ctx.stopped && next < batches.length) {
      const b = batches[next++]!, out = await ask(ctx, Makers, MAKERS_SYSTEM, b.map((r) => `#${r.id} ${r.name}｜${r.apps.slice(0, 200)}`).join("\n"), 5 * 60_000);
      if (!out) continue;
      for (const r of b) {
        const v = out.devs.find((d) => d.id === r.id);
        if (!v) continue;
        const person = v.person || ZH_NAME.test(r.name.trim()), backed = v.backed && !person;
        await ctx.db.execute(sql`update developers set person = ${person}, type = case when ${backed} and source <> 'manual' and type = 'normal' then 'major' else type end, updated_at = now() where developer_id = ${r.id}`);
        s.checked++; s.person += Number(person); s.backed += Number(backed);
        if (backed) log("makers", `${r.name}（${r.apps.slice(0, 60)}）：${v.why ?? ""}`);
      }
      log("makers", `${s.checked}/${rows.length}：个人账号 ${s.person} 个，有大公司或大额融资的 ${s.backed} 个`);
    }
  }));
  await recordStep(ctx, "makers", started, s, ctx.stopped ? "partial" : "ok");
  return s.backed;
}
