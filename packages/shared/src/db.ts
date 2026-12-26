import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema.ts";

/** 本地库不用 SSL；其他（Railway 公网代理）要求 SSL，否则连接会被直接关闭 */
export function sslFor(url: string): false | "require" {
  const host = new URL(url).hostname;
  return host === "localhost" || host === "127.0.0.1" || host.startsWith("/") ? false : "require";
}

/**
 * opts.ssl 可覆盖默认判断（Hyperdrive：Worker 到 Hyperdrive 这段不能再套 TLS）。
 * opts.keepAlive：连接一直不换。postgres.js 默认用满 30–60 分钟就换一条，会话级的 advisory lock 会跟着丢
 */
export function createDb(url: string, opts: { max?: number; ssl?: false | "require"; keepAlive?: boolean } = {}) {
  const client = postgres(url, { max: opts.max ?? 5, prepare: false, ssl: opts.ssl ?? sslFor(url), onnotice: () => {}, ...(opts.keepAlive ? { max_lifetime: null } : {}) });
  return { db: drizzle(client, { schema }), client };
}
export type Db = ReturnType<typeof createDb>["db"];
