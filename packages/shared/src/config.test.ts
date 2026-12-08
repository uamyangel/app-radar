import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { parse } from "yaml";
import { ConfigSchema, loadConfig } from "./config.ts";

const path = fileURLToPath(new URL("../../../config.yaml", import.meta.url));
const base = () => parse(readFileSync(path, "utf8")) as Record<string, unknown>;

test("config.yaml 能通过校验，追踪名单 19 个 App，只有 Slidebox 翻全部历史", () => {
  const cfg = loadConfig(path);
  assert.equal(cfg.watch.length, 19);
  assert.deepEqual(cfg.watch.find((w) => w.id === 6479338276)?.countries, ["cn"]);
  assert.deepEqual(cfg.watch.filter((w) => w.full_history).map((w) => w.id), [984305203]);
});

test("watch：不写时为空名单", () => {
  const raw = base();
  delete raw.watch;
  assert.deepEqual(ConfigSchema.parse(raw).watch, []);
});

test("watch：拒绝重复 ID、未知国家、空国家列表、非整数 ID", () => {
  const bad = [
    [{ id: 1, countries: ["us"] }, { id: 1, countries: ["jp"] }],
    [{ id: 1, countries: ["kr"] }],
    [{ id: 1, countries: [] }],
    [{ id: "1", countries: ["us"] }],
  ];
  for (const watch of bad) assert.equal(ConfigSchema.safeParse({ ...base(), watch }).success, false, JSON.stringify(watch));
});
