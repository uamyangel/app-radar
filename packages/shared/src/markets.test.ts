import assert from "node:assert/strict";
import { test } from "node:test";
import { baits, seenDays, shortName, spotOf, steady, usdText } from "./markets.ts";

test("扣费投诉集中：至少 4 条，并且占两成以上", () => {
  assert.equal(baits(undefined), false);
  assert.equal(baits({ n: 5, charged: 3 }), false);
  assert.equal(baits({ n: 100, charged: 19 }), false);
  assert.equal(baits({ n: 20, charged: 4 }), true);
});

test("站稳：近 30 天上榜满 8 天，评分不低于 3 星；评分太少的不看星级", () => {
  assert.deepEqual([steady({ days: 8, stars: 4, ratings: 9 }), steady({ days: 7, stars: 5, ratings: 900 }), steady({ days: 30, stars: 2.9, ratings: 5 }), steady({ days: 30, stars: 1, ratings: 4 }), steady({ days: 30, stars: null, ratings: 0 })], [true, false, false, true, true]);
});

test("榜单没采到的那天照前一天算，不画成掉出去", () => assert.deepEqual(seenDays([true, false, false, true, false], [5, -1, 0, 7, -1]), [true, true, false, true, true]));

test("三国合看一个App：钱相加，天数和名次取赚得最多的那国；三周前都不在榜是 null", () => {
  const by = { us: { usd: 100, prev: null, week: 0, days: 3, last: "2026-12-20", rank: 90 }, jp: { usd: 900, prev: 50, week: 700, days: 20, last: "2026-12-23", rank: 12 } };
  assert.deepEqual(spotOf(by, "all"), { usd: 1000, prev: 50, week: 700, days: 20, last: "2026-12-23", rank: 12 });
  assert.equal(spotOf(by, "cn"), null);
  assert.equal(spotOf({ us: by.us }, "all")!.prev, null);
});

test("没有整理过品牌名时，去掉名称后面堆的关键词", () => assert.equal(shortName("Whipp: Meal Planner & Recipes"), "Whipp"));

test("金额只留两位有效数字", () => {
  assert.deepEqual([0, 320, 1234, 12_345, 987_654, 22_934_000, 641_000_000].map(usdText), ["$0", "不到$500", "$1,200", "$1.2万", "$99万", "$2,300万", "$6.4亿"]);
});
