import assert from "node:assert/strict";
import { test } from "node:test";
import { beforeUsd, dailyUsd, evenLine, evenUsd, fitMoney, floorUsd, monthlyUsd, nowUsd, offChart, OVERALL, paidUsd, steady, type MoneyModel, type Snapshot } from "./money.ts";

const model: MoneyModel = { curves: { "us:6023": { usd10: 100_000, beta: 1, cut: 80, links: 5, jitter: null }, "us:6008": { usd10: 90_000_000, beta: 1, cut: 200, links: 5, jitter: null } } };

test("名次换收入：在总榜上按总榜，小品类榜尾接着往下掉、掉得更陡、不断崖，不会高过总榜第 100 名", () => {
  assert.equal(monthlyUsd(model, "us", 6023, 10, null), 100_000);
  assert.equal(monthlyUsd(model, "us", 6023, 20, null), 50_000);
  const at = (r: number) => monthlyUsd(model, "us", 6023, r, null);
  assert.ok(at(81) < at(80) && at(81) > at(80) * 0.95);
  assert.ok(at(100) / at(80) < at(80) / at(64));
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

const days = Array.from({ length: 30 }, (_, i) => new Date(Date.parse("2026-11-24") + i * 86_400_000).toISOString().slice(0, 10));
const line = (on: number[], v = 10_000) => { const at = new Map(on.map((i) => [days[i]!, v])), usd = dailyUsd(days, at, 1000); return { usd, now: nowUsd(days, at, usd, days[29]!) }; };

test("现在赚多少：第一次上榜之前不算，掉出去七天内按榜尾补，更久算没有收入", () => {
  const all = line([...Array(30).keys()]);
  assert.equal(all.now, 10_000);
  // 昨天才第一次上榜：只平均这两天，不被之前的 0 拉低
  assert.equal(line([28, 29]).now, 10_000);
  // 三天前掉出去：补的是榜尾的钱，比在榜时低
  const off = line([...Array(27).keys()]);
  assert.ok(off.now > 0 && off.now < 7000 && off.usd[29]! < 1000);
  // 十天前掉出去：退出
  const gone = line([...Array(20).keys()]);
  assert.equal(gone.now, 0);
  assert.equal(gone.usd[29], 0);
});

test("收入和走势在同一天归零：正好七天不在榜，两边都是 0；差一天都还有", () => {
  const seven = line([...Array(23).keys()]), six = line([...Array(24).keys()]);
  assert.deepEqual([seven.now, seven.usd[29]], [0, 0]);
  assert.ok(six.now > 0 && six.usd[29]! > 0);
});

test("付费榜：没有内购的 App 反推一天卖几份；畅销榜线偏高的品类被拉回来", () => {
  const D = Array.from({ length: 33 }, (_, i) => new Date(Date.parse("2026-11-20") + i * 86_400_000).toISOString().slice(0, 10));
  // 总畅销榜和 A、B 两个品类：头部 8 个同时在总榜，名次每天一样
  // 隔一天把相邻两个对调：天天一模一样的榜尾会被当成凑数的
  const g = (genreId: number, ids: number[]): Snapshot[] => D.map((date, d) => ({ country: "us", genreId, date, appIds: ids.map((_, i) => ids[d % 2 ? Math.min(ids.length - 1, i ^ 1) : i]!) }));
  const list = (from: number, n = 100) => Array.from({ length: n }, (_, i) => from + i);
  const gross = [...g(0, [...list(1000, 5), ...list(2000, 5), ...list(9000, 90)]), ...g(6008, list(1000)), ...g(6016, list(2000))];
  // 付费榜：每个品类 6 个没有内购的 App，在品类畅销榜第 40–90 名，也在总付费榜上
  const pureA = [1040, 1050, 1060, 1070, 1080, 1090], pureB = [2040, 2050, 2060, 2070, 2080, 2090];
  const paid = [...g(0, [...pureA, ...pureB]), ...g(6008, [...pureA, ...list(3000, 90)]), ...g(6016, [...pureB, ...list(4000, 90)])];
  const pure = new Map([...pureA.map((id) => [`us:${id}`, 2] as const), ...pureB.map((id) => [`us:${id}`, 2] as const)]);
  const m = fitMoney(gross, { snaps: paid, pure });
  assert.ok(m.paid!["us:6008"]!.units10 > 0);
  // 名次越靠后卖得越少，单价翻倍收入翻倍
  assert.ok(paidUsd(m, "us", 6008, 5, 2) > paidUsd(m, "us", 6008, 50, 2));
  assert.equal(Math.round(paidUsd(m, "us", 6008, 5, 4)), Math.round(2 * paidUsd(m, "us", 6008, 5, 2)));
  assert.equal(paidUsd(m, "us", 6000, 5, 2), 0);
  // B 里的 App 单价便宜十倍：同样的付费名次，畅销榜折出来的收入就偏高，加进付费榜以后要降下来
  const cheap = new Map([...pureA.map((id) => [`us:${id}`, 2] as const), ...pureB.map((id) => [`us:${id}`, 0.1] as const)]);
  const c = fitMoney(gross, { snaps: paid, pure: cheap });
  assert.ok(floorUsd(c, "us", 6016) < floorUsd(m, "us", 6016));
  // 有个 App 天天正好在第 100 名：取整误差不能让整条线变成空值（有些天数的平均会算出 100.0000001 名）
  const last = (xs: Snapshot[], genre: number, id: number) => xs.map((x) => (x.genreId === genre ? { ...x, appIds: [...x.appIds.filter((y) => y !== id), id] } : x));
  for (let n = 5; n <= D.length; n++) {
    const some = last(paid, 6016, 2099).filter((x) => x.genreId !== 6016 || x.date >= D[D.length - n]!);
    const t = fitMoney(last(gross, 6016, 2099), { snaps: some, pure: new Map([...pure, ["us:2099", 2]]) });
    for (const k of Object.values(t.curves)) assert.ok(Number.isFinite(k.usd10) && Number.isFinite(k.beta), `${n} 天`);
  }
});

test("今天刚上榜的，不和上榜前的 0 取平均", () => {
  const live = ["2026-12-21", "2026-12-22", "2026-12-23"];
  assert.deepEqual(dailyUsd(live, new Map([["2026-12-23", 40_000]]), 30_000), [0, 0, 40_000]);
});

// 2026-12-25 用户自己的赛道写着「三周涨86%」：老产品没变，一个刚上榜两天的 App 被当成三周前赚 0
const days35 = (f: (i: number) => number) => Array.from({ length: 35 }, (_, i) => f(i));
const steadyApp = (usd: number) => ({ series: days35(() => usd), seen: days35(() => 1).map(Boolean), floor: 1000, from: 0 });
test("涨跌：老产品没变、一个新面孔刚上榜，不说整个赛道大涨", () => {
  const late = { series: days35((i) => (i >= 33 ? 3000 : 0)), seen: days35((i) => Number(i >= 33)).map(Boolean), floor: 2000, from: 0 };
  const now = 103_000, before = beforeUsd(now, [steadyApp(100_000), late])!;
  assert.ok(Math.abs(now / before - 1) < 0.02, String(now / before));
  // 大半的钱来自刚上榜的，看不准，不说
  assert.equal(beforeUsd(200_000, [steadyApp(5000), { ...late, series: late.series.map((x) => x * 60), floor: 100_000 }]), null);
});
test("涨跌：真涨真跌照样说；这三周才上架的，上架前就是 0", () => {
  const up = { ...steadyApp(1), series: days35((i) => (i < 20 ? 10_000 : 20_000)) };
  assert.equal(beforeUsd(20_000, [up]), 10_000);
  const born = { series: days35((i) => (i >= 15 ? 50_000 : 0)), seen: days35((i) => Number(i >= 15)).map(Boolean), floor: 1000, from: 15 };
  assert.equal(beforeUsd(100_000, [steadyApp(50_000), born]), 50_000);
  assert.equal(beforeUsd(50_000, [born]), null);
});
test("补看不见的日子：两头用同一张表，没采到的那天还是 -1，上架前还是 0", () => {
  const r = { series: [0, 0, -1, 0, 5000, 5000, 0], seen: [false, false, false, false, true, true, false], floor: 1000, from: 1 }, xs = evenLine(r);
  assert.deepEqual([xs[0], xs[2], xs[4], xs[5]], [0, -1, 5000, 5000]);
  assert.ok(xs[3]! > 0 && xs[3] === xs[6] && xs[1]! > 0 && xs[1]! < xs[3]!);
  assert.deepEqual(evenUsd([7, 7], [true, true], 1000), [7, 7]);
});
