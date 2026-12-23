import assert from "node:assert/strict";
import { test } from "node:test";
import { nextFailures } from "./auto.ts";

test("失败通知：第 3 次连续失败才通知，之后不重复", () => {
  assert.deepEqual(nextFailures(0, false, "x"), { n: 1, notice: null });
  assert.deepEqual(nextFailures(1, false, "x"), { n: 2, notice: null });
  const third = nextFailures(2, false, "CONNECTION_CLOSED");
  assert.equal(third.n, 3);
  assert.match(third.notice!, /连续 3 次失败：CONNECTION_CLOSED/);
  assert.deepEqual(nextFailures(3, false, "x"), { n: 4, notice: null });
});

test("恢复通知：通知过失败后第一次成功才发", () => {
  assert.deepEqual(nextFailures(0, true, ""), { n: 0, notice: null });
  assert.deepEqual(nextFailures(2, true, ""), { n: 0, notice: null });
  assert.deepEqual(nextFailures(3, true, ""), { n: 0, notice: "自动分析恢复正常（之前连续失败 3 次）" });
  assert.deepEqual(nextFailures(5, true, ""), { n: 0, notice: "自动分析恢复正常（之前连续失败 5 次）" });
});
