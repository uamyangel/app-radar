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

/** 本周：最近 7 天值得知道的变化（packages/shared/src/digest.ts，和每周邮件同一份查询） */
export const onRequestGet = api(Q, async (q, db): Promise<WeekDigest> =>
  weekDigest(db, { days: q.days, watch: q.watch, genreName: (id) => GENRES[id]?.zh ?? String(id) }));
