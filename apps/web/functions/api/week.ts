import { GENRES } from "@app-radar/shared";
import { weekDigest, type WeekDigest } from "@app-radar/shared/digest";
import { z } from "zod";
import { api } from "../_lib/api.ts";

const Q = z.object({
  days: z.coerce.number().int().refine((d) => [7, 14, 30].includes(d)).default(7),
  // 追踪名单在 config.yaml，构建时注入前端，由前端传进来：「id:us.jp,id:cn」
  watch: z.string().regex(/^(\d+:[a-z.]+)(,\d+:[a-z.]+){0,199}$/).optional()
    .transform((s) => (s ? s.split(",").map((x) => { const [id, cc] = x.split(":"); return { id: Number(id), countries: cc!.split(".").filter((c) => /^(us|cn|jp)$/.test(c)) }; }) : [])),
});

/**
 * 本周：最近 7 天值得知道的变化（packages/shared/src/digest.ts，和每周邮件同一份查询）。
 * 先看每周只有一份判断（每周摘要按 7 天的候选判切口）：14、30 天视图的先看沿用 7 天的，别的部分按所选窗口。
 */
export const onRequestGet = api(Q, async (q, db): Promise<WeekDigest> => {
  const opts = { watch: q.watch, genreName: (id: number) => GENRES[id]?.zh ?? String(id) };
  const [d, w7] = await Promise.all([weekDigest(db, { ...opts, days: q.days }), q.days === 7 ? null : weekDigest(db, { ...opts, days: 7 })]);
  if (w7) Object.assign(d, { top: w7.top, weak: w7.weak });
  return { ...d, pool: [] };
});
