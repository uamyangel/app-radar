/**
 * 本地订阅的 AI 命令行工具：claude（Claude Code）、cursor（cursor-agent）、codex。
 * 统一成「系统提示 + 用户输入 → 文本」。不开任何工具，在一个空目录里运行，避免读到项目文件。
 */
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const PROVIDERS = ["claude", "cursor", "codex"] as const;
export type Provider = (typeof PROVIDERS)[number];

/**
 * Cursor Ultra 里「Cursor Models」（Composer、Cursor Grok）额度很足，「Other Models」（GPT、Claude、Gemini 等）用完就按量计费。
 * 所以 cursor 默认只放行自家模型；不指定模型时用 composer-2.5-fast（基准测试 31 秒/批，质量通过）。
 * 确实要用其他模型时设环境变量 ALLOW_CURSOR_OTHER_MODELS=1。
 */
export const CURSOR_DEFAULT_MODEL = "composer-2.5-fast";
const CURSOR_OWN = /^(composer-|cursor-grok-|grok-4\.7-)/; // Cursor 设置里 Grok 4.7 归在 Cursor Models
export function checkCursorModel(model: string | undefined): string {
  const m = model ?? CURSOR_DEFAULT_MODEL;
  if (!CURSOR_OWN.test(m) && process.env.ALLOW_CURSOR_OTHER_MODELS !== "1") {
    throw new Error(`cursor 只允许自家模型（composer-*、grok-4.7-*、cursor-grok-*），${m} 会消耗 Other Models 额度或产生按量费用。确实要用请设 ALLOW_CURSOR_OTHER_MODELS=1`);
  }
  return m;
}

/** 命令行没给出回答（报错退出、输出不是 JSON、超时）。和「回答了但格式不对」分开：前者换个输入重试没有用 */
export class CallFailed extends Error {}
/** 撞到订阅额度或频率上限：这个订阅这次不再用，已完成的部分都已写库，到点了下次接着跑 */
export class QuotaExceeded extends CallFailed {}
/** 登录过期或没登录：要人来处理，重试没有用 */
export class LoginExpired extends CallFailed {}

export type Completion = { text: string; costUsd: number | null; inputTokens: number | null; outputTokens: number | null };

// 「You've hit your 5-hour limit · resets 2:30am」2026-12-12 出现过，当时没认出来，白白重试了一遍
const QUOTA_RE = /(usage|rate|hour|weekly|daily|session|opus|sonnet) limit|hit your .{0,30}limit|quota|too many requests|\b429\b|limit reached|exceeded your|credits|upgrade your plan|额度|限额/i;
// 「Not logged in · Please run /login」2026-12-25 实测；其余是各家命令行登录失效时的常见说法
const LOGIN_RE = /not logged in|not authenticated|unauthenticated|please (run \/login|log ?in|sign in)|(token|session|login|credentials?) (has |have |is |are )?(expired|invalid|revoked)|invalid (api key|authentication|credentials)|authentication[_ ](error|failed|required)|\b401\b|unauthorized|login required/i;
const WORKDIR = join(tmpdir(), "app-radar-llm");

/** 正在运行的子进程：本进程不管怎么退出（看门狗、Ctrl-C、launchd 停止），都先把它们结束，避免留下孤儿进程继续占用额度 */
const children = new Set<ReturnType<typeof spawn>>();
export function killChildren() {
  for (const c of children) c.kill("SIGTERM");
  children.clear();
}
process.on("exit", killChildren);
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(sig, () => process.exit(128 + (sig === "SIGINT" ? 2 : sig === "SIGTERM" ? 15 : 1)));

function run(cmd: string, args: string[], input: string, timeoutMs: number): Promise<{ code: number; stdout: string; stderr: string }> {
  mkdirSync(WORKDIR, { recursive: true });
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd: WORKDIR, env: process.env, stdio: ["pipe", "pipe", "pipe"] });
    children.add(p);
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => { p.kill("SIGTERM"); reject(new CallFailed(`${cmd} 超时（${timeoutMs / 1000}s）`)); }, timeoutMs);
    // 先设编码再拼：一个汉字可能被切在两块数据之间，逐块转字符串会变成乱码
    p.stdout.setEncoding("utf8");
    p.stderr.setEncoding("utf8");
    p.stdout.on("data", (d) => (stdout += d));
    p.stderr.on("data", (d) => (stderr += d));
    // 命令不在 PATH 里也算没调通，不然认不出来，会把每一次调用都试一遍
    p.on("error", (e) => { children.delete(p); clearTimeout(timer); reject(new CallFailed(`${cmd} 启动不了：${e.message}`)); });
    // 命令没读完输入就退出，这里会报 EPIPE；不接住整个进程就崩了。退出原因看上面的 close
    p.stdin.on("error", () => {});
    p.on("close", (code) => { children.delete(p); clearTimeout(timer); resolve({ code: code ?? -1, stdout, stderr }); });
    p.stdin.end(input);
  });
}

export async function complete(provider: Provider, model: string | undefined, system: string, user: string, timeoutMs = 600_000): Promise<Completion> {
  if (provider === "claude") {
    const args = ["-p", "--output-format", "json", "--tools", "", "--strict-mcp-config", "--setting-sources", "", "--no-session-persistence", "--system-prompt", system];
    if (model) args.push("--model", model);
    const r = await run("claude", args, user, timeoutMs);
    let d: { result?: string; is_error?: boolean; total_cost_usd?: number; usage?: { input_tokens?: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number; output_tokens?: number } };
    try { d = JSON.parse(r.stdout); } catch { throw classify(`claude 输出不是 JSON：${(r.stdout || r.stderr).slice(0, 300)}`); }
    if (d.is_error || r.code !== 0) throw classify(`claude 出错：${(d.result ?? r.stderr).slice(0, 300)}`);
    const u = d.usage ?? {};
    return {
      text: d.result ?? "",
      costUsd: d.total_cost_usd ?? null,
      inputTokens: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
      outputTokens: u.output_tokens ?? null,
    };
  }

  if (provider === "cursor") {
    // cursor-agent 没有单独的系统提示参数，拼在前面
    // --trust：无界面运行时跳过「信任工作区」确认（工作目录是一个空的临时目录）
    const args = ["-p", "--output-format", "json", "--trust", "--model", checkCursorModel(model)];
    args.push(`${system}\n\n---\n\n${user}`);
    const r = await run("cursor-agent", args, "", timeoutMs);
    let d: { result?: string; is_error?: boolean; usage?: { inputTokens?: number; outputTokens?: number } };
    try { d = JSON.parse(r.stdout.trim().split("\n").at(-1) ?? ""); } catch { throw classify(`cursor-agent 输出不是 JSON：${(r.stdout || r.stderr).slice(0, 300)}`); }
    if (d.is_error || r.code !== 0) throw classify(`cursor-agent 出错：${(d.result ?? r.stderr).slice(0, 300)}`);
    return { text: d.result ?? "", costUsd: null, inputTokens: d.usage?.inputTokens ?? null, outputTokens: d.usage?.outputTokens ?? null };
  }

  // codex exec：最终回复写到文件里
  const out = join(WORKDIR, `codex-${randomUUID()}.txt`);
  const args = ["exec", "--skip-git-repo-check", "--sandbox", "read-only", "--color", "never", "-o", out];
  if (model) args.push("--model", model);
  args.push("-");
  const r = await run(process.env.CODEX_BIN || "codex", args, `${system}\n\n---\n\n${user}`, timeoutMs);
  if (r.code !== 0) throw classify(`codex 出错：${r.stderr.slice(-300)}`);
  try {
    return { text: readFileSync(out, "utf8"), costUsd: null, inputTokens: null, outputTokens: null };
  } finally {
    rmSync(out, { force: true });
  }
}

export function classify(msg: string): CallFailed {
  return QUOTA_RE.test(msg) ? new QuotaExceeded(msg) : LOGIN_RE.test(msg) ? new LoginExpired(msg) : new CallFailed(msg);
}

/** Claude Code 的登录状态，本机查，不发请求。查不出来是 null，照常跑；expires 是登录到期的时间，用长期 token 时没有 */
export function claudeLogin(read = () => execFileSync("claude", ["auth", "status"], { encoding: "utf8", timeout: 15_000, stdio: ["ignore", "pipe", "ignore"] })): { ok: boolean; expires: Date | null } | null {
  let out: string;
  // 没登录时命令以非零退出，状态仍然写在标准输出里
  try { out = read(); } catch (e) { out = String((e as { stdout?: unknown }).stdout ?? ""); }
  try {
    const d = JSON.parse(out) as { loggedIn?: boolean; loginExpiresAt?: string | null };
    if (typeof d.loggedIn !== "boolean") return null;
    return { ok: d.loggedIn, expires: d.loginExpiresAt ? new Date(d.loginExpiresAt) : null };
  } catch { return null; }
}

/** 模型偶尔会在 JSON 外面包 ```json 代码块或解释文字，取最外层的 {...} */
export function extractJson(text: string): unknown {
  const t = text.replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/i, "");
  try { return JSON.parse(t); } catch { /* 往下找 */ }
  const a = t.indexOf("{");
  const b = t.lastIndexOf("}");
  if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1));
  throw new Error("找不到 JSON");
}

/**
 * 用本机 Claude Code 登录的 Gmail 连接器发一封信（每周摘要用）。只放行 send_message 这一个工具，
 * 模型的任务只是把给定的收件人、主题、正文原样传给它。返回 Gmail 的结果说明；失败抛错。
 */
export async function sendMailViaClaude(to: string, subject: string, body: string, timeoutMs = 180_000): Promise<string> {
  const system = "你是发信程序。调用 mcp__claude_ai_Gmail__send_message 恰好一次：to、subject、body 逐字取自用户给的 JSON，不增删改任何字符，不加签名。发送成功只回复 SENT；失败回复 FAILED: 原因。";
  const args = ["-p", "--output-format", "json", "--tools", "", "--allowedTools", "mcp__claude_ai_Gmail__send_message",
    "--no-session-persistence", "--model", "sonnet", "--system-prompt", system];
  const r = await run("claude", args, JSON.stringify({ to: [to], subject, body }), timeoutMs);
  let d: { result?: string; is_error?: boolean };
  try { d = JSON.parse(r.stdout); } catch { throw new Error(`claude 输出不是 JSON：${(r.stdout || r.stderr).slice(0, 300)}`); }
  const text = (d.result ?? "").trim();
  if (d.is_error || r.code !== 0 || !/^SENT\b/.test(text)) throw new Error(`发信失败：${(text || r.stderr).slice(0, 300)}`);
  return text;
}
