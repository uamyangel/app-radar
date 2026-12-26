import assert from "node:assert/strict";
import { test } from "node:test";
import { unknownNumbers } from "./numbers.ts";

test("数字检查：约数按写法给范围", () => {
  const input = JSON.stringify({ a: { ratings: 7812 }, b: { ratings: 3240 }, c: { ratings: 96210 } });
  assert.deepEqual(unknownNumbers(["Trybe 评分已有 7000 多个"], input), []);
  assert.deepEqual(unknownNumbers(["评分不到 3500"], input), []);
  assert.deepEqual(unknownNumbers(["老产品有 9 万多评分"], input), []);
  assert.deepEqual(unknownNumbers(["评分已有 6000 多个"], input), ["6000"]);
  assert.deepEqual(unknownNumbers(["评分不到 5000"], input), ["5000"]);
});

test("数字检查：百分比只和百分比比，千分位和末尾的 0 不影响，个位数和常用天数不查", () => {
  const input = "44 条里 11 条说收费（25%），一年 $48.00，评分 12,345";
  assert.deepEqual(unknownNumbers(["近 90 天 25% 在说收费，一年 48 美元，前 3 名，12345 个评分"], input), []);
  assert.deepEqual(unknownNumbers(["44% 在说收费，一年 49 美元"], input), ["44%", "49"]);
});
