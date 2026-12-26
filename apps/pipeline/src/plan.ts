/** 采集分几个阶段、今天还差哪些 */
import { sql } from "@app-radar/shared/orm";
import type { Ctx } from "./context.ts";

/** 按这个顺序跑。store 在 reviews 之前：它的请求少，评论阶段超时也不会挤掉它 */
export const STAGES = ["charts", "apps", "store", "reviews"] as const;
export type Stage = (typeof STAGES)[number];

/** 这些国家今天还没做完的阶段。榜单按张数看，缺一张就重抓；其余看今天有没有跑成（评论有零星失败也算跑成，明天会接着抓） */
export async function unfinished(ctx: Ctx): Promise<Stage[]> {
  const cc = `{${ctx.countries.join(",")}}`;
  const [r] = await ctx.db!.execute<{ lists: number; done: string[] }>(sql`
    select (select count(*)::int from chart_snapshots where snapshot_date = ${ctx.date} and country = any(${cc}::text[]) and genre_id = any(${`{${ctx.genres.join(",")}}`}::int[])) lists,
      array(select distinct stage from job_runs where stats->>'date' = ${ctx.date} and (stats->>'full')::boolean and stats->'countries' @> to_jsonb(${cc}::text[])
              and (status = 'ok' or (stage = 'reviews' and status = 'partial'))) done`);
  return stagesLeft(r!.lists >= ctx.countries.length * ctx.genres.length * ctx.charts.length, r!.done);
}

/** 榜单重抓了，新露面的 App 要跟着补详情 */
export const stagesLeft = (charted: boolean, done: string[]): Stage[] =>
  STAGES.filter((s) => (s === "charts" ? !charted : !done.includes(s) || (s === "apps" && !charted)));
