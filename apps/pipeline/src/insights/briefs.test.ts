import assert from "node:assert/strict";
import { test } from "node:test";
import type { MarketApp, MarketData } from "@app-radar/shared/markets";
import { BRIEF_VERSION, foreign, gaps, needsBrief, tenths, topClaim } from "./briefs.ts";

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

test("话里说的是收入最高的几个：认得出个数；那几个换了人就重写", () => {
  assert.deepEqual(["收入最高的两个都在日本", "收入前三的新人都卖模板", "收入最高的新人专做子女看爸妈", "赚得最多的5个里有三个", "新人合计不到一成", "前四里三个按周收几十元", "前3个月上架", "进畅销榜前100名", null].map(topClaim), [2, 3, 1, 5, 0, 4, 0, 0, 0]);
  const apps = (usd: number[]) => ({ ...data([1, 2, 3]), apps: usd.map((u, i) => ({ ...app(i + 1), usdSum: u, usd: { us: u } })) } as unknown as MarketData);
  const at = (usd: number[], headline: string) => needsBrief(t({ data: apps(usd), brief: { headline }, basis: { fresh: [1, 2, 3], by: { us: [1, 2, 3] } } }));
  assert.deepEqual([at([9000, 5000, 3000], "收入最高的两个都在美国"), at([9000, 3000, 8000], "收入最高的两个都在美国"), at([9000, 7000, 8000], "收入最高的两个都在美国"), at([9000, 3000, 8000], "新人都在卖模板")], [false, true, false, false]);
});

test("几成写到半成；原文不是中文的认得出", () => {
  assert.deepEqual([0.03, 0.08, 0.1, 0.24, 0.5, 0.58, 0.97].map(tenths), ["不到半成", "不到一成", "约一成", "约两成半", "约五成", "约六成", "几乎全部"].map((x) => x.replace("两", "二")));
  assert.deepEqual(["とても使いやすい", "Great app", "很好用 app", "👍"].map(foreign), [true, true, false, false]);
});

test("抱怨的证据：同一条评论只用一次，没有证据的去掉，只有一个人说的排后面", () => {
  const xs = gaps([
    { text: "认不准", quotes: [{ id: "a" }] },
    { text: "扫不出旧卡", quotes: [{ id: "a" }, { id: "b" }, { id: "c" }] },
    { text: "没有证据", quotes: [{ id: "a" }] },
  ], (q) => q);
  assert.deepEqual(xs.map((g) => [g.text, g.quotes.map((q) => q.id)]), [["扫不出旧卡", ["b", "c"]], ["认不准", ["a"]]]);
});
