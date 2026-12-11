import assert from "node:assert/strict";
import { test } from "node:test";
import { priorityOf, type PriorityCountry } from "./priority.ts";

const base: PriorityCountry = {
  country: "us", genreId: 6008, grossingGenre: null, paidGenre: null, grossing: null, paid: null, grossing0: null, paid0: null, had0: true,
  ratings7d: null, ratings7dPrev: null, relevance: null, scale: null,
};

test("不做的领域和噪声不排", () => {
  assert.equal(priorityOf({ id: 1, verdict: "follow", noGo: "宗教（不懂）", near: false, countries: [base] }).score, null);
  assert.equal(priorityOf({ id: 1, verdict: "skip", noGo: null, near: false, countries: [base] }).excluded, "skip");
});

test("畅销榜靠前、在上升的排在只上付费榜的前面", () => {
  const up = priorityOf({ id: 1, verdict: "watch", noGo: null, near: false, countries: [{ ...base, grossing: 8, grossing0: 30 }] });
  const paid = priorityOf({ id: 2, verdict: "follow", noGo: null, near: false, countries: [{ ...base, paid: 3, paid0: 3 }] });
  assert.ok(up.score! > paid.score!);
  assert.ok(up.reasons.some((r) => r.includes("畅销榜 #8")));
});

test("规模：最大的成员换算成畅销榜第几名；每周新增评分不到 20 的算量小", () => {
  const curve = Array.from({ length: 100 }, (_, i) => Math.round(1000 / (i + 1)) + 20);
  const scale = { genreId: 6008, grossing10: 100, grossing50: 20, grossing100: 10, paid10: 0, paid50: 0, curve };
  const big = priorityOf({ id: 1, verdict: "follow", noGo: null, near: false, countries: [{ ...base, grossing: 8, ratings7d: 900, ratings7dMax: 140, scale }] });
  assert.equal(big.equivRank, 9);
  assert.equal(big.small, false);
  const tiny = priorityOf({ id: 2, verdict: "follow", noGo: null, near: false, countries: [{ ...base, paid: 3, ratings7d: 2, ratings7dMax: 2, scale }] });
  assert.equal(tiny.small, true);
  // 评分很少的品类：曲线不可用，不换算；量够就不算小
  const sparse = priorityOf({ id: 3, verdict: "follow", noGo: null, near: false, countries: [{ ...base, grossing: 40, ratings7d: 50, scale: { ...scale, curve: Array(100).fill(3) } }] });
  assert.equal(sparse.equivRank, null);
  assert.equal(sparse.small, false);
});
