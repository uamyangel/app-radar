/**
 * 赛道供给（docs/market-method.md 第 4 节）：畅销榜只看得到赚到钱的，要知道做成的比例，还得知道一年里有多少人上架了同类产品。
 *   1. 搜索词（调 AI，每个赛道一次）：每国 1–2 个普通用户会在商店里输入的词
 *   2. 商店搜索（iTunes Search，每词最多 200 个）：记下搜索第一屏（前 10 名）是谁、多大、上架多久；过去 12 个月新上架的交给下一步
 *   3. 相关性（调 AI）：新上架里哪些真是这个赛道的
 * 每个赛道每国 28 天刷新一次；搜索接口限流约每分钟 20 次，按 3 秒一次排队。
 * 局限：每词最多 200 个结果，搜满时实际上架的只会更多，所以页面写「至少」。
 */
import { GAMES_GENRE_ID, marketSupply } from "@app-radar/shared";
import type { Supply } from "@app-radar/shared/markets";
import { sql } from "@app-radar/shared/orm";
import { z } from "zod";
import { HttpClient } from "../http.ts";
import { parseSearch, searchUrl } from "./search.ts";
import { ask, log, recordStep, type RunCtx } from "./runner.ts";

/** 搜满了接口也常常不给足 200 个：1100 次搜索里，结果要么几十个，要么挤在 150–200。到 150 就当作后面还有 */
const FULL = 150;
export const REFRESH_DAYS = 28;
const TERMS_BATCH = 15;

const TermsOut = z.object({
  items: z.array(z.object({
    id: z.coerce.number(),
    us: z.array(z.string()).catch([]), jp: z.array(z.string()).catch([]), cn: z.array(z.string()).catch([]),
  })),
});
const TERMS_SYSTEM = `你在给 App Store 的赛道找搜索词，用来看搜索结果第一屏被谁占着、过去一年有多少新产品上架。
给你若干赛道（#编号 名称：界定｜赚得最多的几个 App）。每个赛道、每个国家给 1–2 个词：
- 这个国家的普通用户想找这类产品时会输入的词：us 英文，jp 日文，cn 简体中文。第一个词写最多人会搜的那个。
- 写产品是什么、用来做什么，例：「film camera」「胶片相机」「フィルムカメラ」「calorie counter」「卡路里」「カロリー計算」。
- 不写品牌名和 App 名；不写宽到装下别的赛道的词（「camera」「相机」「AI」「日历」用于倒班时应写「倒班日历」）。
只输出 JSON：{"items":[{"id":12,"us":["film camera","retro camera"],"jp":["フィルムカメラ"],"cn":["胶片相机","复古相机"]}]}`;

const RelOut = z.object({ ids: z.array(z.coerce.number()) });
const REL_SYSTEM = `你在判断 App Store 搜索结果里哪些 App 属于一个赛道。属于 = 给同一群用户、做同一件事，用户会把它和这个赛道里的 App 放在一起比较、二选一。名字或描述里只是沾边的不算。
输入：赛道的名称、界定和其中赚得最多的几个 App，以及候选（id｜名称｜开发者｜描述开头）。
只输出 JSON：{"ids":[属于这个赛道的候选 id]}，一个都没有就输出 {"ids":[]}`;

/** 要查供给的赛道：消费者赛道里，新人每月拿到的钱最多的在前；你关注的一定查 */
export const supplyTargets = (limit: number) => sql`
  select s.market_id::float8 id, m.name, m.description,
         (select string_agg(x->>'name', '、') from (select jsonb_array_elements(s.data->'apps') x limit 6) t) top,
         array(select distinct (x->>'genre')::int from jsonb_array_elements(s.data->'apps') x where x->>'genre' is not null) genres
  from market_stats s join markets m on m.id = s.market_id
  left join market_marks k on k.market_id = m.id
  where m.kind = 'consumer' and m.merged_into is null and coalesce(k.mark, '') <> 'drop'
  order by (k.mark = 'follow') desc nulls last, coalesce((s.data->'total'->'second'->>'usd')::float8, 0) desc, (s.data->'total'->>'newUsd')::float8 desc, (s.data->'total'->>'usd')::float8 desc
  limit ${limit}`;

export async function runSupply(ctx: RunCtx, opts: { maxSearches: number; markets: number }) {
  const started = new Date();
  const s = { terms: 0, searches: 0, saved: 0, failed: 0, left: 0 };
  const [today] = await ctx.db.execute<{ d: string }>(sql`select (now() at time zone 'Asia/Shanghai')::date::text d`);
  const cutoff = new Date(Date.parse(today!.d) - 365 * 86_400_000).toISOString().slice(0, 10);
  type T = { id: number; name: string; description: string | null; top: string | null; genres: number[] };
  const targets = await ctx.db.execute<T>(supplyTargets(opts.markets));
  const have = await ctx.db.execute<{ id: number; cc: string; terms: string[]; fresh: boolean }>(sql`
    select market_id::float8 id, country cc, terms, checked_on > ${today!.d}::date - ${REFRESH_DAYS}::int fresh from market_supply`);
  const key = (id: number, cc: string) => `${id}:${cc}`;
  const known = new Map(have.map((h) => [key(h.id, h.cc), h]));

  // 1. 搜索词：任何一国还没有词的赛道
  const need = targets.filter((t) => ctx.cfg.countries.some((cc) => !known.has(key(t.id, cc))));
  const terms = new Map<number, Record<string, string[]>>();
  const batches: T[][] = [];
  for (let i = 0; i < need.length; i += TERMS_BATCH) batches.push(need.slice(i, i + TERMS_BATCH));
  let nb = 0;
  await Promise.all(Array.from({ length: Math.min(ctx.concurrency, Math.max(1, batches.length)) }, async () => {
    while (!ctx.stopped && nb < batches.length) {
      const b = batches[nb++]!;
      const out = await ask(ctx, TermsOut, TERMS_SYSTEM, b.map((t) => `#${t.id} ${t.name}：${t.description ?? ""}｜${t.top ?? ""}`).join("\n"));
      const clean = (xs: string[]) => [...new Set(xs.map((x) => x.trim()).filter((x) => x.length >= 2 && x.length <= 40))].slice(0, 2);
      for (const it of out?.items ?? []) if (b.some((t) => t.id === it.id)) { terms.set(it.id, { us: clean(it.us), jp: clean(it.jp), cn: clean(it.cn) }); s.terms++; }
    }
  }));
  log("supply", `搜索词：${s.terms} 个赛道`);

  // 2. 搜索（单线程按限流排队），搜完一个就把相关性判断排进并发池
  const http = new HttpClient({ defaultIntervalMs: 3000, maxRetries: 3, timeoutMs: 30_000 });
  const jobs: Promise<void>[] = [];
  let active = 0;
  const waiters: (() => void)[] = [];
  const slot = async () => { if (active >= Math.max(2, ctx.concurrency)) await new Promise<void>((r) => waiters.push(r)); active++; };
  const release = () => { active--; waiters.shift()?.(); };
  const todo = targets.flatMap((t) => ctx.cfg.countries.map((cc) => ({ t, cc }))).filter(({ t, cc }) => !known.get(key(t.id, cc))?.fresh);
  for (const [i, { t, cc }] of todo.entries()) {
    if (ctx.stopped) break;
    const ts = terms.get(t.id)?.[cc] ?? known.get(key(t.id, cc))?.terms ?? [];
    if (!ts.length) continue;
    if (s.searches + ts.length > opts.maxSearches) { s.left = todo.length - i; break; }
    const pages: Supply["pages"] = [];
    const fresh = new Map<number, ReturnType<typeof parseSearch>[number]>();
    let capped = false, ok = true;
    for (const term of ts) {
      s.searches++;
      const r = await http.get(searchUrl(term, cc));
      let hits: ReturnType<typeof parseSearch>;
      try { if (!r.ok) throw new Error(`HTTP ${r.status}`); hits = parseSearch(r.text); } catch (e) { ok = false; s.failed++; log("supply", `${t.name} ${cc}「${term}」失败：${String(e).slice(0, 100)}`); break; }
      capped ||= hits.length >= FULL;
      pages.push({ term, n: hits.length, top: hits.slice(0, 10).map((h) => ({ id: h.appId, name: h.name, ratings: h.ratings, released: h.released })) });
      for (const h of hits) if (h.genre !== GAMES_GENRE_ID && h.released && h.released >= cutoff && (!t.genres.length || t.genres.includes(h.genre ?? 0))) fresh.set(h.appId, h);
    }
    if (!ok) continue;
    const cands = [...fresh.values()].slice(0, 120);
    await slot();
    jobs.push((async () => {
      try {
        let ids = new Set<number>();
        if (cands.length) {
          const out = await ask(ctx, RelOut, REL_SYSTEM, `赛道：${t.name}：${t.description ?? ""}\n赚得最多的：${t.top ?? ""}\n候选：\n${cands.map((c) => `${c.appId}｜${c.name}｜${c.developer ?? ""}｜${c.desc ?? ""}`).join("\n")}`);
          if (!out) { s.failed++; return; }
          ids = new Set(out.ids);
        }
        const rel = cands.filter((c) => ids.has(c.appId));
        const data: Supply = { pages, capped, new12m: rel.length, new12m100: rel.filter((c) => c.ratings >= 100).length, newIds: rel.map((c) => c.appId) };
        await ctx.db.insert(marketSupply).values({ marketId: t.id, country: cc, checkedOn: today!.d, terms: ts, data })
          .onConflictDoUpdate({ target: [marketSupply.marketId, marketSupply.country], set: { checkedOn: today!.d, terms: ts, data } });
        s.saved++;
        if (s.saved % 20 === 0) log("supply", `${s.saved}/${todo.length}（搜索 ${s.searches} 次）`);
      } finally { release(); }
    })());
  }
  await Promise.all(jobs);
  log("supply", `写入 ${s.saved} 个赛道×国家，失败 ${s.failed}${s.left ? `，还剩 ${s.left} 个下次接着查` : ""}`);
  await recordStep(ctx, "supply", started, s, s.left ? "partial" : undefined);
  return s;
}
