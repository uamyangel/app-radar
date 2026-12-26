import assert from "node:assert/strict";
import { test } from "node:test";
import { beforeUsd, dailyUsd, fitMoney, floorUsd, monthlyUsd, offChart, OVERALL, paidUsd, steady, topRanks, topUsd, usdAtOverall, usdAtRank, usdOn, type MoneyModel, type Snapshot } from "./money.ts";

const model: MoneyModel = { curves: { "us:6023": { usd10: 100_000, beta: 1, cut: 80, top: 5, jitter: null }, "us:6008": { usd10: 90_000_000, beta: 1, cut: 200, top: 5, jitter: null } } };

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
const line = (on: number[], v = 10_000) => { const series = dailyUsd(days, new Map(on.map((i) => [days[i]!, v])), 1000), seen = days.map((_, i) => on.includes(i)); return { series, now: usdOn({ series, seen }) }; };

test("现在赚多少：看不见的日子两头都按榜尾的几成补，连着七天看不见就算没有收入", () => {
  assert.equal(line([...Array(30).keys()]).now, 10_000);
  // 昨天才第一次上榜：之前多半也在赚，只是看不见，补的比在榜时低、比 0 高
  const late = line([28, 29]);
  assert.ok(late.series[27]! > 0 && late.series[27]! < 1000 && late.now < 10_000 && late.now > 2000);
  // 掉出去六天和刚上榜六天是对称的
  const six = line([...Array(24).keys()]);
  assert.ok(six.now > 0 && six.now < 2500 && six.series[29]! > 0);
  assert.equal(line([...Array(23).keys()]).now, 0);
  assert.equal(line([]).now, 0);
});

test("站在过去某一天看，只用那天以前 7 天的；没采到和还没上架的日子不算进平均", () => {
  const seen = days.map((_, i) => i >= 20), series = days.map((_, i) => (i < 20 ? 0 : i === 22 ? -1 : i < 25 ? 1000 : 5000));
  assert.equal(usdOn({ series, seen }, 24), 1000);
  assert.equal(usdOn({ series, seen }, 19), 0);
  assert.equal(usdOn({ series, seen }, 25), (4 * 1000 + 5000) / 5);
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
  const m = fitMoney(gross, { snaps: paid, pure, games: new Set() });
  assert.ok(m.paid!["us:6008"]!.units10 > 0);
  // 名次越靠后卖得越少，单价翻倍收入翻倍
  assert.ok(paidUsd(m, "us", 6008, 5, 2) > paidUsd(m, "us", 6008, 50, 2));
  assert.equal(Math.round(paidUsd(m, "us", 6008, 5, 4)), Math.round(2 * paidUsd(m, "us", 6008, 5, 2)));
  assert.equal(paidUsd(m, "us", 6000, 5, 2), 0);
  // B 里的 App 单价便宜十倍：同样的付费名次，畅销榜折出来的收入就偏高，加进付费榜以后要降下来
  const cheap = new Map([...pureA.map((id) => [`us:${id}`, 2] as const), ...pureB.map((id) => [`us:${id}`, 0.1] as const)]);
  const c = fitMoney(gross, { snaps: paid, pure: cheap, games: new Set() });
  assert.ok(floorUsd(c, "us", 6016) < floorUsd(m, "us", 6016));
  // 有个 App 天天正好在第 100 名：取整误差不能让整条线变成空值（有些天数的平均会算出 100.0000001 名）
  const last = (xs: Snapshot[], genre: number, id: number) => xs.map((x) => (x.genreId === genre ? { ...x, appIds: [...x.appIds.filter((y) => y !== id), id] } : x));
  for (let n = 5; n <= D.length; n++) {
    const some = last(paid, 6016, 2099).filter((x) => x.genreId !== 6016 || x.date >= D[D.length - n]!);
    const t = fitMoney(last(gross, 6016, 2099), { snaps: some, pure: new Map([...pure, ["us:2099", 2]]), games: new Set() });
    for (const k of Object.values(t.curves)) assert.ok(Number.isFinite(k.usd10) && Number.isFinite(k.beta), `${n} 天`);
  }
});

test("今天刚上榜的，不和昨天补出来的数取平均", () => {
  const live = ["2026-12-21", "2026-12-22", "2026-12-23"], xs = dailyUsd(live, new Map([["2026-12-23", 40_000]]), 30_000);
  assert.equal(xs[2], 40_000);
  assert.ok(xs[0]! > 0 && xs[0]! < xs[1]! && xs[1]! < 30_000);
});

const D35 = Array.from({ length: 35 }, (_, i) => new Date(Date.parse("2026-11-20") + i * 86_400_000).toISOString().slice(0, 10)), ids = (from: number, n: number) => Array.from({ length: n }, (_, i) => from + i);
// 隔一天把相邻两个对调：天天一模一样的榜尾会被当成凑数的
const chart = (genreId: number, f: (d: number) => number[]): Snapshot[] => D35.map((date, d) => { const xs = f(d); return { country: "jp", genreId, date, appIds: xs.map((_, i) => xs[d % 2 ? Math.min(xs.length - 1, i ^ 1) : i]!) }; });

test("总榜的名次去掉游戏再数：游戏做活动把大家往下挤，别的 App 收入不变", () => {
  const games = new Set(ids(500_000, 200)), apps = ids(1000, 30);
  // 单数日子前面多挤进 30 个游戏
  const over = chart(0, (d) => { const g = [...games].slice(0, d % 2 ? 70 : 40); return [...g.slice(0, 20), ...apps.slice(0, 15), ...g.slice(20), ...apps.slice(15)].slice(0, 100); });
  const snaps = [...over, ...chart(6008, () => [...apps, ...ids(2000, 70)])], m = fitMoney(snaps, { games, snaps: [], pure: new Map() }), top = topRanks(snaps, games);
  const at = (d: number, id: number) => topUsd(m, "jp", top.get(`jp:${D35[d]!}`)!.get(id)!);
  assert.equal(at(0, 1004), at(2, 1004));
  assert.ok(Math.abs(at(1, 1004) / at(0, 1004) - 1) < 0.25);
  assert.ok(at(0, 1000) > at(0, 1010) && at(0, 1029) >= OVERALL.jp.usd100);
  // 没有游戏的时候就是总榜的名次
  assert.equal(topUsd({}, "jp", 7), usdAtOverall("jp", 7));
});

test("品类线和总榜的交界：前 k 名在总榜上，第 k+0.5 名就是总榜第 100 名；一个都没有的，第 1 名不会比它多", () => {
  const some = ids(1000, 100), none = ids(3000, 100);
  const snaps = [...chart(0, () => [...some.slice(0, 12), ...ids(9000, 88)]), ...chart(6008, () => some), ...chart(6002, () => none)];
  const m = fitMoney(snaps, { games: new Set(), snaps: [], pure: new Map() }), c = m.curves["jp:6008"]!;
  assert.equal(c.top, 12);
  assert.ok(Math.abs(usdAtRank(c, 12.5) / OVERALL.jp.usd100 - 1) < 0.25, String(usdAtRank(c, 12.5) / OVERALL.jp.usd100));
  const low = m.curves["jp:6002"];
  assert.ok(!low || usdAtRank(low, 1) <= OVERALL.jp.usd100 * 1.3);
});

// 2026-12-25 用户自己的赛道写着「三周涨86%」：老产品没变，一个刚上榜两天的 App 被当成三周前赚 0
const days35 = (f: (i: number) => number) => Array.from({ length: 35 }, (_, i) => f(i));
const steadyApp = (usd: number) => ({ series: days35(() => usd), seen: days35(() => 1).map(Boolean) });
test("涨跌：老产品没变、一个新面孔刚上榜，不说整个赛道大涨", () => {
  const late = { series: days35((i) => (i >= 33 ? 3000 : 600)), seen: days35((i) => Number(i >= 33)).map(Boolean) };
  const now = 103_000, before = beforeUsd(now, [steadyApp(100_000), late])!;
  assert.ok(Math.abs(now / before - 1) < 0.02, String(now / before));
  // 大半的钱来自刚上榜的，看不准，不说
  assert.equal(beforeUsd(200_000, [steadyApp(5000), { ...late, series: late.series.map((x) => x * 60) }]), null);
});
test("涨跌：真涨真跌照样说；这三周才上架的，上架前就是 0", () => {
  const up = { ...steadyApp(1), series: days35((i) => (i < 20 ? 10_000 : 20_000)) };
  assert.equal(beforeUsd(20_000, [up]), 10_000);
  const born = { series: days35((i) => (i >= 15 ? 50_000 : 0)), seen: days35((i) => Number(i >= 15)).map(Boolean) };
  assert.equal(beforeUsd(100_000, [steadyApp(50_000), born]), 50_000);
  assert.equal(beforeUsd(50_000, [born]), null);
});
