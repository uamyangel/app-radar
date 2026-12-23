import assert from "node:assert/strict";
import { test } from "node:test";
import { changesOf, makerOf, sideOf, totalOf } from "./markets.ts";

const flat = (v: number) => Array(35).fill(v) as number[];
const row = (id: number, usd: number, o: Partial<Parameters<typeof sideOf>[0][number]> = {}) => ({ id, name: `A${id}`, icon: null, cc: "us" as const, seen: Array(35).fill(true) as boolean[], usd, prev: usd, days: 30, series: flat(usd), newcomer: true, bait: false, floor: 1_000, last: "2026-12-23", stars: 4.5, ratings: 100, ...o });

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

test("第二名写出是哪个 App；收入更高但没站稳的列在 skipped 里", () => {
  const s = sideOf([row(1, 90_000, { days: 3 }), row(2, 50_000), row(4, 30_000, { stars: 2.1, ratings: 40 }), row(3, 20_000, { paid: 4 })]);
  assert.equal(s.second!.name, "A3");
  assert.equal(s.second!.paid, true);
  assert.deepEqual(s.second!.skipped.map((x) => x.id), [1, 4]);
  assert.deepEqual([s.newEarn, s.steady], [4, 2]);
});

test("上榜没几天的新人的钱单独记", () => assert.equal(sideOf([row(1, 5_000, { days: 3 }), row(2, 4_000)]).thinUsd, 5_000));

test("上榜满 8 天的凑得够两个，就在它们里面排第二名；没站稳的不管赚多少都不算", () => {
  const s = sideOf([row(1, 90_000, { days: 3, series: [...Array(32).fill(0), ...Array(3).fill(90_000)] }), row(2, 50_000), row(3, 20_000)]);
  assert.equal(s.first, 50_000);
  assert.equal(s.second!.id, 3);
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

test("评分不到 3 星的不拿来当第二名，只有两三个评分的不下结论", () => {
  const s = sideOf([row(1, 90_000), row(2, 50_000, { stars: 2.7, ratings: 7 }), row(3, 20_000, { stars: 1, ratings: 2 })]);
  assert.equal(s.second!.id, 3);
  assert.equal(s.second!.solid, true);
  assert.equal(sideOf([row(1, 90_000), row(2, 50_000, { stars: 2.7, ratings: 7 })]).second!.solid, false);
});

test("刚冒出第二家：两家今天都在榜，第二家至少上榜 3 天，而且它自己以前没赚过这么多", () => {
  const up = [...Array(30).fill(0), ...Array(5).fill(20_000)] as number[];
  const just = (o: object, more: ReturnType<typeof row>[] = []) => sideOf([row(1, 50_000), row(2, 20_000, { days: 5, series: up, ...o }), ...more]).just?.id;
  assert.equal(just({}), 2);
  assert.equal(just({ days: 2 }), undefined);
  assert.equal(just({ last: "2026-12-21" }), undefined);
  assert.equal(just({}, [row(3, 15_000)]), undefined); // 一周前就有第二家
  assert.equal(just({ series: [...Array(10).fill(55_000), ...Array(20).fill(0), ...Array(5).fill(20_000)] }), undefined); // 早就赚过，跌下去又回来
});

test("和前一天比：今天第一次上榜、今天掉出去、第二名换了人", () => {
  const seen = (f: (i: number) => boolean) => Array.from({ length: 35 }, (_, i) => f(i));
  const at = (id: number, usd: number, o: Partial<Parameters<typeof changesOf>[0][number]> = {}) => ({ ...row(id, usd), market: 1, about: null, seen: seen(() => true), ...o });
  const xs = changesOf([
    at(1, 90_000), at(2, 30_000, { series: [...Array(34).fill(10_000), 60_000] }), at(3, 20_000),
    at(4, 8_000, { days: 1, series: [...Array(34).fill(0), 8_000], seen: seen((i) => i === 34) }),
    at(5, 5_000, { seen: seen((i) => i < 34) }),
    at(6, 9_000, { newcomer: false, days: 1, seen: seen((i) => i === 34) }),
  ]);
  assert.deepEqual(xs.map((x) => [x.kind, x.id, x.was?.id]), [["second", 2, 3], ["in", 4, undefined], ["out", 5, undefined]]);
  // 换上来的今天不在榜，不算换人
  assert.deepEqual(changesOf([at(1, 90_000), at(2, 30_000, { series: [...Array(34).fill(10_000), 60_000], seen: seen((i) => i < 34) }), at(3, 20_000)]).map((x) => x.kind), ["out"]);
  // 今天没采到榜单，就不比
  assert.deepEqual(changesOf([at(1, 9_000), at(5, 5_000, { series: [...Array(34).fill(5_000), -1], seen: seen((i) => i < 34) })].map((r) => ({ ...r, series: [...r.series.slice(0, 34), -1] }))), []);
});
