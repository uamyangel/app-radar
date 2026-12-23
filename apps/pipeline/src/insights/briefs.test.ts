import assert from "node:assert/strict";
import { test } from "node:test";
import type { MarketApp, MarketData } from "@app-radar/shared/markets";
import { BRIEF_VERSION, gaps, needsBrief } from "./briefs.ts";

const app = (id: number, reviews?: MarketApp["reviews"]) => ({ id, indie: true, usdSum: 5000, reviews } as MarketApp);
const data = (ids: number[]) => ({ apps: ids.map((i) => app(i)) } as unknown as MarketData);
const t = (o: object) => ({ data: data([1, 2, 3, 4, 5]), version: BRIEF_VERSION, basis: { fresh: [1, 2, 3, 4, 5] }, created_at: new Date(), ...o });

test("简报什么时候重写：没写过、写法变了、前五名新人换了两个以上、太久没写", () => {
  assert.equal(needsBrief(t({})), false);
  assert.equal(needsBrief(t({ basis: null })), true);
  assert.equal(needsBrief(t({ version: "market-brief-v1" })), true);
  assert.equal(needsBrief(t({ data: data([1, 2, 3, 4, 9]) })), false);
  assert.equal(needsBrief(t({ data: data([1, 2, 3, 8, 9]) })), true);
  assert.equal(needsBrief(t({ created_at: new Date(Date.now() - 60 * 86_400_000) })), true);
});

test("抱怨的证据：同一条评论只用一次，没有证据的去掉，只有一个人说的排后面", () => {
  const xs = gaps([
    { text: "认不准", quotes: [{ id: "a" }] },
    { text: "扫不出旧卡", quotes: [{ id: "a" }, { id: "b" }, { id: "c" }] },
    { text: "没有证据", quotes: [{ id: "a" }] },
  ], (q) => q);
  assert.deepEqual(xs.map((g) => [g.text, g.quotes.map((q) => q.id)]), [["扫不出旧卡", ["b", "c"]], ["认不准", ["a"]]]);
});
