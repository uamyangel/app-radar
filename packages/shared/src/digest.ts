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
import { loadPriority, passesTop, topMisses, type Backtest } from "./priority.ts";

export type DigestApp = { appId: number; country: string; name: string; iconUrl: string | null };
export type DigestOpp = {
  id: number; name: string; verdict: string; title: string; reason: string; firstSeen: string; countries: string[]; apps: DigestApp[];
  /** 程序算的先后分和依据（priority.ts） */
  score: number | null; reasons: string[]; scaleText: string | null;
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
/**
 * 复核成绩的一行：按事件第一次上卡片时的结论分组。held = 今天还在榜（付费新品：付费榜前 25 或畅销榜前 100；起量：畅销榜前 100），
 * better = 今天畅销榜名次比触发那天靠前（含新进）。base* 是同期对照组按这一组的事件类型比例折算出来的期望值。
 */
export type ScoreRow = { verdict: string; events: number; held: number; better: number; baseHeld: number | null; baseBetter: number | null; formal: number; formalHeld: number };
/** 对照组：触发那天同一国家、同一名次段、同样上架时长，但没触发事件的 App */
export type ControlRow = { kind: string; n: number; held: number; better: number };
/** 本周先看：这段时间有动静的机会里按 priority 排前 3 */
/** 先看的一个怎么下手（每周摘要时由模型写，见 pipeline digest 的 TOP_SYSTEM） */
/** entry_ok：切口有没有站得住的证据（一个和付费墙无关的差异、至少两条独立证据、小团队两周能做出第一版）；旧摘要没有这个字段，当作站得住 */
export type TopPlan = { entry: string; action: string; give_up: string; conflict: string; entry_ok?: boolean; why_not?: string };

/** 切口站不住、或者卡片和依据对不上的，不进先看（列在「候选」里） */
export function weakPlan(p: TopPlan | null | undefined): boolean {
  if (!p) return false;
  return p.entry_ok === false || !!p.conflict || /看不出差异|证据(很|偏)?薄|只有一条|单条评论|各只有/.test(p.entry);
}
/** 离你最近：摄影品类或和你的产品同一群用户的机会，个例也算（你拿现有相机能力最容易做） */
export type DigestNear = { id: number; title: string; reasons: string[]; flags: string[]; apps: DigestApp[] };
/** miss：补位的那几个差的是哪条门槛；过线的为 null */
export type DigestTop = { id: number; title: string; verdict: string; score: number; reasons: string[]; scaleText: string | null; why: string; next: string | null; plan: TopPlan | null; miss: string | null; apps: DigestApp[] };
export type RivalPoint = { text: string; appIds: number[]; headline?: string };
export type StoreChange = { app: DigestApp; seenOn: string; texts: string[] };
/** countries：同一个版本在几个国家上架时合成一条 */
export type WatchChange = { app: DigestApp; kind: "model" | "core" | "version" | "rank" | "store"; at: string; text: string; countries: string[] };
export type WeekDigest = {
  from: string; to: string; days: number;
  lead: string | null; leadWeek: string | null;
  top: DigestTop[];
  /** 过了门槛、但切口站不住的（每周摘要的模型判断）；先看为空时告诉他这周没有值得动手的新方向 */
  weak: DigestTop[];
  /** 先看的候选（过门槛的前 5 个 + 补位），每周摘要给它们写下手计划，再按切口筛出先看 */
  pool: DigestTop[];
  near: DigestNear[];
  newOpps: DigestOpp[]; newSkips: number; newNoGo: number;
  joined: DigestJoin[];
  moves: DigestMove[];
  checks: DigestCheck[];
  scorecard: ScoreRow[]; control: ControlRow[]; backtest: Backtest | null;
  rivals: { week: string; asOf?: string; points: RivalPoint[] } | null;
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
  const allNewRows = await db.execute<{ id: number; name: string; verdict: string; title: string; reason: string; firstSeen: string; noGo: string | null }>(sql`
    with f as (select opportunity_id id, min(detected_on) d from opportunity_events where opportunity_id is not null group by 1)
    select o.id::float8 id, o.name, o.card->>'verdict' verdict, o.card->>'title' title, o.card->>'verdict_reason' reason, f.d::text "firstSeen",
           o.fit->>'noGo' "noGo"
    from opportunities o join f on f.id = o.id
    where o.card is not null and f.d > ${from}::date and f.d <= ${to}::date
    order by (o.card->>'verdict' = 'follow') desc, f.d desc, o.id desc`);
  // 你不做的领域不进本周页（机制页里还会用到）
  const newNoGo = allNewRows.filter((o) => o.noGo && o.verdict !== "skip").length;
  const newOppRows = allNewRows.filter((o) => !o.noGo);
  const newSkips = newOppRows.filter((o) => o.verdict === "skip").length;
  const shownOpps = newOppRows.filter((o) => o.verdict !== "skip");

  // 成员 App（新机会的、已有机会新加入的）
  const joinRows = await db.execute<{ oppId: number; name: string; verdict: string; title: string; appId: number; country: string; appName: string; iconUrl: string | null; kind: string; detectedOn: string }>(sql`
    select o.id::float8 "oppId", o.name, o.card->>'verdict' verdict, o.card->>'title' title, e.app_id::float8 "appId", e.country,
           a.name "appName", a.icon_url "iconUrl", e.kind, e.detected_on::text "detectedOn"
    from opportunity_events e join opportunities o on o.id = e.opportunity_id
    join apps a on a.app_id = e.app_id and a.country = e.country
    where e.detected_on > ${from}::date and e.detected_on <= ${to}::date and o.card->>'verdict' in ('follow', 'watch') and o.fit->>'noGo' is null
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
    return { ...o, countries, apps: as.slice(0, 4), score: null, reasons: [], scaleText: null };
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
    where o.card->>'verdict' in ('follow', 'watch') and o.fit->>'noGo' is null and o.id <> all(${ids(freshIds)}::bigint[])`);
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

  // ── 复核成绩：按卡片第一次给的结论，和同期对照组比（computeScorecard，复核步骤每天算好存进 insight_cache）
  const [cached] = await db.execute<{ value: { scorecard: ScoreRow[]; control: ControlRow[] } }>(sql`select value from insight_cache where key = 'scorecard'`);
  const { scorecard, control } = cached?.value ?? { scorecard: [], control: [] };
  const [bt] = await db.execute<{ value: Backtest }>(sql`select value from insight_cache where key = 'priority_backtest'`);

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
      select v.app_id::float8 "appId", v.country, a.name, a.icon_url "iconUrl", v.version,
        -- 日期用 Apple 的发布日（UTC），和跟踪页一致；没有就用发现那天
        coalesce((v.version_date at time zone 'UTC')::date, v.first_seen)::text at, left(v.release_notes, 600) notes
      from app_versions v join apps a on a.app_id = v.app_id and a.country = v.country
      where ${sql.raw(`(v.app_id, v.country) in (${watchPairs.join(",")})`)} and v.first_seen > ${from}::date and v.first_seen <= ${to}::date
        and exists (select 1 from app_versions w where w.app_id = v.app_id and w.country = v.country and w.first_seen < v.first_seen)
        -- 更新说明和上一版一字不差的，没有新信息
        and v.release_notes is distinct from (select w.release_notes from app_versions w where w.app_id = v.app_id and w.country = v.country and w.first_seen < v.first_seen order by w.first_seen desc limit 1)
      order by v.first_seen desc`);
    // 同一个版本号在几个国家各出现一次：合成一条，名字和更新说明优先用中国区的（中文），再美国
    const pref = (c: string) => ["cn", "us", "jp"].indexOf(c);
    const byVer = new Map<string, (typeof vers)[number][]>();
    for (const v of vers) byVer.set(`${v.appId}|${v.version}`, [...(byVer.get(`${v.appId}|${v.version}`) ?? []), v]);
    for (const g of byVer.values()) {
      // 每个国家的更新说明都看：有一个提到收费方式就算改收费；全是修 bug 的不列
      const kinds = g.map((x) => notesKind(x.notes));
      if (kinds.every((k) => k === "trivial")) continue;
      const model = kinds.indexOf("model");
      const core = g.findIndex((x) => coreFeature(x.notes));
      const v = model >= 0 ? g[model]! : core >= 0 ? g[core]! : [...g].sort((a, b) => pref(a.country) - pref(b.country))[0]!;
      const at = g.map((x) => x.at).sort()[0]!;
      watch.push({ app: { appId: v.appId, country: v.country, name: v.name, iconUrl: v.iconUrl }, kind: model >= 0 ? "model" : core >= 0 ? "core" : "version", at, countries: g.map((x) => x.country).sort((a, b) => pref(a) - pref(b)),
        text: model >= 0 ? `提到收费或付费页 · 新版本 ${v.version}：${modelSnippet(v.notes, 140)}`
          : core >= 0 ? `涉及构图或取景指导 · 新版本 ${v.version}：${coreSnippet(v.notes, 140)}`
          : `新版本 ${v.version}${v.notes ? `：${v.notes.replace(/\s+/g, " ")}` : ""}` });
    }
    const ranks = await db.execute<{ appId: number; country: string; name: string; iconUrl: string | null; genre: number | null; chart: string | null; rk: number | null; rk0: number | null; rc: number | null; rc7: number | null }>(sql`
      with w(app_id, country) as (values ${sql.raw(watchPairs.join(","))}),
      best as (
        select w.app_id, w.country, cs.snapshot_date d, cs.genre_id, cs.chart_type, u.rk::int rk,
               row_number() over (partition by w.app_id, w.country, cs.snapshot_date order by u.rk) n
        from w join chart_snapshots cs on cs.country = w.country and cs.genre_id <> 0
          and cs.snapshot_date in (${to}::date, ${to}::date - ${days}::int)
        cross join lateral unnest(cs.app_ids) with ordinality u(app_id, rk) where u.app_id = w.app_id)
      select w.app_id::float8 "appId", w.country, a.name, a.icon_url "iconUrl", nb.genre_id genre, nb.chart_type chart, nb.rk, a.rating_count rc,
             a.rating_count - (select x.rating_count from app_rating_daily x where x.app_id = w.app_id and x.country = w.country
                                 and x.snapshot_date between ${to}::date - 10 and ${to}::date - 7 and x.rating_count is not null order by x.snapshot_date desc limit 1) rc7,
             (select b.rk from best b where b.app_id = w.app_id and b.country = w.country and b.d = ${to}::date - ${days}::int
                and b.genre_id = coalesce(nb.genre_id, b.genre_id) and b.chart_type = coalesce(nb.chart_type, b.chart_type) order by b.rk limit 1) rk0
      from w join apps a on a.app_id = w.app_id and a.country = w.country
      left join best nb on nb.app_id = w.app_id and nb.country = w.country and nb.d = ${to}::date and nb.n = 1`);
    for (const x of ranks) {
      const app = { appId: x.appId, country: x.country, name: x.name, iconUrl: x.iconUrl };
      const where = x.genre !== null ? `${opts.genreName(x.genre)}${CHART[x.chart ?? ""] ?? ""}` : "品类榜";
      // 名次旁边写评分量：评分很少时，名次靠前也可能只是几单
      const vol = x.rc !== null ? `（评分 ${x.rc.toLocaleString()}${x.rc7 !== null ? `，近 7 天 +${x.rc7}` : ""}）` : "";
      if (x.rk !== null && (x.rk0 === null || x.rk0 - x.rk >= 10)) watch.push({ app, kind: "rank", at: to, countries: [x.country], text: `${where} ${x.rk0 === null ? "榜外" : `#${x.rk0}`} → #${x.rk}${vol}` });
      else if (x.rk0 !== null && (x.rk === null || x.rk - x.rk0 >= 20)) watch.push({ app, kind: "rank", at: to, countries: [x.country], text: `${where} #${x.rk0} → ${x.rk === null ? "榜外" : `#${x.rk}`}${vol}` });
    }
  }
  // 改收费方式的在最前，其余按时间
  const pri = (k: WatchChange["kind"]) => (k === "model" ? 0 : k === "core" ? 1 : 2);
  watch.sort((a, b) => pri(a.kind) - pri(b.kind) || b.at.localeCompare(a.at));

  const [mech] = await db.execute<{ builtOn: string | null; count: number }>(sql`select max(built_on)::text "builtOn", count(*)::int count from mechanisms`);
  const [lead] = await db.execute<{ lead: string; week: string; asOf: string; rivals: RivalPoint[] | null; topNotes: Record<string, TopPlan> | null }>(sql`select lead, week_start::text week, to_char(created_at at time zone 'Asia/Shanghai', 'MM-DD HH24:MI') "asOf", rivals, top_notes "topNotes" from digests order by week_start desc limit 1`);

  // ── 先看这 3 个：这段时间新出现、有新成员或在上升的机会，按 priority 排
  const why = new Map<number, string>();
  for (const o of shownOpps) why.set(o.id, `${o.firstSeen.slice(5)} 新出现`);
  for (const j of joinedMap.values()) if (!why.has(j.id)) why.set(j.id, `新成员 ${j.apps.map((a) => a.name).slice(0, 2).join("、")}`);
  // 名次变化标明窗口，免得和依据里的「14 天上升」看起来对不上
  for (const m of moves) if (m.direction === "up" && !why.has(m.id)) why.set(m.id, m.text.replace(/(畅销榜|付费榜) /g, `$1 ${days} 天前 `));
  const prio = await loadPriority(db, [...why.keys()], opts.genreName);
  for (const o of newOpps) {
    const p = prio.get(o.id);
    if (p) Object.assign(o, { score: p.score, reasons: p.reasons, scaleText: p.scaleText });
  }
  newOpps.sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
  // 门槛见 passesTop。过线的按先后分排（钱、势头、同类空间、规模、跨国、离你近）
  const byScore = (a: [number, NonNullable<ReturnType<typeof prio.get>>], b: [number, NonNullable<ReturnType<typeof prio.get>>]) => (b[1].score ?? 0) - (a[1].score ?? 0);
  const passAll = [...prio.entries()].filter(([, p]) => passesTop(p)).sort(byScore).map(([id]) => id);
  const passIds = passAll.slice(0, 5);
  // 过线的不到 3 个：用只差「一个开发者」的补位并写明。差在拥挤、量看不出、小团队难做的不补（这三条是硬伤）
  const missOf = new Map<number, string>();
  const fill = passAll.length >= 3 ? [] : [...prio.entries()]
    .filter(([id, p]) => !passIds.includes(id) && p.score !== null && topMisses(p).length === 1 && !p.crowded && !p.hard && !p.small)
    .sort(byScore).slice(0, 3 - passAll.length);
  for (const [id, p] of fill) missOf.set(id, topMisses(p)[0]!);
  const topIds = [...passIds, ...fill.map(([id]) => id)];
  const nexts = new Map((topIds.length ? await db.execute<{ id: number; next: string | null }>(sql`
    select id::float8 id, nullif(card->>'next', '') next from opportunities where id = any(${`{${topIds.join(",")}}`}::bigint[])`) : []).map((r) => [r.id, r.next]));
  // 离你最近：这段时间有动静的、摄影品类（6008）或判为和你的产品同一群用户的，不管门槛，最多 5 个
  // 今天哪个榜都不在的不列；量小的照列、标出来（这一栏是给你拿现有相机能力去接的，小也值得知道）
  const cand = [...prio.entries()].filter(([id, p]) => p.excluded === null && !p.reasons.includes("今天各国都不在榜") && !topIds.includes(id)).map(([id]) => id);
  const nearIds = cand.length ? (await db.execute<{ id: number }>(sql`
    select o.id::float8 id from opportunities o where o.id = any(${`{${cand.join(",")}}`}::bigint[])
      and (o.fit->>'near' = 'true' or exists (select 1 from opportunity_events e join apps a on a.app_id = e.app_id and a.country = e.country
                                               where e.opportunity_id = o.id and a.primary_genre_id = 6008))`)).map((r) => r.id)
    .sort((a, b) => (prio.get(b)!.score ?? -1) - (prio.get(a)!.score ?? -1)).slice(0, 5) : [];
  const topApps = await appsOf([...topIds, ...nearIds]);
  const titles = new Map<number, { title: string; verdict: string }>();
  for (const o of shownOpps) titles.set(o.id, o);
  for (const j of joinedMap.values()) titles.set(j.id, j);
  for (const m of moves) titles.set(m.id, m);
  const pool: DigestTop[] = topIds.map((id) => {
    const p = prio.get(id)!;
    return { id, title: titles.get(id)?.title ?? "", verdict: titles.get(id)?.verdict ?? "", score: p.score!, reasons: p.reasons, scaleText: p.scaleText, why: why.get(id)!, next: nexts.get(id) ?? null, plan: lead?.topNotes?.[String(id)] ?? null, miss: missOf.get(id) ?? null,
      apps: topApps.filter((a) => a.oppId === id).map(({ oppId: _, ...a }) => a).slice(0, 4) };
  });

  // 先看：候选里切口站得住的前 3 个（没有下手计划的新机会先算站得住，等下次摘要判）
  const top = pool.filter((t) => !weakPlan(t.plan)).slice(0, 3);
  const weak = pool.filter((t) => weakPlan(t.plan));

  const near: DigestNear[] = nearIds.map((id) => {
    const p = prio.get(id)!;
    const flags = [p.single && "个例", p.small && "量小或看不出", p.crowded && "同类拥挤", p.hard && "小团队难做"].filter((x): x is string => !!x);
    return { id, title: titles.get(id)?.title ?? "", reasons: p.reasons.filter((r) => !r.startsWith("个例")).slice(0, 3), flags,
      apps: topApps.filter((a) => a.oppId === id).map(({ oppId: _, ...a }) => a).slice(0, 4) };
  });

  return {
    from, to, days, lead: lead?.lead ?? null, leadWeek: lead?.week ?? null,
    top, weak, pool, near, newOpps, newSkips, newNoGo, joined, moves: moves.slice(0, 20), checks, scorecard, control, backtest: bt?.value ?? null, pricing: pricing.slice(0, 30), watch: watch.slice(0, 40),
    rivals: lead?.rivals?.length ? { week: lead.week, asOf: lead.asOf, points: lead.rivals } : null,
    mechanisms: { builtOn: mech?.builtOn ?? null, count: mech?.count ?? 0 },
  };
}

type Iap = { name: string; price: number; priceText: string };

/** 两次商店页之间改了什么：副标题、买断价、内购（新增、去掉、改价） */
/**
 * 卡片判断里「不在你不做的领域」「也没有你在盯的竞品」这类没有信息的分句：提示词让模型不写，模型还是常写，显示前去掉。
 * 写了落在不做的领域、或点名了竞品的分句不动。
 */
export function stripBoilerplate(text: string): string {
  const neg = /(你不做|不做的领域|你(正在|在)?盯的[^，。；]{0,6}竞品|不盯这个赛道|(领域|方向)你?没有?排除)/;
  const empty = /(不沾|不涉及|无关|没碰|没有涉及|都不|不在|不落在|没有交集|也没有|不碰|不盯|不是|不同|没有它|没有?排除|不和)/;
  // 「不靠大公司资源」每张小团队能做的卡都成立，不改变判断
  const always = /不靠大公司(的)?(资源|导流|流量)/;
  return text.split(/(?<=[。；])/).map((sentence) => {
    const parts = sentence.split(/(?<=，)/);
    const kept = parts.filter((c) => !((neg.test(c) && empty.test(c) && !/但可以借|可借|可以借/.test(c)) || always.test(c)));
    if (kept.length === parts.length) return sentence;
    const s = kept.join("").replace(/[，、]$/, "");
    return s && !/[。；]$/.test(s) ? `${s}。` : s;
  }).join("").replace(/；。/g, "。").trim();
}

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

/** 更新说明：提到收费方式（转免费、订阅、买断、改价）的是 model；只有修 bug、优化体验的是 trivial */
const MODEL_RE = /(now free|free to use|completely free|no (more )?subscription|subscription|lifetime|one[- ]time (purchase|payment)|pricing|price|paywall|免费使用|改为免费|订阅|买断|终身|永久版|价格|降价|涨价|無料|サブスク|買い切り|価格|値下げ|値上げ|料金)/i;
const TRIVIAL_RE = /^[\s•·\-*]*((minor )?bug ?fix(es)?( and (performance |stability )?improvements)?|(performance|stability) improvements|修复(了)?(一些)?(已知)?(问题|bug|缺陷)|优化(了)?(产品)?(使用)?(体验|性能)|性能优化|不具合(の)?修正|軽微な(不具合の)?修正|パフォーマンスの改善)[\s,，。.、；;和及与&and修复优化已知问题体验性能提升改进]*$/i;
/** 更新涉及实时构图、取景、姿势指导（追踪名单是拍照构图相机的竞品，这是你产品的核心功能） */
const CORE_RE = /(framing|composition|viewfinder|live feedback|pose guid|posing guid|camera guid|构图|取景|姿势指导|拍照指导|構図|ポーズ.{0,6}(ガイド|提案)|撮影ガイド)/i;
/** 修 bug、提速、稳定性、换示例图或教程文案这类句子：提到构图也不算功能变化 */
const FIX_RE = /(fix|crash|bug|stabil|faster|performance|issue|修复|闪退|崩溃|稳定|卡顿|加载|不具合|修正|安定|示例照片|sample photo|教程|tutorial|文案|翻译|translat|locali[sz]|サンプル)/i;
/** 按句子切：换行、句号、项目符号 */
const sentences = (notes: string | null) => (notes ?? "").split(/\n+|(?<=[。！？!?])\s*|(?<=\.)\s+|\s[•·\-–]\s|^[•·\-–]\s/m).map((x) => x.replace(/^[\s•·\-–]+/, "").trim()).filter(Boolean);
function coreSentence(notes: string | null): string | null {
  return sentences(notes).find((x) => CORE_RE.test(x) && !FIX_RE.test(x)) ?? null;
}
/** 更新说明里有一句是在改实时构图、取景、姿势指导（修 bug、提速的句子不算） */
export function coreFeature(notes: string | null): boolean {
  return coreSentence(notes) !== null;
}
/** 截出更新说明里改构图指导的那一句 */
export function coreSnippet(notes: string | null, width = 90): string {
  const x = coreSentence(notes) ?? (notes ?? "").replace(/\s+/g, " ").trim();
  return x.length > width ? `${x.slice(0, width)}…` : x;
}

/** 更新说明里提到收费的那一段（前后各留一点），整段太长时只看开头会错过 */
export function modelSnippet(notes: string | null, width = 90): string {
  const t = (notes ?? "").replace(/\s+/g, " ").trim();
  const m = MODEL_RE.exec(t);
  if (!m) return t.slice(0, width);
  const start = Math.max(0, m.index - Math.floor(width / 3));
  return `${start > 0 ? "…" : ""}${t.slice(start, start + width)}${start + width < t.length ? "…" : ""}`;
}
export function notesKind(notes: string | null): "model" | "trivial" | "normal" {
  const t = (notes ?? "").trim();
  if (!t) return "trivial";
  if (MODEL_RE.test(t)) return "model";
  if (t.length <= 80 && TRIVIAL_RE.test(t.replace(/\s+/g, " "))) return "trivial";
  // 逐句看：每一句都是修 bug、提速、优化体验（或只是版本号标题），而且没有一句在加东西，就算只修 bug
  const ss = sentences(t);
  return t.length <= 300 && ss.length > 0 && ss.every((x) => (HEADER_RE.test(x) && x.length < 30) || (GENERIC_RE.test(x) && !FEATURE_RE.test(x))) ? "trivial" : "normal";
}
const GENERIC_RE = /(bug|fix|crash|performance|stabil|improvement|optimi[sz]|minor|tweak|polish|faster|speed|load|smooth|修复|优化|体验|性能|稳定|问题|细节|闪退|不具合|修正|改善|安定|パフォーマンス|軽微)/i;
const FEATURE_RE = /(added|\badd\b|\badds\b|introduc|new feature|新增|新功能|上线|加入|追加|新機能)/i;
const HEADER_RE = /^(new in|what'?s new|version|v?\d+(\.\d+)+|更新内容|本次更新|新版本)/i;

/**
 * 复核成绩：每个满 7 天的事件，看今天还在不在榜、畅销榜名次比触发那天有没有更靠前；
 * 对照组取触发那天同一国家里，同样名次段（付费新品：品类付费榜前 10 或畅销榜前 50；起量：品类畅销榜前 100）、
 * 同样上架时长（付费新品 7–120 天；起量 14–730 天、评分 ≥300）但从没触发过事件的 App，用同一把尺子量。
 * 事件站住率不比对照组高，说明「被选出来」本身没有多带信息；值得看不比观察高，说明卡片的分档没有多带信息。
 */
export async function computeScorecard(db: Db): Promise<{ scorecard: ScoreRow[]; control: ControlRow[] }> {
  const rows = await db.execute<{ grp: string; kind: string; r: boolean; n: number; held: number; better: number; formal: number; formalHeld: number }>(sql`
    with t as (select max(snapshot_date) t from chart_snapshots),
    ev as (select e.app_id, e.country, e.kind, e.detected_on d, e.first_verdict v, e.checks
           from opportunity_events e, t where e.first_verdict is not null and e.detected_on <= t.t - 7),
    dates as (select distinct country, d from ev union select distinct country, d - 7 from ev union select distinct country, (select t from t) from ev),
    pos as (
      select cs.country, cs.snapshot_date d, u.app_id,
             min(u.rk) filter (where cs.chart_type = 'grossing')::int g, min(u.rk) filter (where cs.chart_type = 'paid')::int p
      from chart_snapshots cs join dates on dates.country = cs.country and dates.d = cs.snapshot_date
      cross join lateral unnest(cs.app_ids) with ordinality u(app_id, rk)
      where cs.genre_id <> 0 and cs.chart_type in ('grossing', 'paid')
      group by 1, 2, 3),
    -- r：触发前 7 天名次在涨（起量看畅销榜、付费新品看付费榜；7 天前不在榜也算）。被挑出来的多半在涨，
    -- 涨上来的之后容易回落，所以对照组按同样的 r 分层，免得「畅销榜更靠前」天然对事件不利
    evx as (
      select ev.v grp, ev.kind, th.g g0, nw.g g1, nw.p p1, ev.checks,
        case when ev.kind = 'paid_new' then coalesce(th.p, th.g) is not null and (coalesce(w7.p, w7.g) is null or coalesce(w7.p, w7.g) - coalesce(th.p, th.g) >= 5)
             else th.g is not null and (w7.g is null or w7.g - th.g >= 10) end r
      from ev
      left join pos th on th.country = ev.country and th.d = ev.d and th.app_id = ev.app_id
      left join pos w7 on w7.country = ev.country and w7.d = ev.d - 7 and w7.app_id = ev.app_id
      left join pos nw on nw.country = ev.country and nw.d = (select t from t) and nw.app_id = ev.app_id),
    ctl as (
      select distinct k.kind, th.country, th.d, th.app_id, th.g g0, nw.g g1, nw.p p1,
        case when k.kind = 'paid_new' then coalesce(th.p, th.g) is not null and (coalesce(w7.p, w7.g) is null or coalesce(w7.p, w7.g) - coalesce(th.p, th.g) >= 5)
             else th.g is not null and (w7.g is null or w7.g - th.g >= 10) end r
      from (select distinct kind, country, d from ev) k
      join pos th on th.country = k.country and th.d = k.d
      join apps a on a.app_id = th.app_id and a.country = th.country
      left join pos w7 on w7.country = th.country and w7.d = k.d - 7 and w7.app_id = th.app_id
      left join pos nw on nw.country = th.country and nw.d = (select t from t) and nw.app_id = th.app_id
      where not exists (select 1 from opportunity_events x where x.app_id = th.app_id and x.country = th.country)
        and ((k.kind = 'paid_new' and (th.p <= 10 or th.g <= 50) and a.release_date::date between k.d - 120 and k.d - 7)
          or (k.kind = 'rising' and th.g <= 100 and a.release_date::date between k.d - 730 and k.d - 14 and a.rating_count >= 300))),
    all_ as (
      select grp, kind, r, g0, g1, p1, checks from evx
      union all select 'control', kind, r, g0, g1, p1, null from ctl)
    select grp, kind, r, count(*)::int n,
      count(*) filter (where case when kind = 'paid_new' then coalesce(p1 <= 25, false) or coalesce(g1 <= 100, false) else coalesce(g1 <= 100, false) end)::int held,
      count(*) filter (where g1 is not null and (g0 is null or g1 < g0))::int better,
      count(*) filter (where checks ? '30')::int formal, count(*) filter (where (checks->'30'->>'held')::boolean)::int "formalHeld"
    from all_ group by 1, 2, 3`);
  const ctl = rows.filter((r) => r.grp === "control");
  // 页面上的对照组按事件类型合计；折算期望值按（事件类型 × 触发前是否在涨）分层
  const control: ControlRow[] = [...new Set(ctl.map((r) => r.kind))].map((kind) => {
    const xs = ctl.filter((r) => r.kind === kind);
    return { kind, n: xs.reduce((a, r) => a + r.n, 0), held: xs.reduce((a, r) => a + r.held, 0), better: xs.reduce((a, r) => a + r.better, 0) };
  });
  const rate = (kind: string, rising: boolean, k: "held" | "better") => {
    const c = ctl.find((x) => x.kind === kind && x.r === rising);
    return c && c.n >= 10 ? c[k] / c.n : null;
  };
  const scorecard: ScoreRow[] = ["follow", "watch", "skip"].map((v) => {
    const rs = rows.filter((r) => r.grp === v);
    const n = rs.reduce((a, r) => a + r.n, 0);
    // 对照组的期望值：按这一组里（事件类型 × 触发前是否在涨）的比例加权
    const expect = (k: "held" | "better") => {
      if (n === 0) return null;
      let e = 0;
      for (const r of rs) { const c = rate(r.kind, r.r, k); if (c === null) return null; e += (r.n / n) * c; }
      return Math.round(e * n * 10) / 10;
    };
    return {
      verdict: v, events: n, held: rs.reduce((a, r) => a + r.held, 0), better: rs.reduce((a, r) => a + r.better, 0),
      baseHeld: expect("held"), baseBetter: expect("better"),
      formal: rs.reduce((a, r) => a + r.formal, 0), formalHeld: rs.reduce((a, r) => a + r.formalHeld, 0),
    };
  }).filter((r) => r.events > 0);
  return { scorecard, control };
}
