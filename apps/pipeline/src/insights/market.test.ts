import assert from "node:assert/strict";
import { test } from "node:test";
import { marketOf, parseSearch, searchUrl } from "./market.ts";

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
  assert.deepEqual(r[0], { appId: 1, name: "A", genre: 6008, released: "2026-03-01", ratings: 120, price: 0.99, currency: "USD" });
  assert.deepEqual(r[1], { appId: 3, name: "C", genre: null, released: null, ratings: 0, price: 0, currency: null });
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
