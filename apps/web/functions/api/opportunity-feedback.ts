import { opportunityFeedback } from "@app-radar/shared";
import { eq, sql } from "@app-radar/shared/orm";
import { z } from "zod";
import { dbFor, feedbackDbFor, type Env } from "../_lib/db.ts";
import { accessEmail, crossOrigin } from "../_lib/write.ts";

const Body = z.object({
  opportunityId: z.number().int().positive(),
  verdict: z.enum(["up", "down"]).nullable(), // null = 撤销标注
  note: z.string().trim().max(500).nullish(),
});

/** 机会卡片的「有用 / 没用」和原因：只接受同源请求；不缓存 */
export const onRequestPost: PagesFunction<Env> = async (c) => {
  const denied = crossOrigin(c.request);
  if (denied) return denied;
  const parsed = Body.safeParse(await c.request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: z.prettifyError(parsed.error) }, { status: 400 });
  const { opportunityId, verdict, note } = parsed.data;

  const ro = dbFor(c.env);
  const fb = feedbackDbFor(c.env);
  try {
    if (verdict === null) {
      await fb.db.delete(opportunityFeedback).where(eq(opportunityFeedback.opportunityId, opportunityId));
      return Response.json({ ok: true, feedback: null });
    }
    // 记下标注时卡片给的结论，用来对比模型和你的判断
    const [e] = await ro.db.execute<{ v: string | null }>(sql`select card->>'verdict' v from opportunities where id = ${opportunityId}`);
    if (!e) return Response.json({ error: "机会不存在" }, { status: 404 });
    const now = new Date();
    const email = accessEmail(c.request);
    await fb.db.insert(opportunityFeedback)
      .values({ opportunityId, verdict, note: note ?? null, cardVerdict: e.v, email, createdAt: now, updatedAt: now })
      .onConflictDoUpdate({ target: opportunityFeedback.opportunityId, set: { verdict, note: note ?? null, cardVerdict: e.v, email, updatedAt: now } });
    return Response.json({ ok: true, feedback: { verdict, note: note ?? null, updatedAt: now.toISOString() } });
  } catch (e) {
    console.error(e);
    return Response.json({ error: "保存失败" }, { status: 500 });
  } finally {
    c.waitUntil(ro.close());
    c.waitUntil(fb.close());
  }
};
