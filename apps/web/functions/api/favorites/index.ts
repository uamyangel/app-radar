import { favorites } from "@app-radar/shared";
import { eq, sql } from "@app-radar/shared/orm";
import { z } from "zod";
import { api, AppId, Country } from "../../_lib/api.ts";
import { feedbackDbFor, type Env } from "../../_lib/db.ts";
import type { FavoriteReviewRow, FavoriteRow, FavoritesResp } from "../../_lib/types.ts";
import { accessEmail, crossOrigin } from "../../_lib/write.ts";

/** 时间统一输出成 UTC 的 ISO 字符串，和其他接口一致（直接查出来的格式随数据库时区变） */
const iso = (col: ReturnType<typeof sql>) => sql`to_char(${col} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;

/** 收藏的 App 和评论，最近收藏的在前 */
export const onRequestGet = api(z.object({}), async (_q, db): Promise<FavoritesResp> => {
  const rows = await db.execute<FavoriteRow>(sql`
    select f.app_id::float8 "appId", coalesce(a.country, f.country) country, f.note, ${iso(sql`f.created_at`)} "createdAt", coalesce(am.brand, a.name) "name", a.developer, a.icon_url "iconUrl",
      coalesce(am.about, a.subtitle, nullif(left(regexp_replace(split_part(btrim(a.description), chr(10), 1), '[[:space:]]+', ' ', 'g'), 90), '')) subtitle,
      m.usd, m.prev, m.week, m.last, (select json_build_object('id', k.id, 'name', k.name) from app_markets x join markets k on k.id = x.market_id where x.app_id = f.app_id and k.kind not in ('company', 'other')) market
    from favorites f
    left join lateral (select * from apps where app_id = f.app_id order by (country = f.country) desc limit 1) a on true
    left join app_markets am on am.app_id = f.app_id
    left join lateral (select sum(usd)::float8 usd, sum(usd_prev)::float8 prev, sum((select avg(x) filter (where x >= 0) from unnest(series[22:28]) x))::float8 week, max(last_on)::text last from app_money where app_id = f.app_id) m on true
    order by f.created_at desc`);
  const reviews = await db.execute<FavoriteReviewRow>(sql`
    select f.review_id "reviewId", f.note, ${iso(sql`f.created_at`)} "createdAt",
      r.app_id::float8 "appId", r.country, a.name "appName", a.icon_url "iconUrl",
      r.rating, r.title, r.content, ${iso(sql`r.reviewed_at`)} "reviewedAt", r.lang
    from favorite_reviews f
    join reviews r on r.review_id = f.review_id
    left join apps a on a.app_id = r.app_id and a.country = r.country
    order by f.created_at desc`);
  return { rows: [...rows], reviews: [...reviews] };
}, { cache: false });

const Body = z.object({
  appId: AppId,
  country: Country,
  starred: z.boolean(), // false = 取消收藏
  note: z.string().trim().max(500).nullish(),
});

/** 收藏 / 取消收藏 / 改备注：只接受同源请求；再次收藏不改收藏时间 */
export const onRequestPost: PagesFunction<Env> = async (c) => {
  const denied = crossOrigin(c.request);
  if (denied) return denied;
  const parsed = Body.safeParse(await c.request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: z.prettifyError(parsed.error) }, { status: 400 });
  const { appId, country, starred, note } = parsed.data;

  const w = feedbackDbFor(c.env);
  try {
    if (!starred) {
      await w.db.delete(favorites).where(eq(favorites.appId, appId));
      return Response.json({ ok: true, favorite: null });
    }
    const now = new Date();
    const [f] = await w.db.insert(favorites)
      .values({ appId, country, note: note || null, email: accessEmail(c.request), createdAt: now, updatedAt: now })
      .onConflictDoUpdate({ target: favorites.appId, set: { note: note || null, updatedAt: now } })
      .returning();
    return Response.json({ ok: true, favorite: { country: f!.country, note: f!.note, createdAt: f!.createdAt.toISOString() } });
  } catch (e) {
    console.error(e);
    return Response.json({ error: "保存失败" }, { status: 500 });
  } finally {
    c.waitUntil(w.close());
  }
};
