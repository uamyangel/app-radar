/**
 * 本周：一段时间里（默认最近 7 天）值得你知道的变化。网页的本周页和每周邮件共用这一份查询，全部来自数据，不调 AI。
 *   新机会      这段时间第一次出现的值得看 / 观察的机会（按它最早的事件被发现的日期，不按卡片创建日：12-06 合并卡片时全部重建过）
 *   新成员      已有机会里新冒头的 App
 *   走势        机会的成员在榜单上明显上去或下来（opportunity_daily，和 7 天前比）
 *   复核        到期的第 30 / 90 天复核结果
 *   复核成绩    按卡片第一次给的结论分组，事件现在还站不站得住：检验卡片的判断有没有信息量
 *   竞品        追踪名单里的新版本、名次大幅变化、副标题 / 内购 / 价格变化
 *   定价        机会相关 App 的副标题、内购、价格变化
 */
import { sql } from "drizzle-orm";
import type { Db } from "./db.ts";

export type DigestApp = { appId: number; country: string; name: string; iconUrl: string | null };
export type DigestOpp = {
  id: number; name: string; verdict: string; title: string; reason: string; firstSeen: string; countries: string[]; apps: DigestApp[];
};
export type DigestJoin = { id: number; name: string; verdict: string; title: string; apps: (DigestApp & { kind: string; detectedOn: string })[] };
export type DigestMove = {
  id: number; name: string; verdict: string; title: string; country: string; direction: "up" | "down";
  text: string; score: number;
};
export type DigestCheck = {
  eventId: number; oppId: number | null; oppTitle: string | null; app: DigestApp; kind: string; day: string; held: boolean;
  firstVerdict: string | null; detail: string;
};
export type ScoreRow = { verdict: string; events: number; live: number; liveHeld: number; formal: number; formalHeld: number };
export type StoreChange = { app: DigestApp; seenOn: string; texts: string[] };
/** countries：同一个版本在几个国家上架时合成一条 */
export type WatchChange = { app: DigestApp; kind: "version" | "rank" | "store"; at: string; text: string; countries: string[] };
export type WeekDigest = {
  from: string; to: string; days: number;
  lead: string | null; leadWeek: string | null;
  newOpps: DigestOpp[]; newSkips: number;
  joined: DigestJoin[];
  moves: DigestMove[];
  checks: DigestCheck[];
  scorecard: ScoreRow[];
  pricing: StoreChange[];
  watch: WatchChange[];
  mechanisms: { builtOn: string | null; count: number };
};

const ids = (xs: number[]) => `{${xs.join(",")}}`;
const CC: Record<string, string> = { us: "美", jp: "日", cn: "中" };
const CHART: Record<string, string> = { free: "免费榜", paid: "付费榜", grossing: "畅销榜" };

/**
 * days：往回看几天（截止到最新一天的榜单）。watch：追踪名单（在 config.yaml，由调用方传入）。
 */
export async function weekDigest(db: Db, opts: { days?: number; watch: { id: number; countries: string[] }[]; genreName: (id: number) => string }): Promise<WeekDigest> {
  const days = opts.days ?? 7;
  const [r] = await db.execute<{ to: string; from: string }>(sql`
    select max(snapshot_date)::text "to", (max(snapshot_date) - ${days}::int)::text "from" from chart_snapshots`);
  const to = r?.to ?? new Date().toISOString().slice(0, 10);
  const from = r?.from ?? to;

  // ── 新机会：最早的事件在 (from, to] 里被发现
  const newOppRows = await db.execute<{ id: number; name: string; verdict: string; title: string; reason: string; firstSeen: string }>(sql`
    with f as (select opportunity_id id, min(detected_on) d from opportunity_events where opportunity_id is not null group by 1)
    select o.id::float8 id, o.name, o.card->>'verdict' verdict, o.card->>'title' title, o.card->>'verdict_reason' reason, f.d::text "firstSeen"
    from opportunities o join f on f.id = o.id
    where o.card is not null and f.d > ${from}::date and f.d <= ${to}::date
    order by (o.card->>'verdict' = 'follow') desc, f.d desc, o.id desc`);
  const newSkips = newOppRows.filter((o) => o.verdict === "skip").length;
  const shownOpps = newOppRows.filter((o) => o.verdict !== "skip");

  // 成员 App（新机会的、已有机会新加入的）
  const joinRows = await db.execute<{ oppId: number; name: string; verdict: string; title: string; appId: number; country: string; appName: string; iconUrl: string | null; kind: string; detectedOn: string }>(sql`
    select o.id::float8 "oppId", o.name, o.card->>'verdict' verdict, o.card->>'title' title, e.app_id::float8 "appId", e.country,
           a.name "appName", a.icon_url "iconUrl", e.kind, e.detected_on::text "detectedOn"
    from opportunity_events e join opportunities o on o.id = e.opportunity_id
    join apps a on a.app_id = e.app_id and a.country = e.country
    where e.detected_on > ${from}::date and e.detected_on <= ${to}::date and o.card->>'verdict' in ('follow', 'watch')
    order by e.detected_on desc`);
  const newIds = new Set(newOppRows.map((o) => o.id));
  const appsOf = async (oppIds: number[]) => oppIds.length === 0 ? [] : db.execute<DigestApp & { oppId: number }>(sql`
    select distinct on (e.opportunity_id, e.app_id) e.opportunity_id::float8 "oppId", e.app_id::float8 "appId", e.country, a.name, a.icon_url "iconUrl"
    from opportunity_events e join apps a on a.app_id = e.app_id and a.country = e.country
    where e.opportunity_id = any(${ids(oppIds)}::bigint[]) order by e.opportunity_id, e.app_id, (e.country = 'us') desc`);
  const oppApps = await appsOf(shownOpps.map((o) => o.id));
  const newOpps: DigestOpp[] = shownOpps.map((o) => {
    const as = oppApps.filter((a) => a.oppId === o.id).map(({ oppId: _, ...a }) => a);
    const countries = [...new Set(joinRows.filter((j) => j.oppId === o.id).map((j) => j.country).concat(as.map((a) => a.country)))];
    return { ...o, countries, apps: as.slice(0, 4) };
  });
  const joinedMap = new Map<number, DigestJoin>();
  for (const j of joinRows.filter((x) => !newIds.has(x.oppId))) {
    const g = joinedMap.get(j.oppId) ?? { id: j.oppId, name: j.name, verdict: j.verdict, title: j.title, apps: [] };
    g.apps.push({ appId: j.appId, country: j.country, name: j.appName, iconUrl: j.iconUrl, kind: j.kind, detectedOn: j.detectedOn });
    joinedMap.set(j.oppId, g);
  }
  const joined = [...joinedMap.values()].sort((a, b) => (a.verdict === "follow" ? 0 : 1) - (b.verdict === "follow" ? 0 : 1));

  // ── 走势：值得看 / 观察的机会，今天和 N 天前（缺数据往前找 3 天）比；最近 7 天才冒出来的在「新机会」里看过了，不重复
  const week = new Date(Date.parse(to) - 7 * 86_400_000).toISOString().slice(0, 10);
  const freshIds = newOppRows.filter((o) => o.firstSeen > week).map((o) => o.id);
  const moveRows = await db.execute<{
    id: number; name: string; verdict: string; title: string; country: string; apps: number;
    g: number | null; g0: number | null; p: number | null; p0: number | null; on: number; on0: number | null; r7: number | null; r70: number | null; had: boolean;
  }>(sql`
    with now_ as (select * from opportunity_daily where snapshot_date = ${to}::date),
    before as (select distinct on (opportunity_id, country) * from opportunity_daily
               where snapshot_date between ${to}::date - ${days + 3}::int and ${to}::date - ${days}::int
               order by opportunity_id, country, snapshot_date desc)
    select o.id::float8 id, o.name, o.card->>'verdict' verdict, o.card->>'title' title, n.country, n.apps,
           n.grossing_best g, b.grossing_best g0, n.paid_best p, b.paid_best p0, n.on_chart "on", b.on_chart on0, n.ratings_7d r7, b.ratings_7d r70,
           b.opportunity_id is not null had
    from now_ n join opportunities o on o.id = n.opportunity_id
    left join before b on b.opportunity_id = n.opportunity_id and b.country = n.country
    where o.card->>'verdict' in ('follow', 'watch') and o.id <> all(${ids(freshIds)}::bigint[])`);
  const moves: DigestMove[] = [];
  for (const m of moveRows) {
    // 那天还没有数据（采集从 11-20 开始、或机会的事件还没出现）就不比，免得全显示成「榜外 → #x」
    if (!m.had) continue;
    const parts: string[] = [];
    let score = 0;
    let dir: "up" | "down" = "up";
    const cc = CC[m.country] ?? m.country;
    const rank = (x: number | null) => (x === null ? "榜外" : `#${x}`);
    // 畅销榜：进前 20、或上升 15 名以上；掉出前 100 或下降 30 名以上
    if (m.g !== null && (m.g0 === null ? m.g <= 50 : m.g0 - m.g >= 15 || (m.g <= 20 && m.g0 > 20))) {
      parts.push(`${cc}畅销榜 ${rank(m.g0)} → #${m.g}`); score += 100 - m.g + (m.g0 === null ? 30 : m.g0 - m.g);
    } else if (m.g0 !== null && m.g0 <= 50 && (m.g === null || m.g - m.g0 >= 30)) {
      parts.push(`${cc}畅销榜 #${m.g0} → ${rank(m.g)}`); score += 60; dir = "down";
    }
    // 付费榜：进前 5、或上升 10 名以上；掉出榜
    if (m.p !== null && (m.p0 === null ? m.p <= 10 : m.p0 - m.p >= 10 || (m.p <= 5 && m.p0 > 5))) {
      parts.push(`${cc}付费榜 ${rank(m.p0)} → #${m.p}`); score += 40 - m.p + (m.p0 === null ? 20 : m.p0 - m.p);
    } else if (m.p0 !== null && m.p0 <= 10 && m.p === null && parts.length === 0) {
      parts.push(`${cc}付费榜 #${m.p0} → 榜外`); score += 30; dir = "down";
    }
    // 评分增速翻倍（至少 50 条/周）或腰斩
    if (m.r7 !== null && m.r70 !== null && m.r7 >= 50 && m.r7 >= m.r70 * 2) {
      parts.push(`${cc}区近 7 天新增评分 ${m.r70} → ${m.r7}`); score += Math.min(80, m.r7 / Math.max(m.r70, 1) * 10);
    } else if (m.r7 !== null && m.r70 !== null && m.r70 >= 100 && m.r7 <= m.r70 / 2 && parts.length === 0) {
      parts.push(`${cc}区近 7 天新增评分 ${m.r70} → ${m.r7}`); score += 20; dir = "down";
    }
    if (parts.length) moves.push({ id: m.id, name: m.name, verdict: m.verdict, title: m.title, country: m.country, direction: dir, text: parts.join("，"), score });
  }
  moves.sort((a, b) => (a.direction === b.direction ? b.score - a.score : a.direction === "up" ? -1 : 1));

  // ── 复核：这段时间到期的正式复核
  const checkRows = await db.execute<{ eventId: number; oppId: number | null; oppTitle: string | null; appId: number; country: string; name: string; iconUrl: string | null; kind: string; day: string; c: Record<string, unknown>; firstVerdict: string | null }>(sql`
    select e.id::float8 "eventId", e.opportunity_id::float8 "oppId", o.card->>'title' "oppTitle", e.app_id::float8 "appId", e.country, a.name, a.icon_url "iconUrl",
           e.kind, k.key "day", k.value c, e.first_verdict "firstVerdict"
    from opportunity_events e cross join lateral jsonb_each(e.checks) k
    join apps a on a.app_id = e.app_id and a.country = e.country
    left join opportunities o on o.id = e.opportunity_id
    where (k.value->>'on')::date > ${from}::date and (k.value->>'on')::date <= ${to}::date
    order by (k.value->>'held')::boolean desc, e.first_verdict, e.id`);
  const checks: DigestCheck[] = checkRows.map((x) => ({
    eventId: x.eventId, oppId: x.oppId, oppTitle: x.oppTitle, app: { appId: x.appId, country: x.country, name: x.name, iconUrl: x.iconUrl },
    kind: x.kind, day: x.day, held: x.c.held === true, firstVerdict: x.firstVerdict, detail: checkDetail(x.kind, x.c),
  }));

  // ── 复核成绩：按卡片第一次给的结论
  const scorecard = await db.execute<ScoreRow>(sql`
    select first_verdict verdict, count(*)::int events,
           count(live)::int live, count(*) filter (where (live->>'held')::boolean)::int "liveHeld",
           count(*) filter (where checks ? '30')::int formal, count(*) filter (where (checks->'30'->>'held')::boolean)::int "formalHeld"
    from opportunity_events where first_verdict is not null group by 1
    order by array_position(array['follow','watch','skip'], first_verdict)`);

  // ── 定价和定位变化：机会相关 App 和追踪名单，第一次抓到的那行不算变化
  const watchPairs = opts.watch.flatMap((w) => w.countries.map((c) => `(${w.id},'${c.replace(/[^a-z]/g, "")}')`));
  const changeRows = await db.execute<{ appId: number; country: string; name: string; iconUrl: string | null; seenOn: string; sub: string | null; iap: Iap[] | null; price: number | null; sub0: string | null; iap0: Iap[] | null; price0: number | null; currency: string | null; watched: boolean }>(sql`
    select c.app_id::float8 "appId", c.country, a.name, a.icon_url "iconUrl", c.seen_on::text "seenOn", c.subtitle sub, c.iap, c.price::float8 price,
           p.subtitle sub0, p.iap iap0, p.price::float8 price0, a.currency,
           ${watchPairs.length ? sql.raw(`(c.app_id, c.country) in (${watchPairs.join(",")})`) : sql`false`} watched
    from app_store_changes c join apps a on a.app_id = c.app_id and a.country = c.country
    join lateral (select * from app_store_changes x where x.app_id = c.app_id and x.country = c.country and x.seen_on < c.seen_on order by x.seen_on desc limit 1) p on true
    where c.seen_on > ${from}::date and c.seen_on <= ${to}::date
    order by c.seen_on desc`);
  const pricing: StoreChange[] = [];
  const watch: WatchChange[] = [];
  for (const c of changeRows) {
    const texts = storeDiff(c);
    if (!texts.length) continue;
    const app = { appId: c.appId, country: c.country, name: c.name, iconUrl: c.iconUrl };
    if (c.watched) watch.push({ app, kind: "store", at: c.seenOn, text: texts.join("；"), countries: [c.country] });
    else pricing.push({ app, seenOn: c.seenOn, texts });
  }

  // ── 竞品：新版本、名次大幅变化
  if (watchPairs.length) {
    const vers = await db.execute<{ appId: number; country: string; name: string; iconUrl: string | null; version: string; at: string; notes: string | null }>(sql`
      select v.app_id::float8 "appId", v.country, a.name, a.icon_url "iconUrl", v.version, v.first_seen::text at, left(v.release_notes, 140) notes
      from app_versions v join apps a on a.app_id = v.app_id and a.country = v.country
      where ${sql.raw(`(v.app_id, v.country) in (${watchPairs.join(",")})`)} and v.first_seen > ${from}::date and v.first_seen <= ${to}::date
        and exists (select 1 from app_versions w where w.app_id = v.app_id and w.country = v.country and w.first_seen < v.first_seen)
      order by v.first_seen desc`);
    // 同一个版本号在几个国家各出现一次：合成一条，名字和更新说明优先用中国区的（中文），再美国
    const pref = (c: string) => ["cn", "us", "jp"].indexOf(c);
    const byVer = new Map<string, (typeof vers)[number][]>();
    for (const v of vers) byVer.set(`${v.appId}|${v.version}`, [...(byVer.get(`${v.appId}|${v.version}`) ?? []), v]);
    for (const g of byVer.values()) {
      const v = [...g].sort((a, b) => pref(a.country) - pref(b.country))[0]!;
      const at = g.map((x) => x.at).sort()[0]!;
      watch.push({ app: { appId: v.appId, country: v.country, name: v.name, iconUrl: v.iconUrl }, kind: "version", at, countries: g.map((x) => x.country).sort((a, b) => pref(a) - pref(b)),
        text: `新版本 ${v.version}${v.notes ? `：${v.notes.replace(/\s+/g, " ")}` : ""}` });
    }
    const ranks = await db.execute<{ appId: number; country: string; name: string; iconUrl: string | null; genre: number | null; chart: string | null; rk: number | null; rk0: number | null }>(sql`
      with w(app_id, country) as (values ${sql.raw(watchPairs.join(","))}),
      best as (
        select w.app_id, w.country, cs.snapshot_date d, cs.genre_id, cs.chart_type, u.rk::int rk,
               row_number() over (partition by w.app_id, w.country, cs.snapshot_date order by u.rk) n
        from w join chart_snapshots cs on cs.country = w.country and cs.genre_id <> 0
          and cs.snapshot_date in (${to}::date, ${to}::date - ${days}::int)
        cross join lateral unnest(cs.app_ids) with ordinality u(app_id, rk) where u.app_id = w.app_id)
      select w.app_id::float8 "appId", w.country, a.name, a.icon_url "iconUrl", nb.genre_id genre, nb.chart_type chart, nb.rk,
             (select b.rk from best b where b.app_id = w.app_id and b.country = w.country and b.d = ${to}::date - ${days}::int
                and b.genre_id = coalesce(nb.genre_id, b.genre_id) and b.chart_type = coalesce(nb.chart_type, b.chart_type) order by b.rk limit 1) rk0
      from w join apps a on a.app_id = w.app_id and a.country = w.country
      left join best nb on nb.app_id = w.app_id and nb.country = w.country and nb.d = ${to}::date and nb.n = 1`);
    for (const x of ranks) {
      const app = { appId: x.appId, country: x.country, name: x.name, iconUrl: x.iconUrl };
      const where = x.genre !== null ? `${opts.genreName(x.genre)}${CHART[x.chart ?? ""] ?? ""}` : "品类榜";
      if (x.rk !== null && (x.rk0 === null || x.rk0 - x.rk >= 10)) watch.push({ app, kind: "rank", at: to, countries: [x.country], text: `${where} ${x.rk0 === null ? "榜外" : `#${x.rk0}`} → #${x.rk}` });
      else if (x.rk0 !== null && (x.rk === null || x.rk - x.rk0 >= 20)) watch.push({ app, kind: "rank", at: to, countries: [x.country], text: `${where} #${x.rk0} → ${x.rk === null ? "榜外" : `#${x.rk}`}` });
    }
  }
  watch.sort((a, b) => b.at.localeCompare(a.at));

  const [mech] = await db.execute<{ builtOn: string | null; count: number }>(sql`select max(built_on)::text "builtOn", count(*)::int count from mechanisms`);
  const [lead] = await db.execute<{ lead: string; week: string }>(sql`select lead, week_start::text week from digests order by week_start desc limit 1`);

  return {
    from, to, days, lead: lead?.lead ?? null, leadWeek: lead?.week ?? null,
    newOpps, newSkips, joined, moves: moves.slice(0, 20), checks, scorecard, pricing: pricing.slice(0, 30), watch: watch.slice(0, 40),
    mechanisms: { builtOn: mech?.builtOn ?? null, count: mech?.count ?? 0 },
  };
}

type Iap = { name: string; price: number; priceText: string };

/** 两次商店页之间改了什么：副标题、买断价、内购（新增、去掉、改价） */
export function storeDiff(c: { sub: string | null; sub0: string | null; iap: Iap[] | null; iap0: Iap[] | null; price: number | null; price0: number | null; currency: string | null }): string[] {
  const out: string[] = [];
  if ((c.sub ?? "") !== (c.sub0 ?? "")) out.push(`副标题「${c.sub0 ?? "无"}」→「${c.sub ?? "无"}」`);
  if (c.price !== null && c.price0 !== null && c.price !== c.price0) out.push(`买断价 ${c.price0} → ${c.price}${c.currency ? ` ${c.currency}` : ""}`);
  const key = (x: Iap) => x.name.toLowerCase();
  const before = new Map((c.iap0 ?? []).map((x) => [key(x), x]));
  const after = new Map((c.iap ?? []).map((x) => [key(x), x]));
  const added = [...after.values()].filter((x) => !before.has(key(x)));
  const removed = [...before.values()].filter((x) => !after.has(key(x)));
  const repriced = [...after.values()].filter((x) => before.has(key(x)) && before.get(key(x))!.price !== x.price);
  if (repriced.length) out.push(`内购改价：${repriced.map((x) => `${x.name} ${before.get(key(x))!.priceText} → ${x.priceText}`).join("、")}`);
  // 商店页只列前 10 个热门内购，名单进出多半是热门程度变化；只在价格档位真的变了时报
  const prices = (xs: Iap[]) => new Set(xs.map((x) => x.price));
  const newTiers = added.filter((x) => !prices(c.iap0 ?? []).has(x.price));
  const goneTiers = removed.filter((x) => !prices(c.iap ?? []).has(x.price));
  if (newTiers.length) out.push(`新的内购价位：${newTiers.map((x) => `${x.name} ${x.priceText}`).join("、")}`);
  if (goneTiers.length) out.push(`去掉的内购价位：${goneTiers.map((x) => `${x.name} ${x.priceText}`).join("、")}`);
  return out;
}

function checkDetail(kind: string, c: Record<string, unknown>): string {
  if (kind === "paid_new") {
    const ranks = [c.paid_rank ? `付费榜第 ${c.paid_rank}` : null, c.grossing_rank ? `畅销榜第 ${c.grossing_rank}` : null].filter(Boolean).join("、");
    return ranks || "不在付费榜和畅销榜上";
  }
  if (c.dropped) return "查不到评分数据";
  return c.per_day_since !== null && c.per_day_since !== undefined ? `触发以来日均 +${c.per_day_since} 条评分` : "没有评分数据";
}
