import assert from "node:assert/strict";
import { test } from "node:test";
import { baits, justTwo, usdText } from "./markets.ts";

test("扣费投诉集中：至少 4 条，并且占两成以上", () => {
  assert.equal(baits(undefined), false);
  assert.equal(baits({ n: 5, charged: 3 }), false);
  assert.equal(baits({ n: 100, charged: 19 }), false);
  assert.equal(baits({ n: 20, charged: 4 }), true);
});

test("刚有第二家做成：到了 5000 美元，一周前还不到一半", () => {
  assert.equal(justTwo({ second: { now: 19000, week: 0 } }), true);
  assert.equal(justTwo({ second: { now: 4900, week: 0 } }), false);
  assert.equal(justTwo({ second: { now: 10000, week: 6000 } }), false);
});

test("金额只留两位有效数字", () => {
  assert.deepEqual([0, 320, 1234, 12_345, 987_654, 22_934_000, 641_000_000].map(usdText), ["$0", "不到$500", "$1,200", "$1.2万", "$99万", "$2,300万", "$6.4亿"]);
});
