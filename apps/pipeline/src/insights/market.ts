/**
 * 市场分母：榜单只显示赢家，判断「进得去吗」要知道多少人试过。
 *   1. 搜索词（调 AI，每个机会一次，之后不改）：每国 1–2 个用户会在商店里搜的产品形态词
 *   2. 商店搜索（不调 AI）：iTunes Search API 每个词最多返回 200 个；只留和成员同主品类的（排除游戏），
 *      数首发在过去 12 个月内的有几个、其中几个评分过 100 / 1000，记下评分最多的老产品和跑出来的新 App
 * 只做值得看和观察的机会；每个机会每国每 7 天最多查一次。搜索接口限流约每分钟 20 次，按 3 秒一次排队。
 * 局限：搜索结果是 Apple 按相关度挑的前 200 个，同类 App 多于 200 个时只是下限；评分数是这个国家的。
 */
import { opportunityMarkets } from "@app-radar/shared";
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
  }).passthrough()),
});
type Hit = { appId: number; name: string; genre: number | null; released: string | null; ratings: number; price: number; currency: string | null };

export const searchUrl = (term: string, cc: string) =>
  `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&country=${cc}&entity=software&limit=200${cc === "jp" ? "&lang=ja_jp" : ""}`;

export function parseSearch(text: string): Hit[] {
  return SearchResults.parse(JSON.parse(text.replace(/\u0000/g, ""))).results
    .filter((r) => !r.kind || r.kind === "software")
    .map((r) => ({
      appId: r.trackId, name: r.trackName, genre: r.primaryGenreId ?? null, released: r.releaseDate?.slice(0, 10) ?? null,
      ratings: r.userRatingCount ?? 0, price: r.price ?? 0, currency: r.currency ?? null,
    }));
}

/** 只留同主品类的（不排除就会混进大量无关 App），去重后算分母 */
export function marketOf(hits: Hit[], genres: Set<number>, today: string) {
  const seen = new Set<number>();
  const xs = hits.filter((h) => h.genre !== GAMES && (genres.size === 0 || (h.genre !== null && genres.has(h.genre))))
    .filter((h) => (seen.has(h.appId) ? false : (seen.add(h.appId), true)));
  const cutoff = new Date(Date.parse(`${today}T00:00:00Z`) - 365 * 86_400_000).toISOString().slice(0, 10);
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
  const s = { terms_asked: 0, terms_saved: 0, markets: 0, searches: 0, failed: 0, left: 0 };
  const countries = ctx.countries;

  // 1. 搜索词
  const need = await ctx.db.execute<{ id: number; name: string; description: string | null; title: string; members: string }>(sql`
    select o.id::float8 id, o.name, o.description, o.card->>'title' title,
      (select string_agg(distinct a.name || coalesce(' — ' || a.subtitle, ''), '；') from opportunity_events e
         join apps a on a.app_id = e.app_id and a.country = e.country where e.opportunity_id = o.id) members
    from opportunities o where o.card->>'verdict' in ('follow', 'watch') and o.search_terms is null order by o.id`);
  for (let i = 0; i < need.length && !ctx.stopped; i += TERMS_BATCH) {
    const batch = need.slice(i, i + TERMS_BATCH);
    const user = batch.map((o) => `#${o.id} ${o.name}：${o.description ?? ""}｜${o.title}｜${o.members ?? ""}`).join("\n");
    s.terms_asked += batch.length;
    const out = await ask(ctx, TermsOut, TERMS_SYSTEM, user);
    if (!out) continue;
    const want = new Set(batch.map((o) => o.id));
    for (const it of out.items.filter((x) => want.has(x.id))) {
      const clean = (xs: string[]) => [...new Set(xs.map((t) => t.trim()).filter((t) => t.length >= 2 && t.length <= 40))].slice(0, 2);
      const terms = { us: clean(it.us), jp: clean(it.jp), cn: clean(it.cn) };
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
      and not exists (select 1 from opportunity_markets k where k.opportunity_id = o.id and k.country = cc.cc and k.checked_on > current_date - ${REFRESH_DAYS}::int)
    order by (o.card->>'verdict' = 'follow') desc, m.last desc, o.id, cc.cc`);
  const http = new HttpClient({ defaultIntervalMs: 3000, maxRetries: 3, timeoutMs: 30_000 });
  const [today] = await ctx.db.execute<{ d: string }>(sql`select (now() at time zone 'Asia/Shanghai')::date::text d`);
  for (const [k, x] of due.entries()) {
    const terms = x.terms[x.cc] ?? [];
    if (terms.length === 0) continue;
    if (s.searches + terms.length > opts.maxSearches) { s.left = due.length - k; break; }
    const hits: Hit[] = [];
    let ok = true;
    for (const t of terms) {
      s.searches++;
      const r = await http.get(searchUrl(t, x.cc));
      if (!r.ok) { ok = false; s.failed++; log("market", `#${x.id} ${x.cc}「${t}」HTTP ${r.status}`); break; }
      try { hits.push(...parseSearch(r.text)); } catch (e) { ok = false; s.failed++; log("market", `#${x.id} ${x.cc}「${t}」解析失败：${String(e).slice(0, 120)}`); break; }
    }
    if (!ok) continue;
    const m = marketOf(hits, new Set(x.genres ?? []), today!.d);
    await ctx.db.insert(opportunityMarkets).values({ opportunityId: x.id, country: x.cc, checkedOn: today!.d, terms, ...m })
      .onConflictDoUpdate({
        target: [opportunityMarkets.opportunityId, opportunityMarkets.country, opportunityMarkets.checkedOn],
        set: { terms, total: m.total, new12m: m.new12m, new12m100: m.new12m100, new12m1000: m.new12m1000, paid: m.paid, top: m.top, winners: m.winners },
      });
    s.markets++;
    if (s.markets % 20 === 0) log("market", `分母 ${s.markets}/${due.length}（搜索 ${s.searches} 次）`);
  }
  log("market", `搜索词新增 ${s.terms_saved} 个机会；分母 ${s.markets} 个（搜索 ${s.searches} 次，失败 ${s.failed}${s.left ? `，还剩 ${s.left} 个下次接着查` : ""}）`);
  await recordStep(ctx, "market", started, s, ctx.stopped || s.left ? "partial" : "ok");
  return s;
}
