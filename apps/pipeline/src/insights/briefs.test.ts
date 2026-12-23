import assert from "node:assert/strict";
import { test } from "node:test";
import type { MarketApp, MarketData } from "@app-radar/shared/markets";
import { BRIEF_VERSION, gaps, needsBrief } from "./briefs.ts";

const app = (id: number, reviews?: MarketApp["reviews"]) => ({ id, indie: true, usdSum: 5000, reviews } as MarketApp);
const data = (ids: number[], share = 0.04) => ({ apps: ids.map((i) => app(i)), total: { usd: 1000, newUsd: 1000 * share } } as unknown as MarketData);
const t = (o: object) => ({ data: data([1, 2, 3, 4, 5]), version: BRIEF_VERSION, basis: { fresh: [1, 2, 3, 4, 5] }, created_at: new Date(), ...o });

test("简报什么时候重写：没写过、写法变了、前五名新人换了两个以上、份额变了、太久没写", () => {
  assert.equal(needsBrief(t({})), false);
  assert.equal(needsBrief(t({ basis: null })), true);
  assert.equal(needsBrief(t({ version: "market-brief-v1" })), true);
  assert.equal(needsBrief(t({ data: data([1, 2, 3, 4, 9]) })), false);
  assert.equal(needsBrief(t({ data: data([1, 2, 3, 8, 9]) })), true);
  assert.equal(needsBrief(t({ created_at: new Date(Date.now() - 60 * 86_400_000) })), true);
  // 写着「不到半成」，现在是 9%；5% 上下小幅来回不算
  const at = (was: number, now: number) => needsBrief(t({ data: data([1, 2, 3, 4, 5], now), basis: { fresh: [1, 2, 3, 4, 5], share: was } }));
  assert.deepEqual([at(0.04, 0.09), at(0.045, 0.055), at(0.3, 0.05), at(0.42, 0.46)], [true, false, true, false]);
});

test("抱怨的证据：同一条评论只用一次，没有证据的去掉，只有一个人说的排后面", () => {
  const xs = gaps([
    { text: "认不准", quotes: [{ id: "a" }] },
    { text: "扫不出旧卡", quotes: [{ id: "a" }, { id: "b" }, { id: "c" }] },
    { text: "没有证据", quotes: [{ id: "a" }] },
  ], (q) => q);
  assert.deepEqual(xs.map((g) => [g.text, g.quotes.map((q) => q.id)]), [["扫不出旧卡", ["b", "c"]], ["认不准", ["a"]]]);
});
