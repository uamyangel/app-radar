import { marketMarks } from "@app-radar/shared";
import { eq } from "@app-radar/shared/orm";
import { z } from "zod";
import { feedbackDbFor, type Env } from "../_lib/db.ts";
import { accessEmail, crossOrigin } from "../_lib/write.ts";

const Body = z.object({ marketId: z.number().int().positive(), mark: z.enum(["follow", "drop"]).nullable(), note: z.string().trim().max(500).nullish() });

/** 赛道的「关注 / 不做」和一句话备注；mark 为 null 是撤销。只接受同源请求 */
export const onRequestPost: PagesFunction<Env> = async (c) => {
  const denied = crossOrigin(c.request);
  if (denied) return denied;
  const parsed = Body.safeParse(await c.request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: z.prettifyError(parsed.error) }, { status: 400 });
  const { marketId, mark, note } = parsed.data;
  const fb = feedbackDbFor(c.env);
  try {
    if (mark === null) await fb.db.delete(marketMarks).where(eq(marketMarks.marketId, marketId));
    else {
      const now = new Date(), v = { mark, note: note ?? null, email: accessEmail(c.request) };
      await fb.db.insert(marketMarks).values({ marketId, ...v, createdAt: now, updatedAt: now })
        .onConflictDoUpdate({ target: marketMarks.marketId, set: { ...v, updatedAt: now } });
    }
    return Response.json({ ok: true, mark: mark ? { mark, note: note ?? null } : null });
  } catch (e) {
    console.error(e);
    return Response.json({ error: "保存失败" }, { status: 500 });
  } finally {
    c.waitUntil(fb.close());
  }
};
