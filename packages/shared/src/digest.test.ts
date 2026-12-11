import assert from "node:assert/strict";
import { test } from "node:test";
import { modelSnippet, notesKind, storeDiff } from "./digest.ts";

const iap = (name: string, price: number) => ({ name, price, priceText: `$${price}` });
const base = { sub: "A", sub0: "A", iap: [iap("1 Year", 19.99)], iap0: [iap("1 Year", 19.99)], price: 0, price0: 0, currency: "USD" };

test("商店页变化：没变就是空", () => {
  assert.deepEqual(storeDiff(base), []);
});

test("商店页变化：副标题、买断价、内购改价", () => {
  const d = storeDiff({ ...base, sub: "B", price: 2.99, iap: [iap("1 year", 29.99)] });
  assert.equal(d.length, 3);
  assert.match(d[0]!, /副标题「A」→「B」/);
  assert.match(d[1]!, /买断价 0 → 2.99 USD/);
  assert.match(d[2]!, /内购改价：1 year \$19.99 → \$29.99/);
});

test("商店页变化：热门内购名单进出但价位没变不算；新价位才报", () => {
  assert.deepEqual(storeDiff({ ...base, iap: [iap("Annual", 19.99)] }), []);
  const d = storeDiff({ ...base, iap: [iap("1 Year", 19.99), iap("Lifetime", 49.99)] });
  assert.deepEqual(d, ["新的内购价位：Lifetime $49.99"]);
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
