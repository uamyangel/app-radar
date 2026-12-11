import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluate } from "./events.ts";

const cfg = {
  check_days: [30, 90],
  rising: { min_age_days: 14, max_age_days: 730, min_ratings: 300, min_grossing_days: 5, top_per_country: 30, held_ratio: 0.5 },
  paid_new: { min_age_days: 7, max_age_days: 120, max_ratings: 300, paid_top: 10, grossing_top: 50, min_days: 5, top_per_country: 25, held_paid_top: 25, held_grossing_top: 100 },
};
const first = { age: 100, ratings: 1000, per_day: 10, per_day_7d: 40, rank: 1, rating_avg: 4.5, best_rank: 5, best_chart: "6008:grossing", suspicious: null, older_apps: [] };
const ev = { kind: "rising" as const, first, detected_on: "2026-11-01", rc: 1000 + 30 * 25, on: "2026-12-01", best_rank: 9, today: "2026-12-01", paid: null, gross: 40, charted: true };

test("起量：触发以来日均 ≥ 触发时近 7 天日均的一半，算还在涨", () => {
  const c = evaluate(ev, cfg);
  assert.equal(c.per_day_since, 25);
  assert.equal(c.held, true);
  assert.equal(evaluate({ ...ev, rc: 1000 + 30 * 15 }, cfg).held, false);
});

test("起量：掉出榜单但评分还在涨，不算停涨（机会 App 每天都查评分）", () => {
  const c = evaluate({ ...ev, charted: false, gross: null }, cfg);
  assert.equal(c.dropped, false);
  assert.equal(c.held, true);
});

test("起量：一周以上没有评分数据，算查不到", () => {
  const c = evaluate({ ...ev, on: "2026-11-20" }, cfg);
  assert.equal(c.dropped, true);
  assert.equal(c.held, false);
});

test("付费新品：还在付费榜前 25 或畅销榜前 100 就算站住", () => {
  const p = { ...ev, kind: "paid_new" as const, paid: 20, gross: null };
  assert.equal(evaluate(p, cfg).held, true);
  assert.equal(evaluate({ ...p, paid: 30, gross: 101 }, cfg).held, false);
  assert.equal(evaluate({ ...p, paid: null, gross: null, charted: false }, cfg).dropped, true);
});
