/**
 * App 的名字和一句话说明（docs/market-method.md 第 2 节），顺便复查赛道归得对不对。
 * 商店里的全名堆满关键词，各国副标题又是各国语言，列表里既认不出是谁、也看不出做什么。这里统一成一个品牌名加一句中文。
 * 复查：归类时看的是几百个赛道的目录，这里只看一个赛道的界定，问它是不是真的属于；不属于的带着这个结论重归一次（只重归一次）。
 */
import { appMarkets } from "@app-radar/shared";
import { shortName } from "@app-radar/shared/markets";
import { sql } from "@app-radar/shared/orm";
import { z } from "zod";
import { relabel, RELABELED } from "./label.ts";
import { ask, log, recordStep, type RunCtx } from "./runner.ts";

const BATCH = 30, RETRY = 8;

const Out = z.object({
  apps: z.array(z.object({ id: z.coerce.number(), brand: z.string().nullable().catch(null), about: z.string().nullable().catch(null), fits: z.boolean().catch(true) })),
});

const SYSTEM = `你在整理一批 App Store 的 App，给做产品的人看。每个 App 给你：id、赛道（名称：界定）、各国商店里的名称和副标题、开发者、简介开头。

每个 App 写三样：
- brand：用户平时怎么叫它，就是图标下面那个名字。从商店名称里挑出品牌名，去掉堆在前后的关键词和宣传语：「VPN - Super Unlimited Proxy」→「Super Unlimited」；「共有マップでデート計画 iko」→「iko」；「手机助手-相册空间优化整理」→「手机助手」。必须是商店名称、副标题、简介或开发者名里原样出现过的写法，保留原来的大小写和空格。名称本身就是一句宣传语、找不到品牌时，看简介里它怎么称呼自己；还是没有，就用名称里最像名字的那几个字。中国、日本商店用了本地名字的，用赚钱那个国家的名字（列在最前面的）。
- about：一句中文，12–28 个字：给谁用、做什么，写出它和同类不一样的那一点。例：「按预算和常去的超市排一周晚饭」「把 iPhone 变成老式 MP3，放自己的本地歌曲」「给情侣共享位置和到家提醒」。不写「一款」「助力」「轻松」「一站式」「智能」这类空话，不写品牌名，不以句号结尾，汉字和数字、字母之间不加空格。简介看不出做什么时给 null，不要猜。
- fits：它是不是真的属于给它标的赛道。属于 = 用户会把它和这个赛道的其他 App 放在一起比较、二选一。只是沾边（赛道是胶片相机，它主要给照片加文字贴纸）写 false。拿不准写 true。

每个 App 都要出现，id 原样返回。只输出 JSON：{"apps":[{"id":123,"brand":"iko","about":"情侣在同一张地图上攒想去的店、排约会路线","fits":true}]}`;

/** 要整理的：归了类的都要（只上过免费榜的、追踪的竞品也在列表里露面），收入高的在前 */
export const undescribed = sql`select app_id from app_markets where described_at is null`;

type Row = { id: number; market: string; scope: string | null; names: { cc: string; name: string; subtitle: string | null }[]; developer: string | null; about: string | null; relabeled: boolean };
const norm = (t: string) => t.toLowerCase().replace(/\s+/g, "");

export async function runDescribe(ctx: RunCtx) {
  const started = new Date();
  const rows = await ctx.db.execute<Row>(sql`
    with t as (select x.app_id, x.market_id, x.model like ${`%${RELABELED}`} relabeled, coalesce(sum(m.usd), 0) usd from app_markets x left join app_money m on m.app_id = x.app_id where x.described_at is null group by 1, 2, 3)
    select t.app_id::float8 id, k.name market, k.description scope, t.relabeled,
           jsonb_agg(jsonb_build_object('cc', a.country, 'name', a.name, 'subtitle', a.subtitle) order by coalesce(m.usd, 0) desc, coalesce(m.usd_30, 0) desc) names,
           (array_agg(a.developer order by coalesce(m.usd, 0) desc))[1] developer,
           (array_agg(left(regexp_replace(btrim(a.description), '[[:space:]]+', ' ', 'g'), 420) order by coalesce(m.usd, 0) desc))[1] about
    from t join markets k0 on k0.id = t.market_id join markets k on k.id = coalesce(k0.merged_into, k0.id)
    join apps a on a.app_id = t.app_id left join app_money m on m.app_id = t.app_id and m.country = a.country
    group by t.app_id, k.name, k.description, t.relabeled, t.usd order by t.usd desc`);
  const batches: Row[][] = [];
  for (let i = 0; i < rows.length; i += BATCH) batches.push(rows.slice(i, i + BATCH));
  const s = { apps: rows.length, described: 0, no_brand: 0, misfits: 0 };
  log("describe", `待整理的 App：${rows.length}`);
  let next = 0, done = 0;
  const wrong = new Map<number, string>(), retry: Row[] = [], again = new Set<number>();
  await Promise.all(Array.from({ length: Math.min(ctx.concurrency, Math.max(1, batches.length)) }, async () => {
    while (!ctx.stopped && (next < batches.length || retry.length)) {
      const batch = next < batches.length ? batches[next++]! : retry.splice(0, RETRY), by = new Map(batch.map((b) => [b.id, b]));
      const out = await ask(ctx, Out, SYSTEM, JSON.stringify(batch.map((b) => ({
        id: b.id, market: `${b.market}${b.scope ? `：${b.scope}` : ""}`,
        names: [...new Set(b.names.map((n) => `${n.cc} ${n.name}${n.subtitle ? ` — ${n.subtitle}` : ""}`))], developer: b.developer, about: b.about,
      }))));
      done++;
      if (!out) continue;
      await ctx.db.transaction(async (tx) => {
        for (const o of out.apps) {
          const b = by.get(o.id);
          if (!b) continue;
          // 品牌名必须在原文里出现过，不然就是编的
          const brand = o.brand?.trim() ?? "", hay = norm([...b.names.flatMap((n) => [n.name, n.subtitle ?? ""]), b.developer ?? "", b.about ?? ""].join(" "));
          const good = brand.length >= 2 && brand.length <= 30 && hay.includes(norm(brand)) ? brand : null;
          // 名字对不上原文，多半是模型把一批里的两个 App 串了行，那一句说明也不能信：先不写，换一批再问一次；还不行就只用商店名
          if (!good && !again.has(b.id)) { again.add(b.id); retry.push(b); continue; }
          if (!good) s.no_brand++;
          s.described++;
          if (!o.fits && !b.relabeled) { s.misfits++; wrong.set(b.id, b.market); }
          await tx.execute(sql`update app_markets set brand = ${good ?? shortName(b.names[0]!.name)}, about = ${good ? o.about?.trim().replace(/[。.]$/, "") || null : null}, described_at = ${wrong.has(b.id) ? sql`null` : sql`now()`} where app_id = ${b.id}`);
        }
      });
      if (done % 5 === 0 || done >= batches.length) log("describe", `${done}/${batches.length} 批，写了 ${s.described} 个，赛道不对的 ${s.misfits} 个（调用 ${ctx.calls}）`);
    }
  }));
  // 重归没做完（额度停了）的，described_at 还空着，下次再来
  const moved = wrong.size && !ctx.stopped ? await relabel(ctx, wrong) : 0;
  if (wrong.size && !ctx.stopped) await ctx.db.execute(sql`update app_markets set described_at = now() where app_id = any(${`{${[...wrong.keys()].join(",")}}`}::bigint[])`);
  if (wrong.size) log("describe", `${wrong.size} 个重新归类，${moved} 个换了赛道`);
  await recordStep(ctx, "describe", started, { ...s, moved }, ctx.stopped ? "partial" : "ok");
}
