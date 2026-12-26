/** 评论阶段抓哪些 App、哪些要回填；以及手工开发者名单的同步 */
import { developers, GAMES_GENRE_ID, type Country } from "@app-radar/shared";
import { loadDevelopers, type DeveloperType } from "@app-radar/shared/config";
import { and, eq, notInArray, sql } from "@app-radar/shared/orm";
import { log, type Ctx } from "../context.ts";

/** 每个国家各榜前 topN 的 App，按在各榜里的最好名次排好序；游戏由调用方排除 */
export function rankedScope(snaps: { country: Country; appIds: number[] }[], topN: number): Map<Country, number[]> {
  const best = new Map<Country, Map<number, number>>();
  for (const x of snaps) {
    const b = best.get(x.country) ?? new Map<number, number>();
    x.appIds.slice(0, topN).forEach((id, rank) => b.set(id, Math.min(rank, b.get(id) ?? Infinity)));
    best.set(x.country, b);
  }
  return new Map([...best].map(([cc, b]) => [cc, [...b].sort((p, q) => p[1] - q[1]).map(([id]) => id)]));
}

/**
 * 评论阶段一个国家的采集顺序：追踪名单在最前（不受名次限制，时间不够时最后才被截掉），再按名次；
 * 其余在榜的 App 是长尾（追踪名单里的不算长尾，每天都抓）。
 */
export function reviewLists(watched: number[], ranked: number[], onChart: number[], onRotation: (id: number) => boolean) {
  const daily = [...new Set([...watched, ...ranked])];
  const dailySet = new Set(daily);
  const tail = [...new Set(onChart)].filter((id) => !dailySet.has(id) && onRotation(id));
  return { daily, tail };
}

/** 长尾轮转：App 按 ID 分成 N 组，每天轮到一组（同一个 App 每 N 天采一次） */
export function onRotation(appId: number, date: string, days: number): boolean {
  const dayNo = Math.floor(Date.parse(`${date}T00:00:00Z`) / 86_400_000);
  return appId % days === dayNo % days;
}

export type AppFilter = { genre: number | null; devType: DeveloperType };
/** 游戏不抓；backfill 的第一次进入范围时回填，其余的只抓最新 */
export function decide(f: AppFilter, backfillGenres: Set<number>): "game" | "backfill" | "latest" {
  if (f.genre === GAMES_GENRE_ID) return "game";
  return (f.genre === null || backfillGenres.has(f.genre)) && (f.devType === "major" || f.devType === "normal") ? "backfill" : "latest";
}

/** 查一批 App 的主品类和开发者类型（不在名单里的开发者按 normal） */
export async function appFilters(ctx: Ctx, cc: Country, appIds: number[]): Promise<Map<number, AppFilter>> {
  if (!ctx.db) return new Map(appIds.map((id) => [id, { genre: ctx.mem.appGenres?.get(`${cc}:${id}`) ?? null, devType: "normal" }]));
  const rows = await ctx.db.execute<{ app_id: number; genre: number | null; dev_type: DeveloperType }>(sql`
    select a.app_id::float8 app_id, a.primary_genre_id genre, coalesce(d.type, 'normal') dev_type
    from apps a left join developers d on d.developer_id = a.developer_id
    where a.country = ${cc} and a.app_id = any(${pgIntArray(appIds)}::bigint[])`);
  return new Map(rows.map((r) => [r.app_id, { genre: r.genre, devType: r.dev_type }]));
}

/** 把 config/developers.yaml 同步进 developers 表（source=manual）；文件里删掉的手工条目也从表里删掉 */
export async function syncDevelopers(ctx: Ctx): Promise<void> {
  if (!ctx.db) return;
  const list = loadDevelopers(ctx.cfg.developers_file);
  const ids = [...list.keys()];
  const now = new Date();
  if (ids.length) {
    await ctx.db.insert(developers)
      .values([...list.entries()].map(([id, d]) => ({ developerId: id, name: d.name, type: d.type, source: "manual", updatedAt: now })))
      .onConflictDoUpdate({
        target: developers.developerId,
        set: { name: sql`excluded.name`, type: sql`excluded.type`, source: sql`excluded.source`, updatedAt: sql`excluded.updated_at` },
      });
  }
  await ctx.db.delete(developers).where(and(eq(developers.source, "manual"), ids.length ? notInArray(developers.developerId, ids) : undefined));
  log("reviews", `开发者名单已同步：${ids.length} 条`);
}

/** drizzle 会把 JS 数组展开成多个参数；整数 ID 数组改用 Postgres 数组字面量，作为单个参数传入（配合 ::bigint[]） */
export function pgIntArray(ids: number[]): string {
  if (!ids.every(Number.isSafeInteger)) throw new Error("pgIntArray 只接受整数");
  return `{${ids.join(",")}}`;
}
