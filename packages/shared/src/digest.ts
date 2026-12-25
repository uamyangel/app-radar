/** 从卡片、版本说明和商店页变化里取事实的小函数，以及机会事件的复核成绩 */
import { sql } from "drizzle-orm";
import type { Db } from "./db.ts";

type Iap = { name: string; price: number; priceText: string };
export type ScoreRow = { verdict: string; events: number; held: number; better: number; baseHeld: number | null; baseBetter: number | null; formal: number; formalHeld: number };
/** 对照组：触发那天同一国家、同一名次段、同样上架时长，但没触发事件的 App */
export type ControlRow = { kind: string; n: number; held: number; better: number };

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

/** 苹果的商店页最多列 10 个内购，按热门程度排。列满了就不知道还有没有别的；没列满才是全部 */
const IAP_LISTED = 10;
/** 各国价格按汇率微调的，不算改价 */
const SAME_PRICE = 0.03;
/**
 * 两次商店页之间，钱的部分变了什么。一档价格由名字和价格两样确定：同一个名字常有好几档（实测追踪的竞品里一半以上是这样），
 * 名单又按热门程度换顺序，所以不能按名字一对一比，也不能只跟上一次比。known 是以前见过的全部内购，见过的价位回来了不算新的。
 * 只报看得准的：下载价变了；改价（一档没了、同名的来了一档新价）；多了一档。名单列满时来了没见过的，可能早就有、只是没排进前 10：
 * 盯了 WATCHED 天以上的才说，并写明这一点。只是不见了的不报，多半是名单换了顺序。
 */
const WATCHED = 7;
export function priceMoves(c: { iap: Iap[] | null; iap0: Iap[] | null; known?: Iap[] | null; /** 从第一次记下它的名单到这次，隔了几天 */ watched?: number; price: number | null; price0: number | null; currency: string | null }): string[] {
  const out: string[] = [], money = (x: number) => (x ? `${x}${c.currency ? ` ${c.currency}` : ""}` : "免费");
  if (c.price !== null && c.price0 !== null && c.price !== c.price0) out.push(`下载价${money(c.price0)} → ${money(c.price)}`);
  // 有一次没查到内购，就没有可比的
  if (!c.iap || !c.iap0) return out;
  const key = (x: Iap) => x.name.trim().toLowerCase(), near = (a: Iap, b: Iap) => key(a) === key(b) && Math.abs(a.price - b.price) <= SAME_PRICE * Math.max(a.price, b.price);
  const uniq = (xs: Iap[]) => xs.filter((x, i) => xs.findIndex((y) => near(x, y)) === i);
  const now = uniq(c.iap), before = uniq(c.iap0), ever = [...before, ...(c.known ?? [])];
  const fresh = now.filter((x) => !ever.some((y) => near(x, y))), gone = before.filter((x) => !now.some((y) => near(x, y)));
  for (const same of Map.groupBy(fresh, key).values()) {
    const x = same[0]!, was = before.filter((y) => key(y) === key(x)), lost = gone.filter((y) => key(y) === key(x)), nows = now.filter((y) => key(y) === key(x));
    // 前后都只有一档，或者两次都没列满、正好少一档多一档，才说得准是同一档改了价
    if (same.length === 1 && lost.length === 1 && ((was.length === 1 && nows.length === 1) || c.iap.length < IAP_LISTED)) out.push(`${x.name} ${lost[0]!.priceText} → ${x.priceText}`);
    else if (c.iap0.length < IAP_LISTED) out.push(`${was.length ? `${x.name}多了一档` : `新内购${x.name} `}${same.map((y) => y.priceText).join("、")}`);
    else if ((c.watched ?? 0) >= WATCHED) out.push(`内购名单里新露面${x.name} ${same.map((y) => y.priceText).join("、")}（名单只列${IAP_LISTED}个，可能早就有）`);
  }
  return out;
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
