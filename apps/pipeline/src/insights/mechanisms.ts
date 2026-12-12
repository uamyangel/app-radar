/**
 * 机制（调 AI，用写卡片的 Claude Sonnet）：跨机会卡片归纳出能搬到别的场景的做法。
 * 卡片回答「这个市场在发生什么」；连续创业者更值钱的是「这个做法能不能搬到我熟悉的场景」，单张卡片看不出来。
 * 每条机制至少要有两个不同场景的机会支持，并写出它有多少是筛选方式造成的（付费新品按付费榜选，买断天然就多）。
 * 整批重建：没有过、上一批超过 7 天，或者之后又多了 8 张以上值得看 / 观察的卡片。
 */
import { mechanisms } from "@app-radar/shared";
import { sql } from "@app-radar/shared/orm";
import { z } from "zod";
import { KIND_ZH, type EventKind } from "./events.ts";
import { ask, log, recordStep, type RunCtx } from "./runner.ts";

const REBUILD_DAYS = 7;
const REBUILD_NEW_CARDS = 8;

const Out = z.object({
  mechanisms: z.array(z.object({
    name: z.string().min(2).transform((t) => t.trim().slice(0, 24)),
    summary: z.string().min(10).transform((t) => t.trim()),
    borrow: z.string().catch("").transform((t) => t.trim()),
    bias: z.string().catch("").transform((t) => t.trim()),
    opportunity_ids: z.array(z.coerce.number()).catch([]),
  })).min(1),
});

const SYSTEM = `你是老板的幕僚。老板是连续创业者兼产品经理，在找自己能做的 App。输入是最近在应用市场冒头的机会卡片，每张有：编号、名称、结论（值得看 / 观察）、标题、判断、钱、为什么是现在、事件类型、国家。

任务：跨卡片找出「机制」——能从一个场景搬到别的场景的做法，不是某个市场本身。机制可以是：
- 产品形态（把枯燥的记录做成收集、养成）
- 新入口或新硬件能力（Apple Watch、锁屏和控制键、小组件）
- 收钱方式（一次买断、按条付费、季节性单品）
- 人群或圈层（粉丝、考生、某种爱好者）
- 依附别人（给热门硬件、平台或内容做配套）
- 获客和时机（节日、新品发布、新政策带来的需求）

要求：
- 每条机制至少要有 2 个机会支持，而且来自不同场景；只在一个场景里出现的是那个市场的事，不算机制
- 5–10 条，按对老板的价值排：支持的机会越多、越容易搬、越不靠大公司资源越靠前
- name：12 字以内，写做法本身
- summary：2–3 句。做法是什么；在这些机会里怎么体现（点名 App 或场景）；为什么现在有效
- borrow：1–2 句。搬到老板正在做的产品（owner.project）或输入里另一个值得看的场景，写成两周内能验证的一件事：具体做什么，看什么结果。owner.project 还没上线、没有用户数据，所以写上线前就能做的验证（例：「做一个两人互拍时把取景同步给对方的原型，找 5 对朋友试拍，看几对愿意第二次用」），不写分享率、留存这类上线后才有的数；owner.watch_notes 里竞品已经做了的，点名是哪家做了、x-camera 要怎么不一样。写不出这么具体的就留空字符串，不要写「做一个……的 App」这种泛泛的方向
- bias：1 句。这条规律有多少可能是我们的筛选方式造成的。筛选方式：付费新品 = 上架 4 个月内、稳定占住本品类付费榜前 10 或畅销榜前 50，天然偏向买断和个人开发者；起量 = 在本品类畅销榜上、评分增速领先，天然偏向订阅和会主动求评分的 App。确实和筛选无关就写「和筛选方式无关」
- opportunity_ids：支持这条机制的机会编号（数字），只用输入里的编号
- 只依据输入，不编造；简体中文；不写「建议」「我们」「切口」

只输出 JSON：{"mechanisms":[{"name":"","summary":"","borrow":"","bias":"","opportunity_ids":[1,2]}]}`;

/** 要不要重建：force 时总是重建 */
export async function mechanismsDue(db: RunCtx["db"]): Promise<boolean> {
  const [x] = await db.execute<{ last: string | null; fresh: number; cards: number }>(sql`
    with b as (select max(created_at) at, max(built_on) d from mechanisms)
    select b.d::text last,
      (select count(*) from opportunities where card->>'verdict' in ('follow', 'watch') and (b.at is null or card_at > b.at))::int fresh,
      (select count(*) from opportunities where card->>'verdict' in ('follow', 'watch'))::int cards
    from b`);
  if (!x || x.cards < 10) return false;
  if (!x.last) return true;
  const age = (Date.now() - Date.parse(`${x.last}T00:00:00Z`)) / 86_400_000;
  return age >= REBUILD_DAYS || x.fresh >= REBUILD_NEW_CARDS;
}

export async function runMechanisms(ctx: RunCtx, opts: { force?: boolean } = {}) {
  const started = new Date();
  if (!opts.force && !(await mechanismsDue(ctx.db))) { log("mechanisms", "不需要重建"); return null; }
  const cards = await ctx.db.execute<{ id: number; name: string; card: Record<string, unknown>; kinds: EventKind[]; countries: string[] }>(sql`
    select o.id::float8 id, o.name, o.card,
      (select array_agg(distinct kind) from opportunity_events where opportunity_id = o.id) kinds,
      (select array_agg(distinct country) from opportunity_events where opportunity_id = o.id) countries
    -- 来源只用你做得了的：不做的领域、小团队难做的（网络效应、版权、硬件）不进，免得归纳出搬不过来的做法
    from opportunities o where o.card->>'verdict' in ('follow', 'watch') and o.merged_into is null
      and o.fit->>'noGo' is null and o.fit->>'team' is null order by o.id`);
  // 竞品已经在做什么：商店副标题和最近一次更新说明（每个竞品取一个国家，美国优先）
  const watchIds = ctx.cfg.watch.filter((w) => w.rival).map((w) => w.id);
  const watchNotes = watchIds.length ? await ctx.db.execute<{ name: string; subtitle: string | null; notes: string | null }>(sql`
    select distinct on (app_id) name, subtitle, left(release_notes, 240) notes from apps
    where app_id = any(${`{${watchIds.join(",")}}`}::bigint[]) order by app_id, (country = 'us') desc, (country = 'cn') desc`) : [];
  const input = {
    owner: { project: ctx.cfg.insights.owner.project, watch_notes: watchNotes },
    cards: cards.map((c) => ({
      id: c.id, name: c.name, verdict: c.card.verdict === "follow" ? "值得看" : "观察", title: c.card.title, reason: c.card.verdict_reason,
      money: c.card.money, why_now: c.card.why_now, events: (c.kinds ?? []).map((k) => KIND_ZH[k]), countries: c.countries,
    })),
  };
  const out = await ask(ctx, Out, SYSTEM, JSON.stringify(input), 20 * 60_000);
  if (!out) {
    await recordStep(ctx, "mechanisms", started, { cards: cards.length, built: 0 }, ctx.stopped ? "partial" : "failed");
    return null;
  }
  const known = new Set(cards.map((c) => c.id));
  const kept = out.mechanisms
    .map((m) => ({ ...m, opportunity_ids: [...new Set(m.opportunity_ids.filter((id) => known.has(id)))] }))
    .filter((m) => m.opportunity_ids.length >= 2)
    .slice(0, 12);
  const [today] = await ctx.db.execute<{ d: string }>(sql`select (now() at time zone 'Asia/Shanghai')::date::text d`);
  const now = new Date();
  await ctx.db.transaction(async (tx) => {
    await tx.delete(mechanisms);
    if (kept.length) {
      await tx.insert(mechanisms).values(kept.map((m, i) => ({
        builtOn: today!.d, rank: i + 1, name: m.name, summary: m.summary, borrow: m.borrow, bias: m.bias || null,
        opportunityIds: m.opportunity_ids, provider: ctx.provider, model: ctx.model ?? "(默认)", createdAt: now,
      })));
    }
  });
  for (const m of kept) log("mechanisms", `${m.name}（${m.opportunity_ids.length} 个机会）`);
  await recordStep(ctx, "mechanisms", started, { cards: cards.length, built: kept.length, dropped: out.mechanisms.length - kept.length }, "ok");
  return kept.length;
}
