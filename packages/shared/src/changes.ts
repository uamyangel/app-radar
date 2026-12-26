/** 竞品的动作：两次商店页之间价格变了什么，更新说明里有没有改收费、改核心功能 */
type Iap = { name: string; price: number; priceText: string };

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
