import assert from "node:assert/strict";
import { test } from "node:test";
import { leadOf, weeklyBody, type Weekly } from "./weekly.ts";

const w: Weekly = { from: "2026-12-17", to: "2026-12-23", twoN: 1, two: [{ text: "鸡尾酒配方：一周前还只有一家，现在第二名新人每月$5,200", url: "/m/7" }], fresh: [{ text: "You look（情侣定位共享）：日本，每月约$2.6万", url: "/app/1?country=jp" }], mine: [] };

test("每周摘要：导语说刚冒出第二家的赛道和新上榜最多的，没有就直说", () => {
  assert.match(leadOf(w), /^1个赛道刚冒出第二家：鸡尾酒配方。新上榜最多的是You look/);
  assert.equal(leadOf({ ...w, two: [], fresh: [] }), "这周没有新赛道、新人冒头");
});

test("邮件正文：空的一节不出现，链接带上站点", () => {
  const b = weeklyBody(w, "https://x.dev");
  assert.ok(b.includes("https://x.dev/m/7") && b.includes("https://x.dev/app/1?country=jp"));
  assert.ok(!b.includes("你关注的赛道"));
});
