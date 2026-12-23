import assert from "node:assert/strict";
import { test } from "node:test";
import { makerOf, sideOf, totalOf } from "./markets.ts";

const flat = (v: number) => Array(35).fill(v) as number[];
const row = (id: number, usd: number, o: Partial<Parameters<typeof sideOf>[0][number]> = {}) => ({ id, cc: "us" as const, usd, prev: usd, days: 30, series: flat(usd), newcomer: true, bait: false, floor: 1_000, ...o });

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

test("上榜满 8 天的凑得够两个，就在它们里面排第二名；刚露头的只记在 just 里", () => {
  const s = sideOf([row(1, 90_000, { days: 3, series: [...Array(32).fill(0), ...Array(3).fill(90_000)] }), row(2, 50_000), row(3, 20_000)]);
  assert.equal(s.first, 50_000);
  assert.equal(s.second!.id, 3);
  assert.equal(s.just!.id, 2);
  // 只有一个站住的：第二名只好看刚上榜的
  assert.equal(sideOf([row(1, 90_000), row(2, 50_000, { days: 3 })]).second!.id, 2);
});

test("合计里站住的第二名排在刚露头的前面，哪怕赚得少", () => {
  const us = sideOf([row(1, 90_000), row(2, 80_000, { days: 2 })]), jp = sideOf([row(3, 9_000, { cc: "jp" }), row(4, 5_000, { cc: "jp" })]);
  assert.equal(totalOf({ us, jp }, []).second!.id, 4);
});

test("重名时括号里的开发者名：去掉公司后缀，拿邮箱当名字的只取域名", () => {
  assert.equal(makerOf("Bending Spoons Apps, Inc."), "Bending Spoons Apps");
  assert.equal(makerOf("developer@cloudleap.com"), "cloudleap");
  assert.equal(makerOf("杭州某某有限公司"), "杭州某某");
});
