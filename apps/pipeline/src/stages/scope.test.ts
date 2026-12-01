import assert from "node:assert/strict";
import { test } from "node:test";
import { watchIds } from "./apps.ts";
import { reviewLists } from "./scope.ts";

test("watchIds：只取在这个国家上架的", () => {
  const cfg = { watch: [{ id: 1, countries: ["us" as const, "jp" as const] }, { id: 2, countries: ["cn" as const] }] };
  assert.deepEqual(watchIds(cfg, "us"), [1]);
  assert.deepEqual(watchIds(cfg, "cn"), [2]);
  assert.deepEqual(watchIds({ watch: [] }, "us"), []);
});

test("reviewLists：追踪名单排最前、和榜单去重，不进长尾", () => {
  const { daily, tail } = reviewLists(
    [9, 3],            // 追踪名单：9 不在榜，3 在前 N 名
    [1, 3, 2],         // 前 N 名，按名次
    [1, 2, 3, 4, 5, 9], // 当天在榜的全部 App
    (id) => id !== 5,  // 5 今天没轮到
  );
  assert.deepEqual(daily, [9, 3, 1, 2]);
  assert.deepEqual(tail, [4]);
});

test("reviewLists：追踪名单在榜单靠后（长尾）时也每天抓", () => {
  const { daily, tail } = reviewLists([7], [1], [1, 7], () => false);
  assert.deepEqual(daily, [7, 1]);
  assert.deepEqual(tail, []);
});
