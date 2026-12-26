import assert from "node:assert/strict";
import { test } from "node:test";
import { crossOrigin } from "./write.ts";

const from = (origin?: string) => crossOrigin(new Request("https://x.dev/api/favorites/1", { method: "PUT", headers: origin === undefined ? {} : { Origin: origin } }))?.status ?? null;

test("写接口只收同源请求；Origin 是字面的 null 或解析不了时拒绝，不报 500", () => {
  assert.deepEqual([from(), from("https://x.dev"), from("https://evil.dev"), from("null"), from("abc")], [null, null, 403, 403, 403]);
});
