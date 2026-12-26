/** 配置加载（仅 Node 使用：依赖 fs） */
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { z } from "zod";
import { CHART_TYPES, COUNTRY_CODES, GENRES, type Country } from "./constants.ts";

export const ConfigSchema = z.object({
  countries: z.array(z.enum(COUNTRY_CODES as [string, ...string[]])).min(1),
  genres: z
    .array(z.number().int())
    .min(1)
    .refine((gs) => gs.every((g) => g in GENRES), "genres 里有未知的 genre id"),
  charts: z.array(z.enum(CHART_TYPES)).min(1),
  chart_limit: z.number().int().min(1).max(200),
  reviews: z.object({
    top_n: z.number().int().min(0), // 每个榜取前几名，每天都抓
    // apps.apple.com 网页接口每页 20 条，按时间倒序翻页，遇到已入库的评论就停；第一次进入范围时翻满
    max_pages: z.number().int().min(1).max(50),
    backfill_daily_cap: z.number().int().min(0), // 每天最多回填多少个 App（每个国家）
    backfill_genres: z.array(z.number().int()).min(1), // 主品类在这里、开发者不是平台/品牌/内容方的才回填
    long_tail_days: z.number().int().min(1).max(30), // 榜单靠后的 App 多少天轮到一次
    web_min_interval_ms: z.number().int().min(1000),
  }),
  // 追踪名单：不管在不在榜、排第几，每天更新详情和评分、采集评论（首次进入时回填）。只写真正上架的国家
  // full_history：首次回填不设页数上限，翻完全部历史评论
  watch: z
    .array(z.object({
      id: z.number().int().positive(),
      countries: z.array(z.enum(COUNTRY_CODES as [Country, ...Country[]])).min(1),
      full_history: z.boolean().default(false),
      // false：只跟踪数据，不算 x-camera 的竞品（不进竞品结论、赛道合计、竞品推送）
      rival: z.boolean().default(true),
    }))
    .default([])
    .refine((ws) => new Set(ws.map((w) => w.id)).size === ws.length, "watch 里有重复的 App ID"),
  http: z.object({
    requests_per_second: z.number().positive().max(10),
    max_retries: z.number().int().min(0).max(10),
    timeout_ms: z.number().int().positive().default(30_000),
  }),
  lookup_batch_size: z.number().int().min(1).max(200),
  developers_file: z.string(), // 手工定的开发者类型
  // 本机 AI 分析（pnpm insights）
  insights: z.object({
    // 每个订阅默认用的模型（命令行 --model 可覆盖）；依据见 DECISIONS.md 的模型基准
    default_models: z.record(z.string(), z.object({ devs: z.string(), label: z.string() }).partial()).default({}),
    // 写简报、核对开发者、复查归类固定用的订阅和模型（命令行 --writer-provider / --writer-model 可覆盖）
    writer: z.object({ provider: z.enum(["claude", "cursor", "codex"]), model: z.string().optional() }).default({ provider: "claude", model: "sonnet" }),
    // 每周摘要：邮件和通知里的网站地址（收件人在环境变量 DIGEST_EMAIL，不进仓库）
    digest: z.object({ site_url: z.string().url() }).default({ site_url: "https://app-radar-ers.pages.dev" }),
    // 定时自动运行（pnpm insights auto，由 launchd 每 30 分钟触发）
    auto: z.object({
      provider: z.enum(["claude", "cursor", "codex"]),
      max_calls: z.number().int().positive(), // 每次自动运行最多调用多少次
      concurrency: z.number().int().min(1).max(8),
      min_battery: z.number().int().min(0).max(100), // 没插电源时，电量低于这个百分比不跑
    }),
  }),
  flags: z.object({
    low_rating_threshold: z.number(),
    low_rating_max_rank: z.number().int(),
    surge_rank_delta: z.number().int(),
  }),
});
export type Config = z.infer<typeof ConfigSchema>;

export function loadConfig(path = "config.yaml"): Config {
  const raw = parse(readFileSync(path, "utf8"));
  const r = ConfigSchema.safeParse(raw);
  if (!r.success) {
    throw new Error(`config.yaml 校验失败：\n${z.prettifyError(r.error)}`);
  }
  return r.data;
}

export const DEVELOPER_TYPES = ["platform", "brand", "content", "major", "normal"] as const;
export type DeveloperType = (typeof DEVELOPER_TYPES)[number];

/** 读开发者名单：{ 类型: { 开发者ID: 名称 } } → Map<开发者ID, {类型, 名称}> */
export function loadDevelopers(path: string): Map<number, { type: DeveloperType; name: string }> {
  const raw = (parse(readFileSync(path, "utf8")) ?? {}) as Record<string, Record<string, string> | null>;
  const out = new Map<number, { type: DeveloperType; name: string }>();
  for (const [type, devs] of Object.entries(raw)) {
    if (!(DEVELOPER_TYPES as readonly string[]).includes(type)) throw new Error(`${path}：未知的开发者类型 ${type}`);
    for (const [id, name] of Object.entries(devs ?? {})) {
      const n = Number(id);
      if (!Number.isSafeInteger(n)) throw new Error(`${path}：开发者 ID 不是整数：${id}`);
      if (out.has(n)) throw new Error(`${path}：开发者 ${id}（${name}）出现在多个分组里`);
      out.set(n, { type: type as DeveloperType, name: String(name) });
    }
  }
  return out;
}
