import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { InsufficientBalance, isPeak, Llm } from "./llm.ts";

test("DeepSeek 高峰时段：周一至五 UTC 01–04、06–10 点", () => {
  const at = (iso: string) => isPeak(new Date(iso));
  assert.equal(at("2026-11-23T00:59:00Z"), false); // 周一，高峰前
  assert.equal(at("2026-11-23T01:00:00Z"), true);
  assert.equal(at("2026-11-23T03:59:00Z"), true);
  assert.equal(at("2026-11-23T04:00:00Z"), false); // 两段高峰之间
  assert.equal(at("2026-11-23T06:30:00Z"), true);
  assert.equal(at("2026-11-23T10:00:00Z"), false);
  assert.equal(at("2026-11-23T15:17:00Z"), false); // AI 定时（UTC 10:17）晚 5 小时，仍在非高峰
  assert.equal(at("2026-11-22T02:00:00Z"), false); // 周日全天非高峰
  assert.equal(at("2026-11-21T07:00:00Z"), false); // 周六全天非高峰
});

test("余额不足（402）：只请求一次就抛出，不当成网络错误重试", async () => {
  const real = globalThis.fetch;
  let n = 0;
  globalThis.fetch = (async () => { n++; return new Response("{}", { status: 402 }); }) as typeof fetch;
  try {
    const cfg = { llm: { model: "m", daily_budget_cny: 7, usd_cny: 7, pricing: {} } };
    const llm = new Llm({ cfg, db: null, allowPeak: true } as never, { stats: {}, error: () => {} } as never, "k");
    await assert.rejects(llm.json(z.object({}), [], 10), InsufficientBalance);
    assert.equal(n, 1);
  } finally { globalThis.fetch = real; }
});
