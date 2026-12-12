/**
 * 每周摘要：周一（北京时间）当天的榜单采完后，生成一句导语，写进 digests，发本机通知；
 * 设了环境变量 DIGEST_EMAIL 的话，再用本机 Claude Code 的 Gmail 连接器发一封邮件给自己。
 * 内容和网页的本周页是同一份查询（packages/shared/src/digest.ts），这里只把它压成一段短文字。
 */
import { digests, GENRES } from "@app-radar/shared";
import { coreFeature, modelSnippet, notesKind, weakPlan, weekDigest, type WeekDigest } from "@app-radar/shared/digest";
import { sql } from "@app-radar/shared/orm";
import { equivRankOf, smoothCurve } from "@app-radar/shared/priority";
import { z } from "zod";
import { notify } from "./auto.ts";
import { sendMailViaClaude } from "./providers.ts";
import { ask, log, recordStep, type RunCtx } from "./runner.ts";

const CC: Record<string, string> = { us: "美", jp: "日", cn: "中" };

/** 这周（周一开始）的摘要还没生成，且最新一天的榜单就是今天：返回本周一的日期，否则 null */
export async function digestDue(db: RunCtx["db"]): Promise<string | null> {
  const [x] = await db.execute<{ week: string; ready: boolean; exists: boolean }>(sql`
    with t as (select (now() at time zone 'Asia/Shanghai')::date d)
    select (t.d - ((extract(isodow from t.d)::int + 6) % 7))::text week,
           (select max(snapshot_date) from chart_snapshots) >= t.d ready,
           exists (select 1 from digests where week_start = t.d - ((extract(isodow from t.d)::int + 6) % 7)) "exists"
    from t`);
  return x && x.ready && !x.exists ? x.week : null;
}

const LeadOut = z.object({ lead: z.string().min(6).transform((t) => t.trim().slice(0, 120)) });
const LEAD_SYSTEM = `你给一位连续创业者写每周摘要的第一句话。他自己做 iOS App，在找下一个能做的产品，同时在做一款拍照构图相机，「竞品」是这款相机的对手。
输入有两部分：「先看」是程序按钱、势头、同类空间、量排出来的前几个机会（带依据）；「竞品结论」是已经写好的竞品分析。
用一到两句话（80 字以内）说这周要他拿主意的一两件事：
1. 先看第一名是什么、从哪切（先看里的「从哪切」）。「先看」为空时，直说「这周没有切口站得住的新方向」，不提候选。
2. 竞品结论里最可能改变他决定的一条：优先写整条赛道的量（构图类合计约等于第几名一个 App 的量，带口径）；某个竞品的动作只有在它近 7 天新增评分过 50 时才写进导语。
不用「信号可信」「值得细看」「值得花一小时」这类判断词，只写事实。
数字只能照抄输入里的，名次变化的时间窗口和输入一致；评分很少的名次变化不要当成大事写。口气不能比卡片自己的结论（先看里的「卡片结论」）强：卡片说先观察、量不可知的，不写「值得细看」，写成「量还看不出，先看一眼它卖的是什么」这一级。不写「本周」「总的来说」这类开头，不写建议。只输出 JSON：{"lead":"..."}`;

const RIVALS_SYSTEM = `你是一位做 iOS App 的创业者的竞品分析助手。输入是他盯的竞品最近的数据（rivals）和他正在做的产品（project）。
每个竞品有：各国的评分数和近 7 天新增评分、今天和 7 天前的最好品类名次（rank_now、rank_7d_ago）、价格、副标题和内购、近 14 天的新版本和更新说明、近 14 天商店页的变化（store_changes）、近 30 天的 1–3 星评论（gist 是一句话概括）、同一开发者其他在榜的 App。
版本上的 pricing_change 表示更新说明提到了收费（转免费、订阅、买断、改价、付费页），pricing_sentence 是那一句；core_feature 表示更新涉及实时构图、取景或姿势指导，也就是他的产品的核心功能。

第一条写整条赛道，只用 track 里的数：三个国家各一句（track 里有「构图类合计约等于」的，照抄这个换算），每国竞品合计近 7 天新增评分多少、其中多少来自副标题是滤镜或修图的 App（那部分不算构图需求）、评分最多的是谁、今天谁在畅销榜上；最后一句写对 x-camera 意味着什么：构图和姿势类合在一起有多大（照抄「约等于」的换算），哪个国家最大（只是量的比较，不替他决定先上哪国）。三国都没有在畅销榜上的，直说「这条赛道今天没有一个竞品在畅销榜上，还没有谁证明能靠它赚钱」。headline 用白话写出天花板，例如「美国构图姿势类合计≈摄影畅销榜第 95 名一个 App → 只靠构图，天花板低」，不写「干净量」这类要解释的词。
第二条写核心功能对照，只用 rivals 的副标题、latest_notes 和版本说明：实时构图取景、姿势指导、两台手机一起拍这三件事，各有哪几个竞品在做（引一句原话，写上它的评分数），没人做的直接说没人做。说「挤满」「拥挤」要有一个做这件事的 App 评分过 1000、而且近 7 天还在涨；都没过的写「有人在做，没人做起来」。headline 写成「实时构图 / 姿势 / 双机：谁在做 → ……」。
再写 2–5 条结论，每条一到两句，只写有证据、会影响他的；近 7 天新增评分最多的那个竞品必须单独写一条（它上了什么、量怎么变）：
- 先写发生了什么，具体到 App、国家、名次、价格或评分数；名次变化要结合评分量判断，评分很少时名次靠前可能只是几单，要点明
- 再写可能的原因，只写输入里有证据的：新版本加了什么、改了收费或付费页、同一开发者导流、节日、差评集中；没有证据就写「原因看不出」
- 最后写对他的产品意味着什么，具体到功能、定价、付费墙或获客
其中一条写竞品差评里共同的主题：至少两个 App 都有的，写主题、涉及哪些 App、各几条，分母用 complaints_total（近 30 天 1–3 星的全部条数），写成「近 30 天 1–3 星 N 条里 M 条」；complaints 只列了最近 20 条，N 超过 20 时写「最近 20 条里 M 条」。
有 pricing_change 或 core_feature 的版本、有 store_changes 的竞品，每个都必须写进某一条，引用那一句原话（可以翻译）。
名次变化一律写成「7 天前 #A → 今天 #B」，不要用别的时间窗口。
他的产品还没上线。最可能改变他决定的那一条，结尾加一句「这周可以：……」：10 分钟内、只能他亲手做的一件事（装哪个竞品、走到哪一步、看什么），只写这一条。
每条另写一个 headline（40 字以内）：「谁做了什么 → 对 x-camera 意味着什么」，例如「Photogenik 改免费并上了递手机取景 → 付费墙要后移」。
headline 的口气不能比正文强：评分不到 50 的 App，名次变化只能写「名次上升、量不可知」，它的功能变化也不写「已被占」「撞车」这类定论，写「上了……，量还小」；正文写了原因看不出的，headline 不写因果；不用「被验证」「可行」「靠……起量」这类正文撑不住的词。不重要的就不写，宁少勿多。
差评只是一侧的证据：只凭差评不要给出改付费墙、改定价这类改法（在榜赚钱的 App 也常是先付费），写成「差评集中在……，对收入的影响看不出」，并说出下一步看什么能分清。
不写套话，不写「建议持续关注」「值得关注」。简体中文。只输出 JSON：{"points":[{"headline":"","text":"","app_ids":[123]}]}`;
const TOP_SYSTEM = `你在帮一位做 iOS App 的创业者（一到三人的小团队，正在做 project 里的产品）决定「先看」里的机会要不要动手。
输入是每个机会的卡片（标题、判断、钱、为什么是现在、用户在骂什么、老大、风险）、程序算的依据（reasons）、各国同类数量（markets：近一年新上架、过 100 评分、老牌、前 3 名占比、跑出来的新品）、代表 App 的价格和内购、评论原话。
每个机会写四项，全部只依据输入：
- entry：从哪切进去，1–2 句。具体到一个和价格、付费墙无关的产品差异（新人群、新场景、老大没做的功能），先做哪个国家、定什么价，每一项都点明输入里的证据。付费墙、扣费类差评在订阅 App 里普遍都有，不能单独当切口；输入里找不到别的差异就写「除了付费墙，输入里看不出差异」，不编
- entry_ok：entry 站不站得住，true / false。只有同时满足才是 true：entry 里有一个和价格、付费墙无关的产品差异；这个差异至少有两条独立证据（两个不同用户的评论、或两个 App 都缺这个功能），写出条数；一到三人两周内能做出第一版。只有一条评论、只有付费墙差异、增速原因看不出的，都是 false。program 的收费类差评标了「明显高于同品类」的，付费墙可以算一个差异（写上两个占比）
- why_not：entry_ok 为 false 时，用 20 字以内写卡在哪（例「差异只在付费墙」「只有一条评论撑着」「增速原因看不出」「要专业内容，两周做不出」）；true 时写空字符串
- action：只给输入里 entry_ok 为 true 的第一个机会写（他每周只有 20 分钟），其余写空字符串。10 分钟内能做完、只能他亲手做的一件事，1 句：装哪个 App、走哪段流程、看什么。结果要能推翻 entry，所以要有客观的对照（包装上的营养表、厨房秤、商店页上写的功能、评论条数），不拿他自己的估算当标准。商店搜索、数名次和评分这类输入里已经有的（markets、apps），不要让他再做一遍
- give_up：放弃条件，1 句，用这个工具到复核日会看到、而且到那天确实可能变的市场事实写：某个成员的名次、周新增评分（近一年新上架个数这种 12 个月累计的数几周内不会变，不能用）。复核用卡片 next 里写的同一个 App 和日期（页面上卡片和这里只能有一份复核计划）；next 里没有的，用 reviews_due 里那个 App 自己的日期。国家和 entry 里先做的国家一致。门槛：卡片 next 里写了名次门槛（「还在前 10 吗」）就用同一个；没写的按今天的数取相对值，名次跌到今天的 2 倍以外（今天第 8 就是跌出前 16），今天在前 5 的一律用「跌出前 10」（榜首附近一两名的波动不算），今天在第 50 名以后的不用名次门槛，改成「复核前 7 天里有 4 天以上不在这个榜上」（榜尾一天的波动就能差十几名），或周新增评分少了一半以上（给出今天的数和一半是多少）。写成「X-X 复核时 A 在某国某榜跌出前 N（今天第 M），或周新增评分不到 K（今天 2K），就不做；都没发生就进入下一步验证」。有 action 的那一个，再加半句和 action 结果挂钩的条件（例：「或者你走完 TalkMe 发现免费就能说 5 轮以上，免费层没有差异空间」）。数字只用输入里的。不用竞品修没修 bug、有没有某个功能、差评成不成立当放弃条件
- conflict：只在卡片正文对同一个国家、同一件事下了和程序依据（reasons）相反的结论时写 1 句（例：依据没标某国拥挤，正文却说该国拥挤、挤满；依据说品类小，正文说市场大；同一个名次或评分数两边不一样）。正文讲的是另一个国家、另一批成员（比如付费新品和畅销榜上的成员分开说），或者在依据之外多提了一个风险，都不算对不上。只引用卡片正文和 reasons 里出现过的数字；拿不准就写空字符串
不写「建议」「值得关注」这类套话，不写他已经知道的常识；不出现字段名和英文代号（写「前 3 名占同类评分的 99%」，不写 top3Share）。简体中文。只输出 JSON：{"items":[{"id":1,"entry":"","entry_ok":false,"why_not":"","action":"","give_up":"","conflict":""}]}`;
const TopOut = z.object({
  items: z.array(z.object({ id: z.coerce.number(), entry: z.string().catch(""), entry_ok: z.boolean().catch(false), why_not: z.string().catch(""), action: z.string().catch(""), give_up: z.string().catch(""), conflict: z.string().catch("") })).catch([]),
});

/** 先看的输入：卡片正文、程序依据、各国同类数量、代表 App 的价格和内购、卡片引用的评论 */
async function topInput(ctx: RunCtx, top: { id: number; title: string; reasons: string[] }[]) {
  if (!top.length) return [];
  const ids = `{${top.map((t) => t.id).join(",")}}`;
  const rows = await ctx.db.execute<{ id: number; card: Record<string, unknown>; markets: unknown; apps: unknown; quotes: unknown; reviews_due: unknown[] | null }>(sql`
    select o.id::float8 id, o.card,
      (select jsonb_agg(jsonb_build_object('country', m.country, 'new12m', m.relevance->'new12m', 'new12m100', m.relevance->'new12m100', 'established', m.relevance->'established',
          'top3Share', m.relevance->'top3Share', 'winners', m.relevance->'winners', 'leaders', m.relevance->'leaders'))
         from (select distinct on (country) * from opportunity_markets where opportunity_id = o.id and relevance is not null order by country, checked_on desc) m) markets,
      (select jsonb_agg(jsonb_build_object('name', a.name, 'country', a.country, 'price', a.price, 'currency', a.currency, 'ratings', a.rating_count, 'subtitle', a.subtitle,
          'iap', (select jsonb_agg(i) from (select jsonb_array_elements(a.iap) i limit 8) z)))
         from apps a where (a.app_id, a.country) in (select e.app_id, e.country from opportunity_events e where e.opportunity_id = o.id)) apps,
      (select jsonb_agg(jsonb_build_object('app', a.name, 'stars', r.rating, 'text', left(coalesce(r.content_zh, r.content), 200)))
         from reviews r left join apps a on a.app_id = r.app_id and a.country = r.country
         where r.review_id in (select jsonb_array_elements_text(o.card->'quote_ids'))) quotes,
      (select jsonb_agg(jsonb_build_object('app', a.name, 'country', e.country, 'date', to_char(e.detected_on + 30, 'MM-DD')) order by e.detected_on)
         from opportunity_events e join apps a on a.app_id = e.app_id and a.country = e.country
         where e.opportunity_id = o.id and e.detected_on + 30 >= current_date) reviews_due
    from opportunities o where o.id = any(${ids}::bigint[])`);
  return top.map((t) => {
    const r = rows.find((x) => x.id === t.id);
    const c = r?.card ?? {};
    return { id: t.id, title: t.title, reasons: t.reasons, judgement: c.verdict_reason, money: c.money, why_now: c.why_now, complaints: c.complaints, next: c.next,
      incumbent: c.incumbent_note, risks: c.risks, markets: r?.markets ?? [], apps: r?.apps ?? [], quotes: r?.quotes ?? [], reviews_due: r?.reviews_due ?? [] };
  });
}

const RivalsOut = z.object({
  points: z.array(z.object({ headline: z.string().min(4).optional(), text: z.string().min(8), app_ids: z.array(z.coerce.number()).catch([]) })).min(1),
});

/** 竞品结论的输入：追踪名单里每个 App 各国的量、名次、版本、商店页、差评和同开发者在榜的 App */
export async function rivalsInput(ctx: RunCtx, to: string) {
  const pairs = ctx.cfg.watch.filter((w) => w.rival).flatMap((w) => w.countries.map((c) => `(${w.id},'${c.replace(/[^a-z]/g, "")}')`));
  if (!pairs.length) return [];
  const rows = await ctx.db.execute<Record<string, unknown> & { app_id: number; country: string; developer_id: number | null }>(sql`
    with w(app_id, country) as (values ${sql.raw(pairs.join(","))}),
    pos as (
      select w.app_id, w.country, cs.snapshot_date d, cs.genre_id, cs.chart_type, u.rk::int rk
      from w join chart_snapshots cs on cs.country = w.country and cs.genre_id <> 0
        and cs.snapshot_date in (${to}::date, ${to}::date - 7)
      cross join lateral unnest(cs.app_ids) with ordinality u(app_id, rk) where u.app_id = w.app_id)
    select w.app_id::float8 app_id, w.country, a.name, a.developer, a.developer_id::float8 developer_id, a.price::float8 price, a.currency,
      a.rating_count ratings, a.rating_count - (select x.rating_count from app_rating_daily x where x.app_id = w.app_id and x.country = w.country
        and x.snapshot_date between ${to}::date - 10 and ${to}::date - 7 and x.rating_count is not null order by x.snapshot_date desc limit 1) ratings_7d,
      a.subtitle, left(a.release_notes, 400) latest_notes, (select jsonb_agg(i) from (select jsonb_array_elements(a.iap) i limit 6) z) iap,
      (select (array_agg(rk || ' ' || chart_type order by rk))[1] from pos p where p.app_id = w.app_id and p.country = w.country and p.d = ${to}::date) rank_now,
      (select min(rk) from pos p where p.app_id = w.app_id and p.country = w.country and p.d = ${to}::date and p.chart_type = 'grossing') grossing_now,
      (select (array_agg(rk || ' ' || chart_type order by rk))[1] from pos p where p.app_id = w.app_id and p.country = w.country and p.d = ${to}::date - 7) rank_7d_ago,
      (select jsonb_agg(jsonb_build_object('version', v.version, 'on', coalesce((v.version_date at time zone 'UTC')::date, v.first_seen), 'notes', v.release_notes) order by v.first_seen desc)
         from app_versions v where v.app_id = w.app_id and v.country = w.country and v.first_seen > ${to}::date - 14
           and exists (select 1 from app_versions o where o.app_id = v.app_id and o.country = v.country and o.first_seen < v.first_seen)
           and v.release_notes is distinct from (select o.release_notes from app_versions o where o.app_id = v.app_id and o.country = v.country and o.first_seen < v.first_seen order by o.first_seen desc limit 1)) versions,
      (select jsonb_agg(jsonb_build_object('on', c.seen_on, 'subtitle', c.subtitle, 'subtitle_before', p.subtitle, 'price', c.price, 'price_before', p.price, 'iap', c.iap, 'iap_before', p.iap))
         from app_store_changes c join lateral (select * from app_store_changes x where x.app_id = c.app_id and x.country = c.country and x.seen_on < c.seen_on order by x.seen_on desc limit 1) p on true
         where c.app_id = w.app_id and c.country = w.country and c.seen_on > ${to}::date - 14) store_changes,
      (select jsonb_agg(jsonb_build_object('stars', r.rating, 'on', r.reviewed_at::date, 'text', left(coalesce(r.gist, r.content_zh, r.content), 120)) order by r.reviewed_at desc)
         from (select * from reviews r where r.app_id = w.app_id and r.country = w.country and r.rating <= 3 and r.reviewed_at > ${to}::date - 30
               order by r.reviewed_at desc limit 20) r) complaints,
      (select count(*)::int from reviews r where r.app_id = w.app_id and r.country = w.country and r.rating <= 3 and r.reviewed_at > ${to}::date - 30) complaints_total
    from w join apps a on a.app_id = w.app_id and a.country = w.country`);
  // 同一开发者其他今天在榜的 App（自有流量的线索）
  const devs = [...new Set(rows.map((r) => r.developer_id).filter((x): x is number => x !== null))];
  const sibs = devs.length ? await ctx.db.execute<{ developer_id: number; country: string; name: string; rk: number; chart: string }>(sql`
    select a.developer_id::float8 developer_id, a.country, a.name, (array_agg(u.rk::int order by u.rk))[1] rk, (array_agg(cs.chart_type order by u.rk))[1] chart
    from chart_snapshots cs cross join lateral unnest(cs.app_ids) with ordinality u(app_id, rk)
    join apps a on a.app_id = u.app_id and a.country = cs.country
    where cs.snapshot_date = ${to}::date and cs.genre_id <> 0 and a.developer_id = any(${`{${devs.join(",")}}`}::bigint[])
      and a.app_id <> all(${`{${ctx.cfg.watch.filter((w) => w.rival).map((w) => w.id).join(",")}}`}::bigint[])
    group by 1, 2, 3`) : [];
  // 更新说明：提到收费的截出那一句，涉及构图指导的标出来，其余只留开头 300 字
  for (const r of rows) {
    const vs = (r.versions as { version: string; on: string; notes: string | null }[] | null) ?? [];
    r.versions = vs.map((v) => {
      const kind = notesKind(v.notes);
      return { version: v.version, on: v.on, notes: (v.notes ?? "").slice(0, 300), pricing_change: kind === "model" || undefined,
        pricing_sentence: kind === "model" ? modelSnippet(v.notes, 160) : undefined, core_feature: coreFeature(v.notes) || undefined };
    });
  }
  return rows.map(({ developer_id, ...r }) => ({ ...r, same_developer_on_charts: sibs.filter((x) => x.developer_id === developer_id && x.country === r.country).map(({ developer_id: _, ...x }) => x) }));
}

/** 整条赛道（竞品名单合起来）每个国家的量：程序算，竞品结论第一条照抄 */
function trackOf(rows: Record<string, unknown>[]) {
  const by: Record<string, { 竞品数: number; 近7天新增评分合计: number; 今天在畅销榜的: string[]; 评分最多的: string; 价格: string[] }> = {};
  for (const r of rows) {
    const cc = String(r.country);
    const x = by[cc] ??= { 竞品数: 0, 近7天新增评分合计: 0, 今天在畅销榜的: [], 评分最多的: "", 价格: [] };
    x.竞品数++;
    x.近7天新增评分合计 += Number(r.ratings_7d ?? 0);
    if (r.grossing_now != null) x.今天在畅销榜的.push(`${r.name} #${r.grossing_now}`);
    const best = rows.filter((y) => y.country === cc).sort((a, b) => Number(b.ratings ?? 0) - Number(a.ratings ?? 0))[0];
    x.评分最多的 = best ? `${best.name}（${best.ratings} 个评分）` : "";
    if (Number(r.price ?? 0) > 0) x.价格.push(`${r.name} 买断 ${r.price} ${r.currency ?? ""}`.trim());
  }
  return by;
}

export async function runDigest(ctx: RunCtx, opts: { force?: boolean; siteUrl: string }) {
  const started = new Date();
  const week = opts.force ? (await weekOf(ctx)) : await digestDue(ctx.db);
  if (!week) { log("digest", "这周的摘要已经生成过，或今天的榜单还没采完"); return null; }
  const d = await weekDigest(ctx.db, { days: 7, watch: ctx.cfg.watch.filter((w) => w.rival), genreName: (id) => GENRES[id]?.zh ?? String(id) });
  // 竞品结论先写（本周页和邮件都用），再写导语
  const rivalsIn = await rivalsInput(ctx, d.to);
  const track = trackOf(rivalsIn);
  const curves = await ctx.db.execute<{ country: string; curve: (number | null)[] | null }>(sql`select country, grossing_curve curve from category_scale where genre_id = 6008`);
  for (const [cc, x] of Object.entries(track)) {
    const raw = curves.find((c) => c.country === cc)?.curve;
    const curve = raw ? smoothCurve(raw) : null;
    const filterLike = (rivalsIn as Record<string, unknown>[]).filter((r) => r.country === cc && /filter|滤镜|修图|editor|フィルター|加工/i.test(String(r.subtitle ?? ""))).reduce((a, r) => a + Number(r.ratings_7d ?? 0), 0);
    const comp = x.近7天新增评分合计 - filterLike;
    (x as Record<string, unknown>).其中副标题是滤镜修图的 = filterLike;
    (x as Record<string, unknown>).构图类合计约等于 = !curve ? "这个国家摄影品类评分太少，换算不了" : (() => { const r = equivRankOf(curve, comp); return r === null ? `不到摄影畅销榜第 100 名一个 App 的量（构图类合计每周 +${comp}，第 100 名约 +${curve[99]}）` : `摄影畅销榜第 ${r} 名一个 App 的量（构图类合计每周 +${comp}）`; })();
  }
  const rv = rivalsIn.length ? await ask(ctx, RivalsOut, RIVALS_SYSTEM, JSON.stringify({ project: ctx.cfg.insights.owner.project, track, rivals: rivalsIn }), 10 * 60_000) : null;
  const rivals = rv ? rv.points.map((p) => ({ headline: p.headline, text: p.text, appIds: p.app_ids })) : null;
  if (rivals) d.rivals = { week, points: rivals };
  // 先看的候选每一个怎么下手、切口站不站得住；站得住的前 3 个才进先看（卡片的「接下来看」是复核日程，这里写这周能做的一件事和放弃条件）
  const tp = d.pool.length ? await ask(ctx, TopOut, TOP_SYSTEM, JSON.stringify({ project: ctx.cfg.insights.owner.project, items: await topInput(ctx, d.pool) }), 10 * 60_000) : null;
  const topNotes = tp ? Object.fromEntries(tp.items.filter((x) => d.pool.some((t) => t.id === x.id) && (x.give_up || x.entry)).map(({ id, ...x }) => [String(id), x])) : null;
  for (const t of d.pool) t.plan = (topNotes?.[String(t.id)] as typeof t.plan) ?? null;
  d.top = d.pool.filter((t) => !weakPlan(t.plan)).slice(0, 3);
  d.weak = d.pool.filter((t) => weakPlan(t.plan));
  log("digest", `先看候选 ${d.pool.length} 个，切口站得住 ${d.top.length} 个`);
  const out = await ask(ctx, LeadOut, LEAD_SYSTEM, JSON.stringify({
    先看: await Promise.all(d.top.map(async (t) => `${t.title}｜${t.reasons.join("；")}｜从哪切：${t.plan?.entry ?? ""}｜卡片结论：${(await ctx.db.execute<{ r: string | null }>(sql`select card->>'verdict_reason' r from opportunities where id = ${t.id}`))[0]?.r ?? ""}`)),
    竞品结论: rivals?.map((p) => p.text) ?? [],
  }));
  const lead = out?.lead ?? fallbackLead(d);
  const stats = {
    from: d.from, to: d.to, new_follow: d.newOpps.filter((o) => o.verdict === "follow").length, new_watch: d.newOpps.filter((o) => o.verdict === "watch").length,
    joined: d.joined.length, moves: d.moves.length, checks: d.checks.length, watch: d.watch.length, pricing: d.pricing.length,
  };
  await ctx.db.insert(digests).values({ weekStart: week, lead, stats, rivals, topNotes, provider: ctx.provider, model: ctx.model ?? "(默认)", createdAt: new Date() })
    .onConflictDoUpdate({ target: digests.weekStart, set: { lead, stats, rivals, topNotes, createdAt: new Date() } });
  for (const p of rivals ?? []) log("digest", `竞品：${p.text}`);
  log("digest", `${week}：${lead}`);

  // 通知只放导语（已经包含先看第一名和要拿主意的事），不再拼截断的标题
  notify(`本周：${lead}`);
  await ctx.db.execute(sql`update digests set notified_at = now() where week_start = ${week}::date`);
  const to = process.env.DIGEST_EMAIL?.trim();
  let emailed = false;
  if (to) {
    try {
      await sendMailViaClaude(to, `App Radar 本周（${d.from.slice(5)}–${d.to.slice(5)}）：${lead}`.slice(0, 140), mailBody(d, lead, opts.siteUrl));
      await ctx.db.execute(sql`update digests set emailed_at = now() where week_start = ${week}::date`);
      emailed = true;
      log("digest", "邮件已发出");
    } catch (e) {
      log("digest", `邮件没发出去：${String(e).slice(0, 200)}`);
    }
  }
  await recordStep(ctx, "digest", started, { week, ...stats, emailed }, "ok");
  return lead;
}

async function weekOf(ctx: RunCtx) {
  const [x] = await ctx.db.execute<{ week: string }>(sql`
    with t as (select (now() at time zone 'Asia/Shanghai')::date d) select (t.d - ((extract(isodow from t.d)::int + 6) % 7))::text week from t`);
  return x!.week;
}

/** 给模型看的：去掉图标和 id，只留文字 */
function fallbackLead(d: WeekDigest) {
  return d.top[0] ? `先看：${d.top[0].title.slice(0, 60)}` : `${d.newOpps.length} 个新机会，${d.moves.length} 个机会有明显走势`;
}


/** 邮件正文：纯文字，每节只列最重要的几条，全文在网页上 */
export function mailBody(d: WeekDigest, lead: string, site: string): string {
  const L: string[] = [lead, "", `${d.from} 到 ${d.to}。完整内容：${site}/`, ""];
  if (!d.top.length && d.weak.length) L.push("先看：这周没有切口站得住的新方向，20 分钟留给 x-camera。", ...d.weak.map((t) => `- ${t.title.slice(0, 40)}：${t.plan?.conflict ? "卡片和依据对不上" : t.plan?.why_not || "切口证据不够"}`), "");
  if (d.top.length) {
    L.push("先看这几个");
    for (const t of d.top) L.push(`- ${t.miss ? `（补位，差一条：${t.miss}）` : ""}${t.title}`, `  ${t.reasons.join("；")}`,
      ...(t.plan ? [`  从哪切：${t.plan.entry}`, ...(t.plan.action ? [`  这周做：${t.plan.action}`] : []), `  放弃条件：${t.plan.give_up}`, ...(t.plan.conflict ? [`  对不上：${t.plan.conflict}`] : [])]
        : t.next ? [`  下一步：${t.next}`] : []), `  ${site}/opps?ids=${t.id}`);
    L.push("");
  }
  if (d.rivals?.points.length) {
    L.push("竞品");
    // 邮件只放标题，依据在网页上（同一段原文不在三处重复）
    for (const p of d.rivals.points) {
      L.push(`- ${p.headline ?? p.text}`);
      const act = /这周可以[：:]\s*([^\n]+?)(?:$|\n)/.exec(p.text)?.[1]?.trim();
      if (act) L.push(`  这周可以：${act}`);
    }
    L.push(`  依据：${site}/watch`);
    L.push("");
  }
  // 没过「先看」门槛的不进邮件，只给个数和入口
  const others = d.newOpps.filter((o) => !d.top.some((t) => t.id === o.id));
  if (others.length) L.push(`另有 ${others.length} 个新机会没过「先看」的门槛（个例、量小、拥挤或小团队难做）：${site}/opps`, "");
  const f = d.scorecard.find((x) => x.verdict === "follow");
  if (f && f.baseHeld !== null) {
    L.push(`卡片判得准不准：值得看的 ${f.events} 个事件，今天还在榜 ${f.held} 个（同期对照组折算 ${f.baseHeld}），畅销榜更靠前 ${f.better} 个（对照 ${f.baseBetter}）`);
  }
  return L.join("\n").trim();
}
