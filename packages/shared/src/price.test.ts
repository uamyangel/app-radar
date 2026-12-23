import assert from "node:assert/strict";
import { test } from "node:test";
import { ladder, periodOf } from "./price.ts";

test("内购名称里认周期，认不出的不猜", () => {
  assert.equal(periodOf("Pro Weekly"), "week");
  assert.equal(periodOf("連續包月"), "month");
  assert.equal(periodOf("年間プラン"), "year");
  assert.equal(periodOf("永久会员"), "lifetime");
  assert.equal(periodOf("3 months"), "quarter");
  assert.equal(periodOf("100 credits"), null);
});

test("同一周期几档价取中间那档，免费的不算", () => {
  const x = (name: string, price: number) => ({ name, price, priceText: `$${price}` });
  assert.deepEqual(ladder([x("Yearly", 19.99), x("Yearly offer", 9.99), x("Annual", 39.99), x("Monthly", 0)]), { year: { price: 19.99, text: "$19.99" } });
  assert.deepEqual(ladder(null), {});
});
