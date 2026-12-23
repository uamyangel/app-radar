import type { Cc } from "@app-radar/shared/markets";
import type { Tried } from "./types.ts";

/** 近一年上架过多少同类：每国各多少，三国合起来去重多少。搜满上限或有国家没查到时，只能说至少 */
export function triedOf(xs: { cc: Cc; ids: number[]; capped: boolean }[]): Tried {
  const out: Tried = {};
  for (const x of xs) out[x.cc] = { n: x.ids.length, capped: x.capped };
  if (xs.length) out.all = { n: new Set(xs.flatMap((x) => x.ids)).size, capped: xs.length < 3 || xs.some((x) => x.capped) };
  return out;
}
