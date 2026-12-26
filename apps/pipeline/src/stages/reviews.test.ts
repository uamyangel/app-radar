import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchWeb } from "./reviews.ts";

const page = (from: number, next: boolean) => JSON.stringify({ ...(next ? { next: "/x" } : {}), data: Array.from({ length: 20 }, (_, i) => ({ id: `${from + i}`, attributes: { date: "2026-12-20T00:00:00Z", rating: 5, title: "t", review: "r" } })) });
const run = async (answers: { status: number; text?: string }[]) => {
  const ctx = { db: {}, deadline: Infinity, cfg: { reviews: { backfill_pages: 3, max_pages_per_day: 3 } }, http: { get: async () => { const a = answers.shift()!; return { ok: a.status === 200, status: a.status, text: a.text ?? "", attempts: 1 }; } } };
  const t = { cc: "us", appId: 1, backfill: true, seenBefore: true, fullHistory: false };
  const items = await fetchWeb(ctx as never, t as never, {} as never, { error: () => {} } as never);
  return { items: items?.length ?? null, done: t.backfill };
};

test("回填没翻完不记完成：第一页失败、中途失败都下次再来；没有评论（404）和翻到底的算完成", async () => {
  assert.deepEqual(await run([{ status: 500 }]), { items: null, done: false });
  assert.deepEqual(await run([{ status: 200, text: page(0, true) }, { status: 429 }]), { items: 20, done: false });
  assert.deepEqual(await run([{ status: 200, text: page(0, true) }, { status: 200, text: "坏的" }]), { items: 20, done: false });
  assert.deepEqual(await run([{ status: 404 }]), { items: null, done: true });
  assert.deepEqual(await run([{ status: 200, text: page(0, true) }, { status: 200, text: page(20, false) }]), { items: 40, done: true });
});
