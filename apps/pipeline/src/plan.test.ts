import assert from "node:assert/strict";
import { test } from "node:test";
import { stagesLeft } from "./plan.ts";

test("一天触发几次：只补没做完的；榜单缺了，App 详情跟着重来，评论不重抓", () => {
  assert.deepEqual(stagesLeft(false, []), ["charts", "apps", "store", "reviews"]);
  assert.deepEqual(stagesLeft(true, ["charts", "apps", "store", "reviews"]), []);
  assert.deepEqual(stagesLeft(false, ["charts", "apps", "store", "reviews"]), ["charts", "apps"]);
  assert.deepEqual(stagesLeft(true, ["charts", "apps"]), ["store", "reviews"]);
});
