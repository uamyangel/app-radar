import assert from "node:assert/strict";
import { test } from "node:test";
import { candidatesOf, marketOf, parseSearch, relevanceOf, searchUrl } from "./market.ts";

const hit = (appId: number, genre: number, released: string, ratings: number, price = 0) =>
  ({ appId, name: `a${appId}`, genre, released, ratings, price, currency: "USD" });

test("搜索：日本区带 lang，词要编码", () => {
  assert.equal(searchUrl("film camera", "us"), "https://itunes.apple.com/search?term=film%20camera&country=us&entity=software&limit=200");
  assert.ok(searchUrl("フィルムカメラ", "jp").endsWith("&lang=ja_jp"));
});

test("搜索结果：缺字段按 0 / null，非 software 的丢掉", () => {
  const text = JSON.stringify({ results: [
    { trackId: 1, trackName: "A", primaryGenreId: 6008, releaseDate: "2026-03-01T08:00:00Z", userRatingCount: 120, price: 0.99, currency: "USD" },
    { trackId: 2, trackName: "B", kind: "mac-software" },
    { trackId: 3, trackName: "C" },
  ] });
  const r = parseSearch(text);
  assert.equal(r.length, 2);
  assert.deepEqual(r[0], { appId: 1, name: "A", genre: 6008, released: "2026-03-01", ratings: 120, price: 0.99, currency: "USD", desc: "", developer: "" });
  assert.deepEqual(r[1], { appId: 3, name: "C", genre: null, released: null, ratings: 0, price: 0, currency: null, desc: "", developer: "" });
});

test("分母：只算同主品类、去重；12 个月内新上架按评分分档", () => {
  const hits = [
    hit(1, 6008, "2015-06-01", 120000), // 老大
    hit(2, 6008, "2026-05-01", 1500, 2.99),
    hit(3, 6008, "2026-02-01", 150),
    hit(4, 6008, "2026-10-01", 3),
    hit(4, 6008, "2026-10-01", 3), // 两个词搜到同一个
    hit(5, 6014, "2026-10-01", 9999), // 游戏
    hit(6, 6017, "2026-10-01", 9999), // 别的品类
    hit(7, 6008, "2025-12-10", 500), // 刚好 12 个月外
  ];
  const m = marketOf(hits, new Set([6008, 6014]), "2026-12-11");
  assert.equal(m.total, 5);
  assert.equal(m.new12m, 3);
  assert.equal(m.new12m100, 2);
  assert.equal(m.new12m1000, 1);
  assert.equal(m.paid, 1);
  assert.equal(m.top[0]!.appId, 1);
  assert.deepEqual(m.winners.map((w) => w.appId), [2, 3]);
  // 不知道成员品类时不过滤（只排除游戏）
  assert.equal(marketOf(hits, new Set(), "2026-12-11").total, 6);
});

test("候选：同主品类、去重，12 个月内的新 App 和评分过 1000 的老 App，按评分排", () => {
  const hits = [
    { ...hit(1, 6008, "2015-06-01", 120000), desc: "old", developer: "A" },
    { ...hit(2, 6008, "2026-05-01", 1500), desc: "new", developer: "B" },
    { ...hit(2, 6008, "2026-05-01", 1500), desc: "new", developer: "B" },
    hit(3, 6008, "2020-01-01", 500), // 老、评分少：不要
    hit(4, 6017, "2026-10-01", 9), // 别的品类
    hit(5, 6008, "2026-10-01", 3),
  ];
  const c = candidatesOf(hits, new Set([6008]), "2026-12-11");
  assert.deepEqual(c.map((x) => x.appId), [1, 2, 5]);
  assert.equal(c[0]!.desc, "old");
});

test("相关性：只在认定的同一类里算新进场、跑出率、老产品和集中度", () => {
  const cands = [
    { appId: 1, name: "老大", desc: "", developer: "", released: "2015-06-01", ratings: 9000, price: 0, currency: "USD" },
    { appId: 2, name: "新秀", desc: "", developer: "", released: "2026-05-01", ratings: 800, price: 2.99, currency: "USD" },
    { appId: 3, name: "新人", desc: "", developer: "", released: "2026-10-01", ratings: 20, price: 0, currency: "USD" },
    { appId: 4, name: "无关", desc: "", developer: "", released: "2026-10-01", ratings: 50000, price: 0, currency: "USD" },
  ];
  const r = relevanceOf(cands, new Set([1, 2, 3]), "2026-12-11", true);
  assert.equal(r.checked, 4);
  assert.equal(r.new12m, 2);
  assert.equal(r.new12m100, 1);
  assert.equal(r.established, 1);
  assert.equal(r.top3Share, 1);
  assert.deepEqual(r.winners.map((w) => w.appId), [2]);
  assert.deepEqual(r.leaders.map((w) => w.appId), [1, 2, 3]);
  assert.equal(r.capped, true);
  assert.equal(relevanceOf(cands, new Set(), "2026-12-11", false).top3Share, null);
});
