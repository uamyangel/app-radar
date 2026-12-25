import assert from "node:assert/strict";
import { test } from "node:test";
import { coreFeature, coreSnippet, modelSnippet, notesKind, priceMoves, stripBoilerplate } from "./digest.ts";

const iap = (name: string, price: number) => ({ name, price, priceText: `$${price}` });
const base = { iap: [iap("1 Year", 19.99)], iap0: [iap("1 Year", 19.99)], price: 0, price0: 0, currency: "USD" };

test("价格变化：没变就是空；只差几分钱的汇率微调不算；有一次没查到就不比", () => {
  assert.deepEqual(priceMoves(base), []);
  assert.deepEqual(priceMoves({ ...base, iap: [iap("1 Year", 19.79)] }), []);
  assert.deepEqual(priceMoves({ ...base, iap0: null }), []);
});

test("价格变化：下载价、改价、多了一档、新内购", () => {
  assert.deepEqual(priceMoves({ ...base, price: 2.99, iap: [iap("1 year", 29.99)] }), ["下载价免费 → 2.99 USD", "1 year $19.99 → $29.99"]);
  assert.deepEqual(priceMoves({ ...base, iap: [iap("1 Year", 19.99), iap("1 Year", 39.99)] }), ["1 Year多了一档$39.99"]);
  assert.deepEqual(priceMoves({ ...base, iap: [iap("1 Year", 19.99), iap("Lifetime", 49.99)] }), ["新内购Lifetime $49.99"]);
});

test("价格变化：同名的好几档换了顺序不是改价（2026-12-25 Onpose 误报）", () => {
  const pro = (...ps: number[]) => ps.map((p) => iap("Onpose Pro", p));
  assert.deepEqual(priceMoves({ ...base, iap0: pro(29.99, 39.99, 39.99, 29.99, 19.99), iap: pro(29.99, 39.99, 19.99, 39.99, 29.99) }), []);
  assert.deepEqual(priceMoves({ ...base, iap0: pro(29.99, 39.99, 39.99, 29.99), iap: pro(29.99, 39.99, 39.99, 29.99, 19.99) }), ["Onpose Pro多了一档$19.99"]);
  // 三档里换掉一档
  assert.deepEqual(priceMoves({ ...base, iap0: pro(29.99, 39.99), iap: pro(39.99, 24.99) }), ["Onpose Pro $29.99 → $24.99"]);
});

test("价格变化：见过的价位消失又回来不报；只是不见了不报；名单列满时新露面的不当成新增", () => {
  assert.deepEqual(priceMoves({ ...base, iap0: [iap("Monthly", 13)], iap: [iap("Monthly", 13), iap("Monthly", 20)], known: [iap("Monthly", 20)] }), []);
  assert.deepEqual(priceMoves({ ...base, iap0: [iap("A", 1), iap("B", 2)], iap: [iap("A", 1)] }), []);
  const ten = Array.from({ length: 10 }, (_, i) => iap(`P${i}`, i + 1));
  assert.deepEqual(priceMoves({ ...base, iap0: ten, iap: [...ten.slice(1), iap("New", 99)] }), []);
  assert.deepEqual(priceMoves({ ...base, iap0: ten, iap: [...ten.slice(1), iap("New", 99)], watched: 13 }), ["内购名单里新露面New $99（名单只列10个，可能早就有）"]);
  // 列满了，但同一个名字前后都只有一档、价格变了，是改价
  assert.deepEqual(priceMoves({ ...base, iap0: ten, iap: [...ten.slice(1), iap("P0", 9)] }), ["P0 $1 → $9"]);
});

test("notesKind：只修 bug 的不列，提到收费的标出来", () => {
  assert.equal(notesKind("Bug fixes and performance improvements."), "trivial");
  assert.equal(notesKind("修复了一些已知问题，优化体验"), "trivial");
  assert.equal(notesKind("軽微な不具合の修正"), "trivial");
  assert.equal(notesKind(null), "trivial");
  assert.equal(notesKind("Photogenik 3 is here. And Photogenik is now free to use"), "model");
  assert.equal(notesKind("此外：订阅页面更简洁，相机也更稳定。"), "model");
  assert.equal(notesKind("New in Pozea 1.9 • Pozea now speaks French • Bug fixes and performance improvements."), "normal");
});

test("modelSnippet：截出提到收费的那一段", () => {
  const long = `${"New poses for the holidays. ".repeat(8)}And Photogenik is now free to use, no subscription.`;
  const s = modelSnippet(long, 60);
  assert.match(s, /free to use/);
  assert.ok(s.startsWith("…"));
});

test("构图功能：修 bug、提速的句子不算，功能句子截出来", () => {
  assert.equal(coreFeature("New in 1.0.3 - Fixed an issue where the app could close while scrolling through compositions - Improved stability when receiving many photos while shooting together - Composition lists now load faster"), false);
  const pg = "Photogenik 3 is here. Hand your phone to anyone and our camera guide shows them exactly how to frame you. And Photogenik is now free to use";
  assert.equal(coreFeature(pg), true);
  assert.ok(coreSnippet(pg).startsWith("Hand your phone"));
  assert.equal(coreFeature("升级全新 AI 构图与动态对准"), true);
});

test("只修 bug：逐句判断，加了东西的不算", () => {
  assert.equal(notesKind("Performance and user experience improvements."), "trivial");
  assert.equal(notesKind("New in 1.0.3 - Fixed an issue where the app could close while scrolling through compositions - Improved stability when receiving many photos while shooting together - Composition lists now load faster"), "trivial");
  assert.equal(notesKind("针对上个版本的细节进行优化"), "trivial");
  assert.equal(notesKind("Fixed bugs. Added AI framing with live feedback."), "normal");
});

test("构图功能：换示例照片、教程的内容刷新不算", () => {
  assert.equal(coreFeature("更新了 Romy 英文人像构图教程的示例照片和取景引导。"), false);
});

test("套话：没碰不做的领域、和竞品不同赛道、不靠大公司资源都去掉，相关的竞品和可借的机制留下", () => {
  assert.equal(stripBoilerplate("名次可能只是每天几单，信号刚冒头。也不是你正在盯的相机类竞品。"), "名次可能只是每天几单，信号刚冒头。");
  assert.equal(stripBoilerplate("现在分不开。你不做的领域里没有它。"), "现在分不开。");
  assert.equal(stripBoilerplate("还看不出持续付费。也和你盯的竞品不是同一赛道。"), "还看不出持续付费。");
  assert.equal(stripBoilerplate("看不出是谁在买。这个领域你没有排除，也不和你盯的竞品同赛道。"), "看不出是谁在买。");
  assert.equal(stripBoilerplate("靠的是 Apple Watch 的 HRV 数据，不靠大公司资源，国内要算法备案是门槛。"), "靠的是 Apple Watch 的 HRV 数据，国内要算法备案是门槛。");
  assert.equal(stripBoilerplate("说明有人愿意按月付钱，而且不靠大公司导流。"), "说明有人愿意按月付钱。");
  assert.equal(stripBoilerplate("需求看得到。其中 Doka 相机是你正在盯的竞品。"), "需求看得到。其中 Doka 相机是你正在盯的竞品。");
  assert.equal(stripBoilerplate("你不做开发者工具，可以借走的机制是：手机只负责审批。"), "你不做开发者工具，可以借走的机制是：手机只负责审批。");
});
