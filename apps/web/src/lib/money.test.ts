import assert from "node:assert/strict";
import { test } from "node:test";
import { ageOf, chartNote, shortName, trend } from "./money.ts";

test("App 名称去掉后面堆的关键词，不切断本来的名字", () => {
  assert.equal(shortName("水印相机-时间地点和工作水印,相机记录"), "水印相机");
  assert.equal(shortName("Whipp: Meal Planner & Recipes"), "Whipp");
  assert.equal(shortName("Doka相机 - AI构图与人像拍照"), "Doka相机");
  assert.equal(shortName("X-Plane Mobile"), "X-Plane Mobile");
});

test("涨跌：两头都小的不写，接近的写持平，三倍以上写倍数，十倍以上不写几倍；现在没收入的不写", () => {
  assert.equal(trend(900, 100), null);
  assert.equal(trend(5000, null), null);
  assert.deepEqual(trend(10_300, 10_000), { text: "三周持平", dir: 0 });
  assert.deepEqual(trend(15_000, 10_000), { text: "三周涨50%", dir: 1 });
  assert.deepEqual(trend(6000, 10_000), { text: "三周跌40%", dir: -1 });
  assert.deepEqual(trend(45_000, 10_000), { text: "三周涨到4.5倍", dir: 1 });
  assert.deepEqual(trend(45_000, 12), { text: "三周涨到10倍以上", dir: 1 });
  assert.equal(trend(0, 10_000), null);
  // 比三周前涨了，但这一周在跌：直说，不写涨
  assert.deepEqual(trend(8700, 2000, 75_000), { text: "冲高后回落", dir: 0 });
  assert.deepEqual(trend(8700, null, 75_000), { text: "冲高后回落", dir: 0 });
  assert.deepEqual(trend(6000, 10_000, 3000), { text: "跌后回升", dir: 0 });
  assert.deepEqual(trend(6000, 10_000, 9000), { text: "三周跌40%", dir: -1 });
});

test("上架多久、上榜天数", () => {
  assert.equal(ageOf("2026-12-13", "2026-12-23"), "上架10天");
  assert.equal(ageOf("2026-06-12", "2026-12-23"), "上架6个月");
  assert.equal(ageOf("2016-12-23", "2026-12-23"), "上架10年");
  assert.equal(chartNote({ days: 2, last: "2026-12-23" }, "2026-12-23"), "近30天只上榜2天");
  assert.equal(chartNote({ days: 20, last: "2026-12-09" }, "2026-12-23"), "12-10起不在榜");
  assert.equal(chartNote({ days: 20, last: "2026-12-23" }, "2026-12-23"), "");
});
