import assert from "node:assert/strict";
import { test } from "node:test";
import { sideOf, totalOf } from "./markets.ts";

const flat = (v: number) => Array(35).fill(v) as number[];
const row = (id: number, usd: number, o: Partial<Parameters<typeof sideOf>[0][number]> = {}) => ({ id, cc: "us" as const, usd, prev: usd, days: 30, series: flat(usd), newcomer: true, bait: false, ...o });

test("第二名新人只在一个国家里排，扣费投诉集中的和老产品不算", () => {
  const us = sideOf([row(1, 50_000), row(2, 9_000, { bait: true }), row(3, 80_000, { newcomer: false })]);
  assert.equal(us.second, null);
  assert.equal(us.first, 50_000);
  assert.equal(us.baitUsd, 9_000);
  assert.equal(us.usd, 139_000);
  const jp = sideOf([row(4, 7_000, { cc: "jp" }), row(5, 4_000, { cc: "jp" })]);
  assert.equal(jp.second!.usd, 4_000);
  // 美国第一加日本第一，不等于有第二家：合计取日本的第二名
  const t = totalOf({ us, jp }, []);
  assert.equal(t.second!.id, 5);
  assert.equal(t.usd, 150_000);
});

test("一周前的第二名按那一周的收入排，已经掉出去的也算", () => {
  const was = [...Array(28).fill(6_000), ...Array(7).fill(0)] as number[];
  const s = sideOf([row(1, 20_000), row(2, 10_000), row(3, 0, { series: was })]);
  assert.equal(s.second!.usd, 10_000);
  assert.equal(s.second!.week, 10_000);
  assert.equal(s.newEarn, 2);
});

test("上榜没几天的新人的钱单独记", () => assert.equal(sideOf([row(1, 5_000, { days: 3 }), row(2, 4_000)]).thinUsd, 5_000));
