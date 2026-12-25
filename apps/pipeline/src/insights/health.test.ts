import assert from "node:assert/strict";
import { test } from "node:test";
import type { Brief, MarketApp, MarketData } from "@app-radar/shared/markets";
import { marketFlaw, problems, type Facts } from "./health.ts";

const DAY = "2026-12-25", days = Array.from({ length: 8 }, (_, i) => new Date(Date.parse(DAY) - (7 - i) * 86_400_000).toISOString().slice(0, 10));
const app = (id: number) => ({ id, name: `A${id}`, indie: true, usdSum: 9000, by: { us: { usd: 9000, prev: 9000, week: 9000, days: 30, last: DAY, rank: 5, stars: 4.5, ratings: 900 } } }) as unknown as MarketApp;
const market = (total: object = {}, usd = 18_000): MarketData => ({ apps: [app(1), app(2)], trying: [], total: { usd: 18_000, newUsd: 18_000, baitUsd: 0, held: 2, steady: 2, newEarn: 2, ...total }, daily: { all: { usd: Array(8).fill(usd), newUsd: [] } } }) as unknown as MarketData;
const brief = (headline: string) => ({ headline, payer: "做饭的人", pricing: "买断", check: "量一量", risks: [], gap: [], newcomers: [] }) as unknown as Brief;
const facts = (o: Partial<Facts> = {}): Facts => ({
  today: DAY, charts: ["us", "jp", "cn"].flatMap((cc) => days.map((day) => ({ cc, day, lists: 63, apps: 6200 }))), ratings: days.map((day) => ({ day, n: 15_800 })), moneyOn: DAY, marketsOn: DAY,
  markets: [{ id: 1, name: "菜谱", data: market(), brief: brief("几个新人都把视频变成购物清单") }], steps: [], briefs: { due: 0, days: 0 }, ...o,
});
const keys = (o: Partial<Facts>, day = DAY) => problems(facts(o), day).map((x) => x.key);

test("一切正常时一句都不说", () => assert.deepEqual(problems(facts(), DAY), []));

test("榜单、评分停了或者少采了", () => {
  const f = facts();
  assert.deepEqual(keys({ charts: f.charts.filter((c) => c.cc !== "jp" || c.day < "2026-12-24") }), ["charts:jp"]);
  assert.deepEqual(keys({ charts: f.charts.map((c) => (c.cc === "cn" && c.day === DAY ? { ...c, lists: 40, apps: 4000 } : c)) }), ["charts:cn"]);
  assert.deepEqual(keys({ ratings: f.ratings.map((r) => (r.day === DAY ? { ...r, n: 9000 } : r)) }), ["ratings"]);
  // 本机查前一天：当天正采到一半，不误报
  assert.deepEqual(keys({ ratings: f.ratings.map((r) => (r.day === DAY ? { ...r, n: 9000 } : r)) }, "2026-12-24"), []);
  assert.deepEqual(keys({ marketsOn: "2026-12-22" }).includes("stale"), true);
});

test("赛道的数字自己对不上：站稳的个数、新人的钱、走势图", () => {
  assert.equal(marketFlaw(market(), DAY), null);
  assert.match(marketFlaw(market({ held: 1, steady: 1 }), DAY)!, /按名单数是2个/);
  assert.match(marketFlaw(market({ newUsd: 30_000 }), DAY)!, /还多/);
  assert.match(marketFlaw(market({}, 30_000), DAY)!, /走势图/);
});

test("简报里出现每天会变的话", () => assert.deepEqual(keys({ markets: [{ id: 1, name: "黄历", data: market(), brief: brief("站稳的爱日历靠黄历择日收费") }] }), ["briefs"]));

test("步骤一直没跑成才说：额度停几个小时会恢复，登录失效另有提醒，达到上限是正常分批", () => {
  const runs = (stopped: string | null, status = "partial", every = 4) => ({ steps: [{ stage: "insights:label", runs: [0, 1, 2].map((i) => ({ status, stopped, ago: i * every })) }] });
  assert.deepEqual([keys(runs("订阅额度或频率上限：x")), keys(runs(null, "failed")), keys(runs(null)), keys(runs("登录失效：x")), keys(runs("达到本次调用上限 100"))], [["steps"], ["steps"], [], [], []]);
  assert.deepEqual(keys(runs("订阅额度或频率上限：x", "partial", 0.5)), []);
  assert.deepEqual([keys({ briefs: { due: 3, days: 5 } }), keys({ briefs: { due: 3, days: 1 } })], [["briefs-due"], []]);
});
