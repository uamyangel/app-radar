import assert from "node:assert/strict";
import { test } from "node:test";
import { loginNotice, nextFailures, stepsFor, type Pending } from "./auto.ts";

test("失败通知：第 3 次连续失败才通知，之后不重复", () => {
  assert.deepEqual(nextFailures(0, false, "x"), { n: 1, notice: null });
  assert.deepEqual(nextFailures(1, false, "x"), { n: 2, notice: null });
  const third = nextFailures(2, false, "CONNECTION_CLOSED");
  assert.equal(third.n, 3);
  assert.match(third.notice!, /连续 3 次失败：CONNECTION_CLOSED/);
  assert.deepEqual(nextFailures(3, false, "x"), { n: 4, notice: null });
});

test("恢复通知：通知过失败后第一次成功才发", () => {
  assert.deepEqual(nextFailures(0, true, ""), { n: 0, notice: null });
  assert.deepEqual(nextFailures(2, true, ""), { n: 0, notice: null });
  assert.deepEqual(nextFailures(3, true, ""), { n: 0, notice: "自动分析恢复正常（之前连续失败 3 次）" });
  assert.deepEqual(nextFailures(5, true, ""), { n: 0, notice: "自动分析恢复正常（之前连续失败 5 次）" });
});

const idle: Pending = { stale: false, unlabeled: 0, undescribed: 0, supply: 0, briefs: 0, checks: 0, weekly: false };
test("没有要做的就不跑；只剩 Claude 才能做的活、又没登录，也不跑", () => {
  assert.deepEqual(stepsFor(idle, true), []);
  assert.deepEqual(stepsFor({ ...idle, briefs: 3 }, false), []);
  assert.deepEqual(stepsFor({ ...idle, briefs: 3 }, true), ["briefs", "weekly", "health"]);
});
test("只跑用得上的步骤：没有新数据就不重跑事件和复核", () => {
  assert.equal(stepsFor({ ...idle, unlabeled: 2 }, true).includes("events"), false);
  assert.equal(stepsFor({ ...idle, supply: 1 }, true).includes("money"), false);
  const full = stepsFor({ ...idle, stale: true }, true);
  for (const x of ["money", "markets", "briefs", "events", "checks", "trends", "health"]) assert.ok(full.includes(x), x);
  // 新数据来了、Claude 没登录：别的照跑，简报那步自己会跳过
  assert.ok(stepsFor({ ...idle, stale: true }, false).includes("markets"));
});
test("登录快到期提前三天说，失效了直说；查不到状态、长期 token 没有到期时间的不打扰", () => {
  const now = Date.parse("2026-12-25T10:00:00+08:00"), at = (s: string) => loginNotice({ ok: true, expires: new Date(s) }, now)?.text ?? null;
  assert.match(at("2026-12-28T09:27:00+08:00")!, /到期.*claude auth login/);
  assert.equal(at("2026-12-30T10:27:00+08:00"), null);
  assert.match(at("2026-12-25T09:00:00+08:00")!, /已失效/);
  const out = loginNotice({ ok: false, expires: null }, now)!;
  assert.match(out.text, /已失效/);
  // 当天早上提醒过快到期，失效时还要再说一次
  assert.notEqual(out.key, loginNotice({ ok: true, expires: new Date("2026-12-26T09:00:00+08:00") }, now)!.key);
  assert.deepEqual([loginNotice(null, now), loginNotice({ ok: true, expires: null }, now)], [null, null]);
});
