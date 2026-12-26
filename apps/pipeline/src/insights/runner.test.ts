import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { z } from "zod";
import { CallFailed, claudeLogin, classify, complete, LoginExpired, QuotaExceeded } from "./providers.ts";
import { ask, makeCtx, recordStep, stepStatus, tryAsk } from "./runner.ts";

// 格式不对的原文会存下来：测试的别混进真的日志目录
process.env.INSIGHTS_BAD_DIR = mkdtempSync(join(tmpdir(), "bad-"));
const ctx = () => makeCtx({ cfg: {} as never, db: {} as never, provider: "claude", model: undefined, countries: [], genres: null, maxCalls: 100, concurrency: 1 });
const Out = z.object({ ok: z.boolean() });
const says = (f: () => string) => (async () => ({ text: f(), costUsd: 0 })) as unknown as typeof complete;
const fails = (msg: string) => says(() => { throw classify(msg); });

test("命令行的报错认得出是登录、额度，还是别的（前三句是真出现过的原话）", () => {
  const kind = (s: string) => { const e = classify(s); return e instanceof LoginExpired ? "login" : e instanceof QuotaExceeded ? "quota" : "other"; };
  assert.deepEqual(["Not logged in · Please run /login", "You've hit your 5-hour limit · resets 2:30am (Asia/Shanghai)", "Claude AI usage limit reached", "OAuth token has expired", "Invalid API key · Please run /login", "HTTP 429 too many requests", "ECONNRESET", "exit 1: segmentation fault"].map(kind),
    ["login", "quota", "quota", "login", "login", "quota", "other", "other"]);
});

test("登录状态：没登录时命令以非零退出，也读得出来；读不懂的当不知道，照常跑", () => {
  assert.equal(claudeLogin(() => '{"loggedIn":true,"loginExpiresAt":"2026-12-28T02:27:00Z"}')!.expires!.toISOString(), "2026-12-28T02:27:00.000Z");
  assert.deepEqual(claudeLogin(() => { throw Object.assign(new Error("exit 1"), { stdout: '{"loggedIn":false}' }); }), { ok: false, expires: null });
  assert.equal(claudeLogin(() => { throw new Error("ENOENT"); }), null);
});

test("登录失效：第一次就停，不逐个去试；只停 Claude，Cursor 的步骤照跑", async () => {
  const c = ctx();
  assert.equal(await ask(c, Out, "", "", 1, fails("Not logged in · Please run /login")), null);
  assert.equal(c.calls, 1);
  assert.match(c.stopped!, /登录失效/);
  assert.equal(await ask(c, Out, "", "", 1, says(() => '{"ok":true}')), null);
  assert.equal(c.calls, 1);
  c.provider = "cursor";
  assert.equal(c.stopped, null);
  assert.deepEqual(await ask(c, Out, "", "", 1, says(() => '{"ok":true}')), { ok: true });
});

test("不认得的报错连着六次也停；中间成功过一次就重新数", async () => {
  const c = ctx();
  for (let i = 0; i < 3; i++) await ask(c, Out, "", "", 1, fails("weird"));
  assert.equal(c.calls, 6);
  assert.match(c.stopped!, /连着 6 次/);
  const d = ctx();
  for (let i = 0; i < 5; i++) { await ask(d, Out, "", "", 1, fails("weird")); await ask(d, Out, "", "", 1, says(() => '{"ok":true}')); }
  assert.equal(d.stopped, null);
});

test("回答了但格式不对，不算订阅坏了，记进没得到回答的次数", async () => {
  const c = ctx();
  for (let i = 0; i < 8; i++) await ask(c, Out, "", "", 1, says(() => "不是 JSON"));
  assert.deepEqual([c.stopped, c.missed], [null, 8]);
  assert.ok(new CallFailed("x") instanceof Error);
});

test("没得到回答时分得清：没调通的下次再试，格式不对的才算写不出来", async () => {
  const why = async (call: typeof complete) => (await tryAsk(ctx(), Out, "", "", 1, call)).why;
  assert.deepEqual([await why(fails("weird")), await why(fails("Not logged in")), await why(says(() => "不是 JSON")), await why(says(() => '{"ok":1}')), await why(says(() => '{"ok":true}'))], ["call", "call", "format", "format", undefined]);
});

test("命令不存在、没读完输入就退出：都算没调通，进程不崩", async () => {
  const path = process.env.PATH;
  try {
    process.env.PATH = "/nonexistent";
    await assert.rejects(complete("claude", undefined, "", "x"), CallFailed);
    const dir = mkdtempSync(join(tmpdir(), "stub-"));
    writeFileSync(join(dir, "claude"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    process.env.PATH = `${dir}:/bin`;
    await assert.rejects(complete("claude", undefined, "", "x".repeat(5_000_000)), CallFailed);
    rmSync(dir, { recursive: true });
  } finally { process.env.PATH = path; }
});

test("汉字被切在两块输出之间也不会变成乱码", async () => {
  const path = process.env.PATH, dir = mkdtempSync(join(tmpdir(), "stub-"));
  try {
    // 「好」的三个字节分两次写出来
    writeFileSync(join(dir, "claude"), `#!/bin/sh\nprintf '{"result":"\\345\\245'\nsleep 0.3\nprintf '\\275"}'\n`, { mode: 0o755 });
    process.env.PATH = `${dir}:/bin:/usr/bin`;
    assert.equal((await complete("claude", undefined, "", "x")).text, "好");
  } finally { process.env.PATH = path; rmSync(dir, { recursive: true }); }
});

test("步骤的状态按实际结果定：有没做成的就不是 ok", () => {
  const at = (o: object) => stepStatus({ stopped: null, missed: 0, failed: 0, ...o });
  assert.deepEqual([at({}), at({ failed: 1 }), at({ missed: 1 }), at({ stopped: "登录失效" })], ["ok", "partial", "partial", "partial"]);
});

test("订阅停用了，不调 AI 的步骤照样记 ok：不然一直算有待办，每 30 分钟重跑一遍", async () => {
  const rows: { stage: string; status: string }[] = [], c = ctx();
  c.db = { insert: () => ({ values: async (x: never) => { rows.push(x); } }) } as never;
  await ask(c, Out, "", "", 1, fails("usage limit reached"));
  await recordStep(c, "events", new Date(), {}, "ok");
  await recordStep(c, "label", new Date(), {});
  assert.deepEqual(rows.map((r) => [r.stage, r.status]), [["insights:events", "ok"], ["insights:label", "partial"]]);
});
