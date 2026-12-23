import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSearch, searchUrl } from "./search.ts";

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
