/**
 * 市场分母：榜单只显示赢家，判断「进得去吗」要知道多少人试过。
 *   1. 搜索词（调 AI，每个机会一次，之后不改）：每国 1–2 个用户会在商店里搜的产品形态词
 *   2. 商店搜索（不调 AI）：iTunes Search API 每个词最多返回 200 个；只留和成员同主品类的（排除游戏），
 *      数首发在过去 12 个月内的有几个、其中几个评分过 100 / 1000，记下评分最多的老产品和跑出来的新 App
 *   3. 相关性（调 AI，每个分母一次）：同主品类的搜索结果里仍混着只沾边的 App（搜「静音相机」会出录屏工具），
 *      把过去 12 个月的新 App 和评分过 1000 的老 App 交给模型挑出同一类产品，只在这些里面重算分母
 * 只做值得看和观察的机会；每个机会每国每 7 天最多查一次。搜索接口限流约每分钟 20 次，按 3 秒一次排队。
 * 局限：搜索结果是 Apple 按相关度挑的前 200 个，某个词搜满 200 个时（capped）实际同类更多；评分数是这个国家的。
 */
import { opportunityMarkets } from "@app-radar/shared";
import { marketCoverSql } from "@app-radar/shared/priority";
import { sql } from "@app-radar/shared/orm";
import { z } from "zod";
import { HttpClient } from "../http.ts";
import { ask, log, recordStep, type RunCtx } from "./runner.ts";

const TERMS_BATCH = 12;
const REFRESH_DAYS = 7;
const GAMES = 6014;

const TermsOut = z.object({
  items: z.array(z.object({
    id: z.coerce.number(),
    us: z.array(z.string()).catch([]), jp: z.array(z.string()).catch([]), cn: z.array(z.string()).catch([]),
  })),
});

const TERMS_SYSTEM = `你在给应用市场里的「机会」找 App Store 搜索词，用来数同类 App 有多少、过去一年有多少新进场、有几个跑出来。
一个机会 = 同一群用户、同一种产品形态的几个 App。给你若干机会（#编号 名称：说明｜卡片标题｜成员 App：名称 — 副标题）。

每个机会、每个国家给 1–2 个搜索词：
- 是这个国家的普通用户在 App Store 找这类产品时会输入的词：us 用英文，jp 用日文（日本用户的常用说法，可以是片假名外来语），cn 用简体中文
- 写产品形态和用途，例：「film camera」「胶片相机」「フィルムカメラ」；「calorie counter」「卡路里」「カロリー計算」
- 不写品牌名和 App 名，不写只有这几个 App 才有的功能细节，也不写宽到装下整个品类的词（「camera」「相机」「AI」）
- 两个词要是同一类产品的不同说法，不要一个是另一个的子串
只输出 JSON：{"items":[{"id":12,"us":["film camera","retro camera"],"jp":["フィルムカメラ","レトロカメラ"],"cn":["胶片相机","复古相机"]}]}`;

const SearchResults = z.object({
  results: z.array(z.object({
    trackId: z.number(), trackName: z.string(), primaryGenreId: z.number().optional(), releaseDate: z.string().optional(),
    userRatingCount: z.number().optional(), price: z.number().optional(), currency: z.string().optional(), kind: z.string().optional(),
    description: z.string().optional(), artistName: z.string().optional(),
  }).passthrough()),
});
type Hit = { appId: number; name: string; genre: number | null; released: string | null; ratings: number; price: number; currency: string | null; desc?: string; developer?: string };
export type Candidate = { appId: number; name: string; desc: string; developer: string; released: string | null; ratings: number; price: number; currency: string | null };
const MAX_CANDIDATES = 150;

const REL_SYSTEM = `你在判断 App Store 搜索结果里哪些 App 和一个「机会」是同一类产品。
同一类 = 给同一群用户、用来做同一件事，用户会把它们放在一起比较、互相替代。名字或描述里只是沾边的不算：
例如机会是「静音拍照相机」，通用相机、修图、录屏、清理工具都不算；机会是「AI 拍照记卡路里」，普通的运动记录、菜谱不算，手动记卡路里的算。
输入：机会的标题和成员 App（作为例子），以及候选列表（id｜名称｜开发者｜描述开头）。
只输出 JSON：{"ids":[同一类的候选 id]}，一个都没有就输出 {"ids":[]}`;
const RelOut = z.object({ ids: z.array(z.coerce.number()) });

export const searchUrl = (term: string, cc: string) =>
  `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&country=${cc}&entity=software&limit=200${cc === "jp" ? "&lang=ja_jp" : ""}`;

export function parseSearch(text: string): Hit[] {
  return SearchResults.parse(JSON.parse(text.replace(/\u0000/g, ""))).results
    .filter((r) => !r.kind || r.kind === "software")
    .map((r) => ({
      appId: r.trackId, name: r.trackName, genre: r.primaryGenreId ?? null, released: r.releaseDate?.slice(0, 10) ?? null,
      ratings: r.userRatingCount ?? 0, price: r.price ?? 0, currency: r.currency ?? null,
      desc: (r.description ?? "").replace(/\s+/g, " ").slice(0, 90), developer: r.artistName ?? "",
    }));
}

/** 交给模型判断的候选：同主品类、去重后，过去 12 个月的新 App 和评分过 1000 的老 App，按评分从多到少最多 150 个 */
export function candidatesOf(hits: Hit[], genres: Set<number>, today: string): Candidate[] {
  const seen = new Set<number>();
  const cutoff = cutoffOf(today);
  return hits.filter((h) => h.genre !== GAMES && (genres.size === 0 || (h.genre !== null && genres.has(h.genre))))
    .filter((h) => (seen.has(h.appId) ? false : (seen.add(h.appId), true)))
    .filter((h) => (h.released !== null && h.released >= cutoff) || h.ratings >= 1000)
    .sort((a, b) => b.ratings - a.ratings).slice(0, MAX_CANDIDATES)
    .map((h) => ({ appId: h.appId, name: h.name, desc: h.desc ?? "", developer: h.developer ?? "", released: h.released, ratings: h.ratings, price: h.price, currency: h.currency }));
}

const cutoffOf = (today: string) => new Date(Date.parse(`${today}T00:00:00Z`) - 365 * 86_400_000).toISOString().slice(0, 10);

export type { Relevance } from "@app-radar/shared/priority";
import type { Relevance } from "@app-radar/shared/priority";

/** 只在模型认定的同一类里算分母 */
export function relevanceOf(cands: Candidate[], ids: Set<number>, today: string, capped: boolean): Relevance {
  const cutoff = cutoffOf(today);
  const rel = cands.filter((c) => ids.has(c.appId));
  const fresh = rel.filter((c) => c.released !== null && c.released >= cutoff);
  const total = rel.reduce((n, c) => n + c.ratings, 0);
  const sorted = [...rel].sort((a, b) => b.ratings - a.ratings);
  const brief = ({ appId, name, released, ratings, price, currency }: Candidate) => ({ appId, name, released, ratings, price, currency });
  return {
    checked: cands.length,
    new12m: fresh.length, new12m100: fresh.filter((c) => c.ratings >= 100).length, new12m1000: fresh.filter((c) => c.ratings >= 1000).length,
    established: rel.filter((c) => c.ratings >= 1000 && !(c.released !== null && c.released >= cutoff)).length,
    top3Share: total > 0 ? Math.round((sorted.slice(0, 3).reduce((n, c) => n + c.ratings, 0) / total) * 100) / 100 : null,
    winners: fresh.filter((c) => c.ratings >= 100).sort((a, b) => b.ratings - a.ratings).slice(0, 5).map(brief),
    leaders: sorted.slice(0, 3).map(brief),
    capped,
  };
}

/** 只留同主品类的（不排除就会混进大量无关 App），去重后算分母 */
export function marketOf(hits: Hit[], genres: Set<number>, today: string) {
  const seen = new Set<number>();
  const xs = hits.filter((h) => h.genre !== GAMES && (genres.size === 0 || (h.genre !== null && genres.has(h.genre))))
    .filter((h) => (seen.has(h.appId) ? false : (seen.add(h.appId), true)));
  const cutoff = cutoffOf(today);
  const fresh = xs.filter((h) => h.released !== null && h.released >= cutoff);
  const brief = (h: Hit) => ({ appId: h.appId, name: h.name, released: h.released, ratings: h.ratings, price: h.price, currency: h.currency });
  return {
    total: xs.length, new12m: fresh.length,
    new12m100: fresh.filter((h) => h.ratings >= 100).length, new12m1000: fresh.filter((h) => h.ratings >= 1000).length,
    paid: xs.filter((h) => h.price > 0).length,
    top: [...xs].sort((a, b) => b.ratings - a.ratings).slice(0, 5).map(brief),
    winners: fresh.filter((h) => h.ratings >= 100).sort((a, b) => b.ratings - a.ratings).slice(0, 6).map(brief),
  };
}

export async function runMarket(ctx: RunCtx, opts: { maxSearches: number }) {
  const started = new Date();
  const s = { terms_asked: 0, terms_saved: 0, markets: 0, searches: 0, failed: 0, left: 0, labeled: 0, label_failed: 0 };
  const countries = ctx.countries;

  // 1. 搜索词
  const need = await ctx.db.execute<{ id: number; name: string; description: string | null; title: string; members: string }>(sql`
    select o.id::float8 id, o.name, o.description, o.card->>'title' title,
      (select string_agg(distinct a.name || coalesce(' — ' || a.subtitle, ''), '；') from opportunity_events e
         join apps a on a.app_id = e.app_id and a.country = e.country where e.opportunity_id = o.id) members
    from opportunities o where o.card->>'verdict' in ('follow', 'watch') and o.search_terms is null order by o.id`);
  // 上次的词在某个国家一个成员都搜不到（搜到的是别的产品）：重写一次，告诉模型哪些词不行
  const missed = await ctx.db.execute<{ id: number; name: string; description: string | null; title: string; members: string; bad: string }>(sql`
    select o.id::float8 id, o.name, o.description, o.card->>'title' title,
      (select string_agg(distinct a.name || coalesce(' — ' || a.subtitle, ''), '；') from opportunity_events e
         join apps a on a.app_id = e.app_id and a.country = e.country where e.opportunity_id = o.id) members,
      string_agg(k.country || '「' || array_to_string(k.terms, '」「') || '」', '，') bad
    from opportunities o
    join lateral (select distinct on (m.country) m.country, m.terms, ${marketCoverSql("m")} from opportunity_markets m
                  where m.opportunity_id = o.id and m.relevance is not null order by m.country, m.checked_on desc) k on k.eligible > 0 and k.found = 0
    where o.card->>'verdict' in ('follow', 'watch') and o.search_terms is not null and not (o.search_terms ? 'retried')
    group by o.id order by o.id`);
  for (const m of missed) need.push({ ...m, description: `${m.description ?? ""}（上次的搜索词 ${m.bad} 搜不到这些成员 App，换成成员自己会被搜到的产品形态词）` });
  const retried = new Set(missed.map((m) => m.id));
  for (let i = 0; i < need.length && !ctx.stopped; i += TERMS_BATCH) {
    const batch = need.slice(i, i + TERMS_BATCH);
    const user = batch.map((o) => `#${o.id} ${o.name}：${o.description ?? ""}｜${o.title}｜${o.members ?? ""}`).join("\n");
    s.terms_asked += batch.length;
    const out = await ask(ctx, TermsOut, TERMS_SYSTEM, user);
    if (!out) continue;
    const want = new Set(batch.map((o) => o.id));
    for (const it of out.items.filter((x) => want.has(x.id))) {
      const clean = (xs: string[]) => [...new Set(xs.map((t) => t.trim()).filter((t) => t.length >= 2 && t.length <= 40))].slice(0, 2);
      const terms = { us: clean(it.us), jp: clean(it.jp), cn: clean(it.cn), ...(retried.has(it.id) ? { retried: true } : {}) };
      if (!terms.us.length && !terms.jp.length && !terms.cn.length) continue;
      await ctx.db.execute(sql`update opportunities set search_terms = ${JSON.stringify(terms)}::jsonb where id = ${it.id}`);
      s.terms_saved++;
    }
    log("market", `搜索词 ${Math.min(i + TERMS_BATCH, need.length)}/${need.length}（调用 ${ctx.calls}）`);
  }

  // 2. 商店搜索：值得看的在前，同档里最近有新事件的在前
  const due = await ctx.db.execute<{ id: number; terms: Record<string, string[]>; genres: number[] | null; cc: string }>(sql`
    select o.id::float8 id, o.search_terms terms, cc.cc,
      (select array_agg(distinct g) from (
         select a.primary_genre_id g from opportunity_events e join apps a on a.app_id = e.app_id and a.country = e.country where e.opportunity_id = o.id
         union select a.primary_genre_id from apps a where jsonb_typeof(o.card->'incumbent') = 'number' and a.app_id = (o.card->>'incumbent')::bigint) x
       where g is not null) genres
    from opportunities o cross join unnest(${`{${countries.join(",")}}`}::text[]) cc(cc)
    join lateral (select max(detected_on) last from opportunity_events where opportunity_id = o.id) m on true
    where o.card->>'verdict' in ('follow', 'watch') and o.search_terms is not null
      and not exists (select 1 from opportunity_markets k where k.opportunity_id = o.id and k.country = cc.cc and k.checked_on > current_date - ${REFRESH_DAYS}::int
                        and k.candidates is not null and k.terms = array(select jsonb_array_elements_text(o.search_terms->cc.cc)))
    order by (o.card->>'verdict' = 'follow') desc, m.last desc, o.id, cc.cc`);
  const http = new HttpClient({ defaultIntervalMs: 3000, maxRetries: 3, timeoutMs: 30_000 });

  const [today] = await ctx.db.execute<{ d: string }>(sql`select (now() at time zone 'Asia/Shanghai')::date::text d`);
  for (const [k, x] of due.entries()) {
    const terms = x.terms[x.cc] ?? [];
    if (terms.length === 0) continue;
    if (s.searches + terms.length > opts.maxSearches) { s.left = due.length - k; break; }
    const hits: Hit[] = [];
    let ok = true;
    let capped = false;
    for (const t of terms) {
      s.searches++;
      const r = await http.get(searchUrl(t, x.cc));
      if (!r.ok) { ok = false; s.failed++; log("market", `#${x.id} ${x.cc}「${t}」HTTP ${r.status}`); break; }
      try { const h = parseSearch(r.text); capped ||= h.length >= 200; hits.push(...h); } catch (e) { ok = false; s.failed++; log("market", `#${x.id} ${x.cc}「${t}」解析失败：${String(e).slice(0, 120)}`); break; }
    }
    if (!ok) continue;
    const genres = new Set(x.genres ?? []);
    const m = marketOf(hits, genres, today!.d);
    const candidates = { capped, items: candidatesOf(hits, genres, today!.d) };
    await ctx.db.insert(opportunityMarkets).values({ opportunityId: x.id, country: x.cc, checkedOn: today!.d, terms, ...m, candidates, relevance: null })
      .onConflictDoUpdate({
        target: [opportunityMarkets.opportunityId, opportunityMarkets.country, opportunityMarkets.checkedOn],
        set: { terms, total: m.total, new12m: m.new12m, new12m100: m.new12m100, new12m1000: m.new12m1000, paid: m.paid, top: m.top, winners: m.winners, candidates, relevance: null },
      });

    s.markets++;
    if (s.markets % 20 === 0) log("market", `分母 ${s.markets}/${due.length}（搜索 ${s.searches} 次）`);
  }
  // 3. 相关性：有候选、还没判断的分母，几个一起并发问模型
  const todo = await ctx.db.execute<{ id: number; cc: string; on: string; title: string; members: string | null; terms: string[]; candidates: { capped: boolean; items: Candidate[] } }>(sql`
    select k.opportunity_id::float8 id, k.country cc, k.checked_on::text "on", o.card->>'title' title, k.terms, k.candidates,
      (select string_agg(distinct a.name || coalesce(' — ' || a.subtitle, ''), '；') from opportunity_events e
         join apps a on a.app_id = e.app_id and a.country = e.country where e.opportunity_id = o.id) members
    from opportunity_markets k join opportunities o on o.id = k.opportunity_id
    where k.candidates is not null and k.relevance is null
    order by (o.card->>'verdict' = 'follow') desc, k.opportunity_id, k.country`);
  let next = 0;
  const label = async (k: (typeof todo)[number]) => {
    const { capped, items } = k.candidates;
    let ids = new Set<number>();
    if (items.length > 0) {
      const list = items.map((c) => `${c.appId}｜${c.name}｜${c.developer}｜${c.desc}`).join("\n");
      const out = await ask(ctx, RelOut, REL_SYSTEM, `机会：${k.title}\n成员：${k.members ?? ""}\n搜索词：${k.terms.join("、")}\n候选：\n${list}`);
      if (!out) { if (!ctx.stopped) s.label_failed++; return; }
      const valid = new Set(items.map((c) => c.appId));
      ids = new Set(out.ids.filter((id) => valid.has(id)));
    }
    const rel = relevanceOf(items, ids, k.on, capped);
    await ctx.db.execute(sql`update opportunity_markets set relevance = ${JSON.stringify(rel)}::jsonb
      where opportunity_id = ${k.id} and country = ${k.cc} and checked_on = ${k.on}::date`);
    s.labeled++;
    if (s.labeled % 20 === 0) log("market", `相关性 ${s.labeled}/${todo.length}（调用 ${ctx.calls}）`);
  };
  const worker = async () => { while (!ctx.stopped && next < todo.length) await label(todo[next++]!); };
  await Promise.all(Array.from({ length: Math.min(Math.max(ctx.concurrency, 4), todo.length) }, worker));

  log("market", `搜索词新增 ${s.terms_saved} 个机会；分母 ${s.markets} 个（搜索 ${s.searches} 次，失败 ${s.failed}${s.left ? `，还剩 ${s.left} 个下次接着查` : ""}）；相关性 ${s.labeled} 个，失败 ${s.label_failed}`);
  await recordStep(ctx, "market", started, s, ctx.stopped || s.left ? "partial" : "ok");
  return s;
}
