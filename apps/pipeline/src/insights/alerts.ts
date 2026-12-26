/**
 * 竞品提醒（不调 AI）：追踪名单里的 App 出现下面几件事，发一条本机通知，同一件事只发一次（alerts_sent）
 *   冲进品类付费榜或畅销榜前 10（昨天还不在前 10）
 *   新版本的更新说明提到收费方式或付费页，或者涉及实时构图、取景、姿势指导（你的产品的核心功能）
 *   下载价或内购价变了（怎样才算变，见 changes.ts 的 priceMoves）；同一天几国一起改的合成一条
 *   关注的赛道、竞品最集中的赛道里，有新人第一次冲进畅销榜，每月约 2000 美元以上
 * 每周摘要之外，只有这些会打扰你。
 */
import { COUNTRIES, type Country } from "@app-radar/shared";
import { coreFeature, coreSnippet, modelSnippet, notesKind, priceMoves } from "@app-radar/shared/changes";
import { EARN, shortName, usdText } from "@app-radar/shared/markets";
import { sql } from "@app-radar/shared/orm";
import { notify } from "./auto.ts";
import { log, type RunCtx } from "./runner.ts";

const CHART: Record<string, string> = { paid: "付费榜", grossing: "畅销榜" };
type Iap = { name: string; price: number; priceText: string };

export async function runAlerts(ctx: RunCtx): Promise<string[]> {
  const pairs = ctx.cfg.watch.filter((w) => w.rival).flatMap((w) => w.countries.map((c) => `(${w.id},'${c.replace(/[^a-z]/g, "")}')`));
  if (!pairs.length) return [];
  const found: { key: string; text: string }[] = [];

  const ranks = await ctx.db.execute<{ appId: number; country: string; name: string; chart: string; genre: number; rk: number; d: string }>(sql`
    with w(app_id, country) as (values ${sql.raw(pairs.join(","))}),
    days as (select country, max(snapshot_date) t, (select max(snapshot_date) from chart_snapshots c2 where c2.country = c.country and c2.snapshot_date < max(c.snapshot_date)) y
             from chart_snapshots c group by country),
    pos as (
      select w.app_id, w.country, cs.snapshot_date d, cs.chart_type, cs.genre_id, u.rk::int rk
      from w join days on days.country = w.country
      join chart_snapshots cs on cs.country = w.country and cs.snapshot_date in (days.t, days.y) and cs.genre_id <> 0 and cs.chart_type in ('paid', 'grossing')
      cross join lateral unnest(cs.app_ids) with ordinality u(app_id, rk) where u.app_id = w.app_id)
    select p.app_id::float8 "appId", p.country, a.name, p.chart_type chart, p.genre_id genre, p.rk, p.d::text d
    from pos p join days on days.country = p.country join apps a on a.app_id = p.app_id and a.country = p.country
    where p.d = days.t and p.rk <= 10
      -- 评分不到 50 的竞品冲榜可能只是几十单，只进周报
      and a.rating_count >= 50
      and not exists (select 1 from pos q where q.app_id = p.app_id and q.country = p.country and q.chart_type = p.chart_type and q.genre_id = p.genre_id and q.d = days.y and q.rk <= 10)`);
  for (const r of ranks) found.push({ key: `rank:${r.appId}:${r.country}:${r.chart}:${r.d}`, text: `竞品 ${r.name} 进了${COUNTRIES[r.country as Country].name}${CHART[r.chart]}第 ${r.rk}` });

  const vers = await ctx.db.execute<{ appId: number; name: string; version: string; notes: string | null }>(sql`
    with w(app_id, country) as (values ${sql.raw(pairs.join(","))})
    select distinct on (v.app_id, v.version) v.app_id::float8 "appId", a.name, v.version, v.release_notes notes
    from w join app_versions v on v.app_id = w.app_id and v.country = w.country join apps a on a.app_id = v.app_id and a.country = v.country
    where v.first_seen >= current_date - 2
      and exists (select 1 from app_versions o where o.app_id = v.app_id and o.country = v.country and o.first_seen < v.first_seen)
      -- 更新说明和上一版一样的不算新动作
      and v.release_notes is distinct from (select o.release_notes from app_versions o where o.app_id = v.app_id and o.country = v.country and o.first_seen < v.first_seen order by o.first_seen desc limit 1)
      -- 量太小的竞品（评分不到 50、今天哪个榜都不在）只进周报，不推送
      and (a.rating_count >= 50 or exists (select 1 from chart_snapshots cs where cs.country = v.country
            and cs.snapshot_date = (select max(snapshot_date) from chart_snapshots x where x.country = v.country) and v.app_id = any(cs.app_ids)))
    order by v.app_id, v.version, (v.country = 'cn') desc`);
  for (const v of vers) {
    if (notesKind(v.notes) === "model") found.push({ key: `ver:${v.appId}:${v.version}`, text: `竞品 ${v.name} ${v.version} 提到收费：${modelSnippet(v.notes, 70)}` });
    else if (coreFeature(v.notes)) found.push({ key: `ver:${v.appId}:${v.version}`, text: `竞品 ${v.name} ${v.version} 改了构图或取景指导：${coreSnippet(v.notes, 70)}` });
  }

  const changes = await ctx.db.execute<{ appId: number; country: string; name: string; seenOn: string; iap: Iap[] | null; price: number | null; iap0: Iap[] | null; price0: number | null; known: Iap[] | null; watched: number; currency: string | null }>(sql`
    with w(app_id, country) as (values ${sql.raw(pairs.join(","))})
    select c.app_id::float8 "appId", c.country, coalesce(m.brand, a.name) "name", c.seen_on::text "seenOn", c.iap, c.price::float8 price, p.iap iap0, p.price::float8 price0, a.currency,
           (select jsonb_agg(i) from app_store_changes x cross join lateral jsonb_array_elements(x.iap) i where x.app_id = c.app_id and x.country = c.country and x.seen_on < c.seen_on and jsonb_typeof(x.iap) = 'array') known,
           (select c.seen_on - min(x.seen_on) from app_store_changes x where x.app_id = c.app_id and x.country = c.country)::int watched
    from w join app_store_changes c on c.app_id = w.app_id and c.country = w.country join apps a on a.app_id = c.app_id and a.country = c.country left join app_markets m on m.app_id = c.app_id
    join lateral (select * from app_store_changes x where x.app_id = c.app_id and x.country = c.country and x.seen_on < c.seen_on order by x.seen_on desc limit 1) p on true
    where c.seen_on >= current_date - 2
      -- 每个国家只报一次；同一天几国一起改价的合成一条
      and not exists (select 1 from alerts_sent s where s.key ~ ('^store:' || c.app_id || ':([a-z+]*[+])?' || c.country || '([+][a-z+]*)?:' || c.seen_on))
    order by c.app_id, array_position(array['us', 'jp', 'cn'], c.country)`);
  for (const same of Map.groupBy(changes.map((c) => ({ ...c, moves: priceMoves(c) })).filter((c) => c.moves.length), (c) => `${c.appId}:${c.seenOn}`).values()) {
    const c = same[0]!;
    found.push({ key: `store:${c.appId}:${same.map((x) => x.country).join("+")}:${c.seenOn}`, text: `竞品 ${shortName(c.name)} 改价：${same.map((x) => `${COUNTRIES[x.country as Country].name}${x.moves.join("、")}`).join("；")}`.slice(0, 200) });
  }

  const rivals = ctx.cfg.watch.filter((w) => w.rival).map((w) => w.id);
  const joined = await ctx.db.execute<{ id: number; name: string; market: string; usd: number; days: number }>(sql`
    select m.app_id::float8 id, max(a.name) name, k.name market, sum(m.usd)::float8 usd, max(m.days)::int days
    from app_money m join app_markets x on x.app_id = m.app_id join markets k on k.id = x.market_id join apps a on a.app_id = m.app_id and a.country = m.country
    where m.newcomer and (exists (select 1 from market_marks mk where mk.market_id = k.id and mk.mark = 'follow')
       or (select count(*) from app_markets y where y.market_id = k.id and y.app_id = any(${`{${rivals.join(",")}}`}::bigint[])) >= 3)
    group by m.app_id, k.name having min(m.first_on) >= current_date - 3 and sum(m.usd) >= ${EARN}`);
  for (const j of joined) found.push({ key: `new:${j.id}`, text: `${j.market}来了新人 ${j.name}，上榜 ${j.days} 天，按现在的名次折每月约${usdText(j.usd)}` });

  const sent: string[] = [];
  for (const f of found) {
    // 同一个竞品 7 天内只推一次名次（几国几个榜轮流进前 10 时不连发）
    if (f.key.startsWith("rank:")) {
      const app = f.key.split(":")[1];
      const [dup] = await ctx.db.execute<{ n: number }>(sql`select count(*)::int n from alerts_sent where key like ${`rank:${app}:%`} and sent_at > now() - interval '7 days'`);
      if ((dup?.n ?? 0) > 0) continue;
    }
    const r = await ctx.db.execute(sql`insert into alerts_sent (key, text, sent_at) values (${f.key}, ${f.text}, now()) on conflict (key) do nothing returning 1`);
    if ((r as unknown as unknown[]).length) sent.push(f.text);
  }
  // 一件事一条通知，点开就能看全
  for (const [i, t] of sent.entries()) { log("alerts", t); if (i < 5) notify(t); }
  return sent;
}
