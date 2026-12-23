import assert from "node:assert/strict";
import { test } from "node:test";
import { monthlyUsd, offChart, OVERALL, steady, type MoneyModel } from "./money.ts";

const model: MoneyModel = { curves: { "us:6023": { usd10: 100_000, beta: 1, cut: 80, links: 5, jitter: null }, "us:6008": { usd10: 90_000_000, beta: 1, cut: 200, links: 5, jitter: null } } };

test("名次换收入：在总榜上按总榜，品类榜尾凑数的名次算 0，不会高过总榜第 100 名", () => {
  assert.equal(monthlyUsd(model, "us", 6023, 10, null), 100_000);
  assert.equal(monthlyUsd(model, "us", 6023, 20, null), 50_000);
  assert.equal(monthlyUsd(model, "us", 6023, 81, null), 0);
  assert.equal(monthlyUsd(model, "us", 6023, 3, 100), OVERALL.us.usd100);
  assert.equal(monthlyUsd(model, "us", 6008, 50, null), OVERALL.us.usd100);
  assert.equal(monthlyUsd(model, "us", 9999, 1, null), 0);
});

test("掉出榜单的日子：在榜的是 1，越少上榜、离上榜日越远补得越低，从没上过是 0", () => {
  const rare = offChart([true, ...Array(29).fill(false)]), often = offChart([...Array(25).fill(true), ...Array(5).fill(false)]);
  assert.equal(rare[0], 1);
  assert.ok(rare[1]! > rare[5]! && rare[5]! >= rare[20]!);
  assert.ok(often[25]! > rare[1]!);
  assert.ok(rare.slice(1).every((x) => x > 0 && x < 1));
  assert.deepEqual(offChart([false, false]), [0, 0]);
});

test("单日跳动滤掉，连着几天的变化留下", () => {
  assert.deepEqual(steady([4, 4, 15, 4, 4]), [4, 4, 4, 4, 4]);
  assert.deepEqual(steady([1, 1, 9, 9, 9]), [1, 1, 9, 9, 9]);
  assert.deepEqual(steady([7]), [7]);
});
