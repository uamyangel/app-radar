import assert from "node:assert/strict";
import { test } from "node:test";
import { priorityOf, type PriorityCountry } from "./priority.ts";

const base: PriorityCountry = {
  country: "us", genreId: 6008, grossing: null, paid: null, grossing0: null, paid0: null, had0: true,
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

test("规模参照太小时不算倍数", () => {
  const scale = { genreId: 6000, grossing10: 9, grossing50: 3, grossing100: 1, paid10: 0, paid50: 0 };
  const p = priorityOf({ id: 1, verdict: "follow", noGo: null, near: false, countries: [{ ...base, country: "jp", grossing: 8, ratings7d: 4, scale }] });
  assert.ok(!p.reasons.some((r) => r.includes("倍")));
  assert.match(p.scaleText ?? "", /比不出来/);
});
