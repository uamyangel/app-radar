import assert from "node:assert/strict";
import { test } from "node:test";
import { ladder, periodOf, priceIn, priceLine } from "./price.ts";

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
  assert.equal(priceLine({ iap: [x("Weekly", 6.99), x("Lifetime", 49), x("Coins", 4.99), x("Subscription", 1.99)], iapCc: "us", price: 0, currency: "USD" }), "周$6.99，买断$49，另有内购$1.99–4.99");
  assert.equal(priceLine({ iap: [x("年間プラン", 5800)], iapCc: "jp", price: 0, currency: "JPY" }), "年5,800日元");
  assert.equal(priceLine({ iap: [x("Annual", 29.99), x("Yearly Pro", 39.99), x("Monthly", 9.9), x("Monthly Max", 999)], iapCc: "us", price: 0, currency: "USD" }), "月$9.90–999，年$29.99–39.99");
  assert.equal(priceLine({ iap: [x("年間A", 5800), x("年間B", 9800)], iapCc: "jp", price: 0, currency: "JPY" }), "年5,800–9,800日元");
  assert.equal(priceLine({ iap: null, iapCc: null, price: 15, currency: "CNY" }), "下载¥15");
  assert.equal(priceLine({ iap: null, iapCc: null, price: 0, currency: "USD" }), "");
});

test("补差价不是标价；有正常标价时不看特价；同价的不写两遍", () => {
  const x = (name: string, price: number) => ({ name, price, priceText: "" });
  // 拼豆大王、美人支招、自律石头：便宜的那个是给已经订阅的人补差价用的
  assert.equal(ladder([x("终身专业版", 38), x("终身专业版·年费升级", 10)]).lifetime?.price, 38);
  assert.equal(ladder([x("终身会员", 888), x("年卡升级终身会员", 99)]).lifetime?.price, 888);
  assert.equal(ladder([x("永久版", 98), x("月订升级终身会员", 49)]).lifetime?.price, 98);
  assert.equal(ladder([x("年卡升级终身会员", 99)]).lifetime, undefined);
  assert.equal(ladder([x("终身会员 · 老用户专属", 88), x("终身会员", 199)]).lifetime?.price, 199);
  assert.equal(ladder([x("限时优惠 足迹终身会员", 98)]).lifetime?.price, 98);
  assert.equal(priceLine({ iap: [x("周会员", 12), x("Premium", 12)], iapCc: "cn", price: 0, currency: "CNY" }), "周¥12");
});

test("选了哪国就写哪国的价；那国还没抓到商店页，借别国的并写明；抓过、没有内购的不借", () => {
  const x = (name: string, price: number) => ({ name, price, priceText: "" });
  const us = { iap: [x("Weekly", 5.99)], price: 0, currency: "USD" }, jp = { iap: [x("年間プラン", 5800)], price: 0, currency: "JPY" };
  assert.equal(priceIn({ us, jp }, "jp", ["us", "jp"]).text, "年5,800日元");
  assert.equal(priceIn({ us, jp }, "all", ["us", "jp"]).text, "周$5.99");
  assert.deepEqual(((r) => [r.text, r.iapCc])(priceIn({ us: { ...us, iap: null }, jp }, "us", ["us", "jp"])), ["日本价年5,800日元", "jp"]);
  assert.equal(priceIn({ us: { iap: [], price: 4.99, currency: "USD" }, jp }, "us", ["us", "jp"]).text, "下载$4.99");
  assert.equal(priceIn({ us: { iap: [x("Coins", 1.99)], price: 4.99, currency: "USD" } }, "us", ["us"]).text, "下载$4.99，另有内购$1.99");
});
