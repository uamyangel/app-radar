import assert from "node:assert/strict";
import { test } from "node:test";
import { unknownNumbers } from "./opps.ts";

test("数字检查：约数按写法给范围", () => {
  const input = JSON.stringify({ a: { ratings: 7812 }, b: { ratings: 3240 }, c: { ratings: 96210 } });
  assert.deepEqual(unknownNumbers(["Trybe 评分已有 7000 多个"], input), []);
  assert.deepEqual(unknownNumbers(["评分不到 3500"], input), []);
  assert.deepEqual(unknownNumbers(["老产品有 9 万多评分"], input), []);
  assert.deepEqual(unknownNumbers(["评分已有 6000 多个"], input), ["6000"]);
  assert.deepEqual(unknownNumbers(["评分不到 5000"], input), ["5000"]);
});

test("数字检查：约数也按国家查，收费占比按国家给就不误报", () => {
  const input = JSON.stringify({ us: 23412, cn: "近 90 天 1–3 星 25 条里 11 条说收费（44%），同品类 14%" });
  const byCountry = { us: JSON.stringify([23412]), jp: "[]", cn: JSON.stringify(["近 90 天 1–3 星 25 条里 11 条说收费（44%），同品类 14%"]) };
  assert.deepEqual(unknownNumbers(["美国评分已有 23000 多个"], input, byCountry), []);
  assert.deepEqual(unknownNumbers(["日本评分已有 23000 多个"], input, byCountry), ["23000（不是日本的数）"]);
  assert.deepEqual(unknownNumbers(["中国近 90 天 1–3 星评论里 44% 在说收费，同品类是 14%"], input, byCountry), []);
});
