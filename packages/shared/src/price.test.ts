import assert from "node:assert/strict";
import { test } from "node:test";
import { ladder, periodOf, priceLine } from "./price.ts";

test("内购名称里认周期，认不出的不猜", () => {
  assert.equal(periodOf("Pro Weekly"), "week");
  assert.equal(periodOf("連續包月"), "month");
  assert.equal(periodOf("年間プラン"), "year");
  assert.equal(periodOf("永久会员"), "lifetime");
  assert.equal(periodOf("3 months"), "quarter");
  assert.equal(periodOf("100 credits"), null);
  assert.equal(periodOf("12-Month Plan (Basic)"), "year");
  assert.equal(periodOf("ペアケアプレミアム 12ヶ月プラン 1ヶ月無料"), "year");
  assert.equal(periodOf("6-Month Plan"), "half");
  assert.equal(periodOf("半年会员"), "half");
  assert.equal(periodOf("个人版·大会员-3年SVIP"), null);
  assert.equal(periodOf("1-month plan"), "month");
  assert.equal(periodOf("1 Year Pro"), "year");
  assert.equal(periodOf("2026年度会员"), "year");
  assert.equal(periodOf("5500豆（有效期7天）"), null);
  assert.equal(periodOf("Yearbook Express LE"), null);
  assert.equal(periodOf("年度运势报告"), null);
  assert.equal(periodOf("恢复7天轨迹"), null);
  assert.equal(periodOf("CleanX: 7 Day FREE Trial"), null);
  assert.equal(periodOf("7日間のお試し"), null);
  assert.equal(periodOf("连续包季（7天免费）"), "quarter");
  assert.equal(periodOf("EPIK PRO 7日間登録"), "week");
});

test("同一周期几档价取中间那档，免费的不算", () => {
  const x = (name: string, price: number) => ({ name, price, priceText: `$${price}` });
  assert.deepEqual(ladder([x("Yearly", 19.99), x("Yearly offer", 9.99), x("Annual", 39.99), x("Monthly", 0)]), { year: { price: 19.99, text: "$19.99" } });
  assert.deepEqual(ladder(null), {});
});

test("一行写清怎么收费：下载价、各周期、认不出周期的最低价；日元不写 ¥", () => {
  const x = (name: string, price: number) => ({ name, price, priceText: "" });
  assert.equal(priceLine({ iap: [x("Weekly", 6.99), x("Lifetime", 49), x("Coins", 4.99), x("Subscription", 1.99)], iapCc: "us", price: 0, currency: "USD" }), "周$6.99，买断$49，另有内购$1.99起");
  assert.equal(priceLine({ iap: [x("年間プラン", 5800)], iapCc: "jp", price: 0, currency: "JPY" }), "年5,800日元");
  assert.equal(priceLine({ iap: null, iapCc: null, price: 15, currency: "CNY" }), "下载¥15");
  assert.equal(priceLine({ iap: null, iapCc: null, price: 0, currency: "USD" }), "");
});
