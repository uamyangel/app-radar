import assert from "node:assert/strict";
import { test } from "node:test";
import { changesOf, makerOf, sideOf as side, totalOf as total } from "./markets.ts";

const DAY = "2026-12-23";
const sideOf = (rows: Parameters<typeof side>[0]) => side(rows, DAY), totalOf = (by: Parameters<typeof total>[0], apps: Parameters<typeof total>[1]) => total(by, apps, DAY, null);

const flat = (v: number) => Array(35).fill(v) as number[];
const row = (id: number, usd: number, o: Partial<Parameters<typeof sideOf>[0][number]> = {}) => ({ id, name: `A${id}`, icon: null, cc: "us" as const, seen: Array(35).fill(true) as boolean[], usd, prev: usd, days: 30, series: flat(usd), newcomer: true, bait: false, floor: 1_000, last: DAY, stars: 4.5, ratings: 100, maker: `M${id}`, ...o });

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

test("上榜满 12 天的凑得够两个，就在它们里面排第二名；没站稳的不管赚多少都不算", () => {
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
  const s = sideOf([row(1, 90_000), row(2, 50_000, { stars: 2.7, ratings: 7 }), row(3, 15_000, { stars: 1, ratings: 2 })]);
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

test("同一家的两个 App 占了前两名，第二名看下一家；没有下一家就没有第二名", () => {
  const two = [row(1, 9_000, { maker: "x" }), row(2, 7_000, { maker: "x" })];
  const s = sideOf([...two, row(3, 4_000)]);
  assert.equal(s.second!.id, 3);
  assert.deepEqual(s.second!.skipped.map((x) => [x.id, x.why]), [[2, "same"]]);
  assert.equal(sideOf(two).second, null);
});

test("同一家做了两个站稳的 App：站稳的算一家，App 数另记", () => {
  const s = sideOf([row(1, 9_000, { maker: "x", person: true }), row(2, 7_000, { maker: "x", person: true }), row(3, 4_000)]);
  assert.deepEqual([s.steady, s.held, s.solo], [2, 3, 1]);
});

test("掉榜的不当第二名；收入和评分数对不上、每月不到两千的，都不算站稳，写明为什么", () => {
  const why = (o: object) => sideOf([row(1, 900_000), row(2, 30_000, o)]).second!.why;
  assert.equal(sideOf([row(1, 900_000), row(2, 30_000, { last: "2026-12-20" })]).second, null);
  assert.equal(why({ last: "2026-12-21" }), undefined);
  assert.equal(why({ ratings: 3 }), "odd");
  assert.equal(why({ usd: 1_500 }), "usd");
});

test("第二名带它自己那个品类的门槛", () => assert.equal(sideOf([row(1, 90_000, { floor: 39_000 }), row(2, 5_000, { floor: 900 }), row(3, 1_000, { floor: 39_000 })]).second!.floor, 900));

test("最近 7 天的变化：第一次上榜、掉榜满 3 天、第二名和一周前不是一家", () => {
  const days = Array.from({ length: 35 }, (_, i) => new Date(Date.parse(DAY) + (i - 34) * 86_400_000).toISOString().slice(0, 10));
  const seen = (f: (i: number) => boolean) => days.map((_, i) => f(i)), line = (f: (i: number) => number) => days.map((_, i) => f(i));
  const at = (id: number, usd: number, o: object = {}) => ({ ...row(id, usd), market: 1, about: null, seen: seen(() => true), first: days[0]!, ...o });
  const xs = changesOf([
    at(1, 90_000), at(3, 20_000), at(2, 30_000, { series: line((i) => (i >= 31 ? 60_000 : 5_000)) }),
    at(4, 8_000, { days: 3, first: days[32], series: line((i) => (i >= 32 ? 8_000 : 0)), seen: seen((i) => i >= 32) }),
    at(5, 0, { series: line((i) => (i < 30 ? 9_000 : 0)), seen: seen((i) => i < 30), last: days[29], gone: true }),
    at(6, 5_000, { seen: seen((i) => i < 33), last: days[32] }), // 才掉 2 天，还可能回来
    at(7, 9_000, { newcomer: false, days: 1, first: days[34], seen: seen((i) => i === 34) }),
    at(8, 6_000, { days: 1, first: days[31], last: days[31], seen: seen((i) => i === 31) }), // 露一天脸就走的不算第一次上榜
  ], days);
  assert.deepEqual(xs.map((x) => [x.kind, x.id, x.on, x.was?.id, x.since, x.gone]), [
    ["second", 2, days[32], 3, undefined, undefined], ["out", 5, days[32], undefined, days[30], true], ["in", 4, days[32], undefined, undefined, undefined]]);
});

test("原来的第二名下架了，后面那家是补上来的：写出原来是谁", () => {
  const days = Array.from({ length: 35 }, (_, i) => new Date(Date.parse(DAY) + (i - 34) * 86_400_000).toISOString().slice(0, 10));
  const at = (id: number, usd: number, o: object = {}) => ({ ...row(id, usd), market: 1, about: null, first: days[0]!, ...o });
  const seen = (f: (i: number) => boolean) => days.map((_, i) => f(i));
  const xs = changesOf([at(1, 90_000), at(2, 0, { series: days.map((_, i) => (i < 22 ? 70_000 : 0)), seen: seen((i) => i < 22), last: days[21], days: 17, gone: true }),
    at(3, 20_000, { days: 13, first: days[22], series: days.map((_, i) => (i >= 22 ? 20_000 : 0)), seen: seen((i) => i >= 22) })], days);
  assert.deepEqual(xs.filter((x) => x.kind === "second").map((x) => [x.id, x.was?.id, x.was?.out]), [[3, 2, "gone"]]);
});
