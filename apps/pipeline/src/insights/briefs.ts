/**
 * 赛道简报（docs/market-method.md 第 6 节）：给排在前面的赛道写判断材料。数字页面上每天更新，简报只写数字背后的原因。
 * 写法沿用 2026-12-06 定稿的机会卡片：结论先行、每句有信息量、引评论原话、不替老板想做什么。
 * 写哪些：排在前面的 N 个，加上已经写过的（掉出前 N 也要跟着数据更新）。
 * 重写条件：写法版本变了；掉榜的新人里有刚查到下架的；赚得最多的 5 个新人换了 2 个以上；话里说的「收入最高的 N 个」换了人；新人占几成的说法变了；写了超过 45 天。
 */
import { marketBriefs } from "@app-radar/shared";
import { baits, EARN, steady, THIN_DAYS, type Brief, type Cc, type MarketApp, type MarketData } from "@app-radar/shared/markets";
import { priceLine, type IapItem } from "@app-radar/shared/price";
import { sql } from "@app-radar/shared/orm";
import { z } from "zod";
import { unknownNumbers } from "./opps.ts";
import { ask, log, recordStep, type RunCtx } from "./runner.ts";

export const BRIEF_VERSION = "market-brief-v7";
const OLD = 7, NEW = 10, BAIT = 3, MAX_AGE_DAYS = 45;

const Quotes = z.array(z.object({ id: z.coerce.string(), zh: z.string().nullish() })).catch([]);
const Out = z.object({
  headline: z.string().min(8), by: z.object({ us: z.string().nullish(), jp: z.string().nullish(), cn: z.string().nullish() }).catch({}), payer: z.string().min(4),
  payer_by: z.object({ us: z.string().nullish(), jp: z.string().nullish(), cn: z.string().nullish() }).nullish().catch(null),
  caution: z.object({ cc: z.array(z.enum(["us", "jp", "cn"])).min(1), text: z.string().min(6) }).nullish().catch(null), outside: z.object({ cc: z.array(z.enum(["us", "jp", "cn"])).min(1), text: z.string().min(6), most: z.boolean().catch(false) }).nullish().catch(null), search_off: z.array(z.enum(["us", "jp", "cn"])).nullish().catch(null),
  newcomers: z.array(z.object({ id: z.coerce.number(), angle: z.string().min(4) })),
  source: z.object({ text: z.string().min(4), quotes: Quotes }).nullish().catch(null),
  gap: z.array(z.object({ text: z.string().min(4), quotes: Quotes })).transform((x) => x.slice(0, 4)),
  pricing: z.string().catch(""), risks: z.array(z.string()).transform((x) => x.slice(0, 4)), check: z.string(),
});

const SYSTEM = `你是老板的幕僚。老板连续做过几家公司，现在自己做 App，在找下一个能做的赛道。他打开这个赛道的页面，先看你写的一句话，再决定要不要往下看。页面上已经有每个国家的收入、每个 App 的收入和名次、价格图、截图，你不用复述；你要写的是数字背后的原因：钱为什么在这些人手里，新人为什么进得来。

输入：赛道（market）、老产品（old：赚得最多的）、新人（new：一年内上架、已经在赚钱的小团队 App，只列收入最高的几个；new_total 是一共有多少个）、扣费投诉集中的新 App（bait：近 4 个月两成以上评论在骂扣费、骗人，页面上单独列，不算进新人）、最近掉出榜的新人（gone：在哪国、30 天里上榜几天、最后一次在榜的日子、最高时的收入量级）、在下载榜上但看不到收入的新人（trying：哪国、免费榜还是付费榜、最好第几名）。new_facts 是算好的事实：新人占这个赛道的收入几成、收入最高的几个新人各是什么时候上架的，每个国家里收入最高的新人依次是谁。floor 是每个国家看得见的最低月收入：赚得比它少的 App 不会出现在畅销榜前 100 名里，这份输入里就没有它的收入。每个 App 有简介、价格、各国月收入的量级；days_on_chart_in_30 只有不到 ${THIN_DAYS} 天的才写，它们还没站稳；评论（reviews，注明 App、国家、星级）。

只输出 JSON（简体中文）：
{
  "headline": "一句话，40 字以内。老板读完要知道：新人现在进不进得来，凭什么。写一件具体的事实，说的是收入最高的那几个新人共同做对的事，或者他们都卡在哪；一个排名靠后的 App 的轶事、一句用户的牢骚，都答不了这个问题。可以用 new_facts 里的几成、几个、上架多久。新人靠作者自带的粉丝、名气、公司背景或者老用户进来的，写明这一点，不能写成「进得来」：没有这个底子的人照做不了。例：「老相机卖滤镜数量，新人每个只卖一种胶片味道，照样有人买断」「搜家人定位的人都很急，新 App 靠这份急收周费」「收入前四的新人做的是同一件事：把菜谱视频变成购物清单」「新人拿走六成，都是半年内上架的，靠的是比老产品多认得一种卡」。几十个赛道的这句话会排成一列，不要写成「大头在某某手里，新人靠某某挤进来」这种谁都能套的句式。说用户怎么想、从哪来，必须有评论这么说过",
  "by": {"us": "只看美国时的那一句，30 字以内，只说在美国有收入的 App；new 里没有在美国有收入的就给 null", "jp": "同上，日本", "cn": "同上，中国"},
  "caution": 收入最高的一两个新人，钱靠的是很可能被苹果下架、或者不能当成正常需求的东西（做假凭证、违规内容、仿冒或蹭大牌名字、名不副实骗下载）时才写：{"cc": ["cn"], "text": "30 字以内，写出是谁、怎么回事、会有什么后果，一句通顺的话，例：收入第一的副标题写着微信零钱生成器，可能被下架"}。cc 只写既在那里赚钱、依据也成立的国家：依据是日本用户的评论，就只写日本。拿不准会不会被下架的写进 risks，这里给 null。会放在首页，只写最要紧的一件；骂扣费的、成本高、竞争多都写在 risks 里，这里给 null,
  "payer": "谁在付钱、在什么时刻付、付了换来什么。1–2 句，写具体的人和场景，不写「有需求的用户」。写几国共通的，不用「在中国，……」开头",
  "payer_by": 某一国付钱的人或原因明显不同才写：{"us": "只说美国的 1–2 句", "jp": null, "cn": "……"}；都一样就给 null,
  "outside": 做同一件事的大产品，钱主要不从苹果内购走（佣金、广告、网页上付、线下）：看 search 里评分很多、却不在 old 和 new 里的那些，只写你确知怎么赚钱的。{"cc": ["us"], "text": "一句话写清是哪几个、钱从哪来，例：Fetch、Ibotta和Rakuten靠商家佣金，不走苹果内购", "most": true}。most 只在这件事的大部分钱都不走苹果时写 true（返利、订餐抽成、网购佣金），这时页面不再说新人拿走几成；只是个别产品另有收入的写 false。母公司养着的免费工具（iMovie、Google翻译、系统自带的）、把软件卖给企业的、search 里只是沾边的，都不写；没有就给 null,
  "search_off": search 里前 10 名大多不是这类产品的国家，例 ["jp"]；都对得上就给 []，
  "newcomers": [{"id": 新人的 id, "angle": "它和老产品不一样的那一点，30 字左右：做窄了什么、换了什么人群、省了哪一步、怎么收钱。看不出不一样，就直说「和老产品没有明显差别」"}],
  "source": 新人的用户从哪来，1–2 句，点名是哪几个 App、哪个渠道（TikTok 广告、小红书博主、商店搜索……），只写评论里有人说过的，并附评论：{"text": "……", "quotes": [1–2 条，格式同下]}；没有一条评论说过就给 null,
  "gap": [1–4 条，{"text": "老产品或新人的用户反复抱怨的一件事，写清是哪几个 App。只写做得不好、缺了什么，收费抱怨只有特别集中时才写", "quotes": [2–3 条最能说明这件事的评论；只找得到一条的，text 里写明「有一位用户说」，并排在后面。同一条评论全篇只能引一次。{"id": "评论 id", "zh": "原文不是中文时，译成通顺的中文，不增不减；原文是中文就给 null"}]}],
  "pricing": "收费方式里值得注意的差别：谁敢收贵的、新人比老产品便宜还是贵、按周收还是买断。1–2 句",
  "risks": ["1–4 条这个赛道特有的风险：门槛在哪、苹果或大模型自带了、节日性、要什么小团队没有的资源。写依据"],
  "check": "动手前最该弄清的一件事，以及怎么弄清。直接写那件事，例：「拉来一个付费用户要花多少钱：用只带扫描的简版在日本投一小笔」。不以「先弄清」「最该先」开头"
}

写法要求：
- 每句都要有信息量。换一个赛道也成立的话一律删掉（「竞争激烈」「需求真实」「体验很重要」）。
- 用完整、通顺的句子，像当面讲给人听；不要电报体，不要堆名词，不要用「不是……而是……」。主语要对：是人收藏了店，不是店收藏完。
- 提到 App 一律用输入里的 name，一个字都不改；页面上的列表用的就是这个名字，写错了对不上。
- 不写收入金额、名次、评分数、涨跌：页面上每天更新，写进来第二天就对不上。可以写价格和上架多久，价格照抄输入里的写法。
- new 里的每个 App 都要写 angle（bait 里的不写），从简介和评论里看它具体做了什么，不照抄它的宣传语。
- bait 不为空，在 risks 里写清是哪几个、近 4 个月多少条评论里有多少条在骂扣费；几个新人名字、描述几乎一样的，直说是哪几个长得一样。它们占大头时写进 headline。
- 「投放」「买量」「靠广告」只有评论里有人说在广告里看到它才能写，并写明是谁说的；「诱导」只能用来说 bait 里的。榜单看不出钱是怎么来的，没有依据就不猜。「评论集中骂扣费」只能用来说 bait 里的；别的 App 有人抱怨扣费，写「有人说」。
- 有的 AI App 被夸「没限制」「什么都不拒绝」：这是放松了内容管控，不是可以照着做的卖点。不写进 headline、by、angle；在 risks 里点名写清，说明苹果可能因此下架它、收入不能当成正常需求。评论里提到它能改真人照片的衣服、或者绕过未成年人限制的，直接写出来，但不引用那条评论。
- 看不到收入不等于没赚到钱。floor 是万美元级以上的国家，低于它的 App 赚多少谁也不知道：不能写「没人赚到钱」「新人进不来」「没有人付费」，只能写「没有新人进过畅销榜前 100 名」「还没有新人站上去」。trying 里的 App 正在有人下载，要当成在场的人来写。
- 「站稳」在页面上有固定的意思：近 30 天上榜满 ${THIN_DAYS} 天、最近 3 天还上过榜。gone 里 days_on_chart_in_30 不到 ${THIN_DAYS} 的，写「只上榜几天，没站稳过」；满 ${THIN_DAYS} 天的站稳过，写「站稳过，又掉了出去」，不能写没站稳。都不写「掉队」「站不住」「流失」。写到它们时带上国家和最高时的量级之外的事实（哪国、几天、哪天掉的）。有好几个差不多同一天掉出去，或者掉的比留下的还多，写进 risks。removed_from_store 是 true 的，已经从商店下架，直接写「已经从商店下架」，它在榜时的收入不能当成站得住的例子；是 false 的还在架，掉榜的原因不知道就说不知道；简介里写着能解释它为什么起来的事（作者自己有几十万粉丝、是某个网红做的），一定写出来。
- new 为空时，newcomers 给空数组，headline 写 gone 和 trying 里的人做到了哪一步。
- 价格里写了几档的，买断价只认 price 里标「买断」的那个。同一周期写成区间（年$19.99–99.99）的是好几档，拿来比较时写整个区间，不能只拿其中一档说它便宜或者贵。只写了「内购$2.99–449.99」的，是认不出周期的几档，评论里有人说每周、每月付多少的，写出来。
- developer 相同的几个 App 是同一家做的：不能当成几家各自做成，也不能拿它们长得像来说明「别人能照搬」。person 是 true 的是个人开发者。
- 写「收入最高的几个」「前几个」时，先对照 new_facts 里的顺序：点了名的必须真的排在那几个里，说「都」的必须那几个每一个都成立。by 里的那句对照自己国家的顺序。不写「刚上榜」「才上榜几天」「收入还不稳」：过几天就不对了，页面会自己标天数。带 days_on_chart_in_30 的新人还没站稳，别拿它们说明这条路走得通；一个站稳的都没有时，headline 直接写他们在卖什么，不写「站上来了」「进得来」。
- new_total 比 new 里的多时，不能写成「新人都……」「五个新人都……」，要写明说的是收入最高的几个。
- gap 和 source 里点名的每个 App，都要有它自己的一条评论撑着；引的评论必须真的在说这件事，说的是别的就换一条，找不到就不点它的名。
- 读者看不到这份输入，正文里不提「输入里」「资料里」「没有数据」。查不到的事就不写；真要紧的，写成事实（「商店页没标价」「评论里没人提到收费」）。
- 不替老板出主意：不写「可以做」「建议」「机会在于」「切入点」。
- 只依据输入；你确知的平台背景只能写在 risks 里，单独成一条，以「背景：」开头（页面会把它们和有依据的分开放）。引用的数字必须是输入里的原数。id 只能用输入里出现过的，正文里不出现 id。
- 汉字和数字、字母之间不加空格；英文产品名内部的空格保留（Camera Coach、Pixel 10）。`;

type Gap = { text: string; quotes: { id: string; zh?: string | null }[] };
/** 同一条评论只留第一处；一条都不剩的抱怨去掉；只有一个人说的排在后面 */
export function gaps(xs: Gap[], known: (q: Gap["quotes"]) => Gap["quotes"]): Gap[] {
  const used = new Set<string>();
  return xs.map((g) => ({ ...g, quotes: known(g.quotes).filter((q) => !used.has(q.id) && used.add(q.id)) })).filter((g) => g.quotes.length).sort((a, b) => Number(b.quotes.length > 1) - Number(a.quotes.length > 1));
}

/** 原文不是中文：有假名，或者汉字不到两成 */
export const foreign = (s: string) => { const t = s.replace(/[\s\p{P}\p{S}\d]/gu, ""); return t.length > 0 && (/[\u3040-\u30ff]/.test(t) || (t.match(/[\u4e00-\u9fff]/g)?.length ?? 0) < t.length * 0.2); };
/** 弯引号换成直角引号，和页面上别处一致 */
export const hooks = <T,>(x: T): T => JSON.parse(JSON.stringify(x).replace(/“/g, "「").replace(/”/g, "」")) as T;

/** 把放松内容管控说成优点的写法 */
const LAX = /(?:没|无|少|不)[^，。、；]{0,4}(?:限制|审查|拒绝)|尺度大/;
/** 在说从哪看到这个 App 的评论：买量还是自然来的，只有评论里看得出一点 */
const FOUND = "(saw|seen|see) (an? |the |this |your |their )?(ads?|advert|commercial)|(from|on) (an? )?(ad|advertisement|tiktok|instagram|reddit|youtube)( |[.]|,|$)|刷到|广告里|看.{0,4}广告.{0,6}(下载|来的|装)|(抖音|小红书|微博|b站).{0,8}(看到|推荐|来的)|広告(で|を)見|広告から|(TikTok|インスタ|Twitter).{0,6}(見|知)";

/** 每月不到这个数的不当成在赚钱的新人写：付费榜尾巴上偶尔露一下 */
const SOME = 500;
const freshOf = (d: MarketData): MarketApp[] => d.apps.filter((a) => a.indie && a.usdSum >= SOME && !baits(a.reviews));
/** 最近掉出榜的新人，按最高时赚多少排 */
const goneOf = (d: MarketData) => d.apps.filter((a) => a.indie && !a.usdSum && Object.values(a.by).some((x) => (x.peak ?? 0) >= EARN))
  .map((a) => ({ a, by: Object.entries(a.by).filter(([, x]) => (x.peak ?? 0) >= EARN) })).sort((x, y) => Math.max(...y.by.map(([, v]) => v.peak!)) - Math.max(...x.by.map(([, v]) => v.peak!))).slice(0, 5)
  .map(({ a, by }) => ({ id: a.id, name: a.name, released: a.released, about: a.about, charts: by.map(([cc, x]) => ({ country: cc, days_on_chart_in_30: x.days, last_on_chart: x.last, peak: lv(x.peak!), ...(x.gone !== undefined ? { removed_from_store: x.gone } : {}) })) }));
/** 站稳的新人：哪一国站稳都算 */
const steadyOf = (d: MarketData, asOf = lastDay(d)) => freshOf(d).filter((a) => Object.values(a.by).some((s) => steady(s, asOf))).map((a) => a.id).sort((a, b) => a - b);
const lastDay = (d: MarketData) => d.apps.flatMap((a) => Object.values(a.by).map((s) => s.last)).sort().at(-1) ?? "";
const removedOf = (d: MarketData) => goneOf(d).filter((g) => g.charts.some((c) => c.removed_from_store)).map((g) => g.id);
/** 在下载榜上、看不到收入的新人，一个 App 一条 */
const tryingOf = (d: MarketData) => [...Map.groupBy(d.trying, (t) => t.id).values()].sort((x, y) => Math.min(...x.map((t) => t.best)) - Math.min(...y.map((t) => t.best))).slice(0, 8)
  .map((xs) => ({ id: xs[0]!.id, name: xs[0]!.name, released: xs[0]!.released, about: xs[0]!.about, ratings: xs[0]!.ratings, charts: xs.map((t) => `${t.cc} ${t.chart === "free" ? "免费榜" : "付费榜"}最好第 ${t.best} 名`) }));
/** 几成：四舍五入到半成 */
export function tenths(x: number): string {
  if (x < 0.05) return "不到半成";
  if (x < 0.095) return "不到一成";
  if (x >= 0.95) return "几乎全部";
  const h = Math.min(19, Math.max(2, Math.round(x * 20)));
  return `约${"一二三四五六七八九"[Math.floor(h / 2) - 1]}成${h % 2 ? "半" : ""}`;
}
const NUM: Record<string, number> = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5 };
/** 这句话说的是收入最高的几个：「收入前三的新人」「收入最高的两个」「收入最高的新人」；没这么说是 0 */
export function topClaim(text: string | null | undefined): number {
  const m = text?.match(/(?:收入|赚得|赚钱)?(?:最高|最多)的([一二两三四五1-5])[个家款]|(?:收入|赚得|赚钱)?(?:最高|最多)的(?:那?一?个)?(新人|新App)|前([二两三四五2-5])(?!个?月|周|天|年|十|百|千|\d|步)/);
  return m ? (m[2] ? 1 : NUM[m[1] ?? m[3]!] ?? 0) : 0;
}
/** 一国或三国合计里，收入最高的几个新人 */
const topIn = (d: MarketData, cc: Cc | "all", n = 5) => freshOf(d).map((a) => ({ a, usd: cc === "all" ? a.usdSum : a.usd[cc] ?? 0 })).filter((x) => x.usd > 0).sort((x, y) => y.usd - x.usd).slice(0, n);
/** 写的时候的前 N 个，现在还是不是前 N 个；差不到两成的互换位置不算 */
function moved(d: MarketData, cc: Cc | "all", n: number, was: number[]): boolean {
  if (!n) return false;
  const now = topIn(d, cc, 50), last = now[Math.min(n, now.length) - 1]?.usd ?? 0;
  return was.slice(0, n).some((id) => (now.find((x) => x.a.id === id)?.usd ?? 0) < last * 0.8);
}
const shareOf = (d: MarketData) => (d.total.usd ? d.total.newUsd / d.total.usd : 0);
const monthsAgo = (d: string) => Math.max(0, Math.round((Date.now() - Date.parse(d)) / 86_400_000 / 30.4));
function factsOf(d: MarketData) {
  const top = freshOf(d).slice(0, 5), t = d.total;
  return { share: t.usd ? (t.newUsd / t.usd >= 0.95 ? "看得见的钱几乎都在新人手里" : `新人的收入占整个赛道${tenths(t.newUsd / t.usd)}`) : null, top: top.map((a) => `${a.name}：${monthsAgo(a.released!) ? `上架 ${monthsAgo(a.released!)} 个月` : "上架不到一个月"}`),
    top_by_country: Object.fromEntries((["us", "jp", "cn"] as Cc[]).flatMap((cc) => { const xs = topIn(d, cc).map((x) => x.a.name); return xs.length ? [[cc, xs]] : []; })) };
}
const lv = (n: number) => (n >= 1e6 ? "百万美元级" : n >= 1e5 ? "十万美元级" : n >= 1e4 ? "万美元级" : "千美元级");

/** 要写的赛道：竞品所在的、关注的一定写，其余按首页的顺序（站稳了几个新人，再比第二名），不做的不写 */
export const briefTargets = (limit: number, rivals: number[] = []) => sql`
  with r as (
    select s.market_id::float8 id, m.name, m.description, s.data, k.mark, b.version, b.basis, b.brief, b.created_at,
           (mine or coalesce(k.mark, '') = 'follow' or coalesce((s.data->'total'->>'newEarn')::int, 0) >= 1) live,
           row_number() over (order by (mine or coalesce(k.mark, '') = 'follow') desc, coalesce((s.data->'total'->>'steady')::int, 0) desc, coalesce((s.data->'total'->'second'->>'usd')::float8, 0) desc, (s.data->'total'->>'newUsd')::float8 desc) rn
    from market_stats s join markets m on m.id = s.market_id left join market_marks k on k.market_id = m.id left join market_briefs b on b.market_id = m.id
    cross join lateral (select count(*) >= 3 mine from app_markets x where x.market_id = m.id and x.app_id = any(${`{${rivals.join(",")}}`}::bigint[])) q
    where m.kind = 'consumer' and m.merged_into is null and coalesce(k.mark, '') <> 'drop' and (mine or coalesce(k.mark, '') = 'follow' or coalesce((s.data->'total'->>'newEarn')::int, 0) >= 1 or b.market_id is not null))
  select * from r where rn <= ${limit} or version is not null order by rn`;

type Target = { live: boolean; id: number; name: string; description: string | null; data: MarketData; version: string | null; brief?: Brief | null; basis: { fresh: number[]; /** 写的时候新人占几成 */ share?: number; /** 写的时候各国收入最高的几个新人 */ by?: Partial<Record<Cc, number[]>>; /** 写的时候已经下架的 */ removed?: number[]; /** 写的时候站稳的 */ steady?: number[] } | null; created_at: string | Date | null };
export function needsBrief(t: Pick<Target, "data" | "version" | "basis" | "created_at" | "brief">): boolean {
  if (t.version !== BRIEF_VERSION || !t.basis) return true;
  const top = freshOf(t.data).slice(0, 5).map((a) => a.id), was = t.basis.share, now = shareOf(t.data);
  // 结论里常写「新人合计不到半成」：份额变了、说法也跟着变了，旧话就和旁边的数字对不上
  if (was !== undefined && tenths(was) !== tenths(now) && Math.abs(was - now) >= (Math.min(was, now) < 0.1 ? 0.03 : 0.06)) return true;
  // 「收入最高的两个都……」：那两个换了人，这句话就不成立了
  if (moved(t.data, "all", topClaim(t.brief?.headline), t.basis.fresh)) return true;
  for (const cc of ["us", "jp", "cn"] as Cc[]) if (moved(t.data, cc, topClaim(t.brief?.by?.[cc]), t.basis.by?.[cc] ?? [])) return true;
  // 话里说到谁站稳，站稳的换了就重写
  if (JSON.stringify(t.brief ?? {}).includes("站稳") && t.basis.steady && steadyOf(t.data).join() !== t.basis.steady.join()) return true;
  if (removedOf(t.data).some((id) => !(t.basis!.removed ?? []).includes(id))) return true;
  return top.filter((id) => !t.basis!.fresh.includes(id)).length >= 2 || Date.now() - new Date(t.created_at!).getTime() > MAX_AGE_DAYS * 86_400_000;
}

export async function runBriefs(ctx: RunCtx, opts: { markets: number; only?: number[] }) {
  const started = new Date();
  const all = await ctx.db.execute<Target>(briefTargets(opts.only ? 100_000 : opts.markets, ctx.cfg.watch.filter((w) => w.rival).map((w) => w.id)));
  const todo = all.filter((t) => t.live && (opts.only ? opts.only.includes(t.id) : needsBrief(t)));
  // 已经没有新人在赚钱的赛道，过时的简报删掉，页面退回到赛道界定和数字：旧话不如没有
  const gone = opts.only ? [] : all.filter((t) => !t.live && needsBrief(t));
  if (gone.length) await ctx.db.execute(sql`delete from market_briefs where market_id = any(${`{${gone.map((t) => t.id).join(",")}}`}::bigint[])`);
  const s = { targets: all.length, todo: todo.length, written: 0, failed: 0, removed: gone.length };
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(ctx.concurrency, Math.max(1, todo.length)) }, async () => {
    while (!ctx.stopped && next < todo.length) {
      const t = todo[next++]!;
      const b = await write(ctx, t);
      if (b) s.written++; else if (!ctx.stopped) s.failed++;
      if (b) log("briefs", `${s.written}/${todo.length} ${t.name}：${b.headline}`);
    }
  }));
  await recordStep(ctx, "briefs", started, s, ctx.stopped ? "partial" : "ok");
  return s;
}

async function write(ctx: RunCtx, t: Target): Promise<Brief | null> {
  const old = t.data.apps.filter((a) => !a.indie).slice(0, OLD), fresh = freshOf(t.data).slice(0, NEW), bait = t.data.apps.filter((a) => a.indie && baits(a.reviews)).slice(0, BAIT);
  const gone = goneOf(t.data), trying = tryingOf(t.data);
  const ids = [...new Set([...old, ...fresh, ...bait, ...gone, ...trying].map((a) => a.id))];
  const arr = sql`${`{${ids.join(",")}}`}::bigint[]`;
  const info = await ctx.db.execute<{ id: number; cc: Cc; name: string; subtitle: string | null; about: string | null; iap: IapItem[] | null; price: number | null; currency: string | null }>(sql`
    select app_id::float8 id, country cc, name, subtitle, left(description, 700) about, iap, price::float8 price, currency from apps where app_id = any(${arr})`);
  // 每个 App 近半年的评论：低分的给老产品多一点，新人好坏都要；太短的没内容，太长的截断
  const reviews = await ctx.db.execute<{ id: string; app: number; cc: string; stars: number; text: string; found: boolean }>(sql`
    select id, app, cc, stars, text, found from (
      select r.review_id id, r.app_id::float8 app, r.country cc, r.rating::int stars, left(trim(concat_ws(' ', r.title, r.content)), 260) "text",
             row_number() over (partition by r.app_id, (r.rating <= 3) order by (length(r.content) between 40 and 500) desc, r.reviewed_at desc) rn,
             concat_ws(' ', r.title, r.content) ~* ${FOUND} found,
             row_number() over (partition by r.app_id, concat_ws(' ', r.title, r.content) ~* ${FOUND} order by r.reviewed_at desc) fn
      from reviews r where r.app_id = any(${arr}) and r.reviewed_at > now() - interval '200 days' and length(r.content) >= 15) x
    where rn <= case when stars <= 3 then 5 else 2 end or (found and fn <= 3)`);
  const row = (a: MarketData["apps"][number]) => {
    const cc = (Object.entries(a.by).sort((x, y) => y[1].usd - x[1].usd)[0]?.[0] ?? "us") as Cc;
    const mine = info.filter((i) => i.id === a.id), i = mine.find((x) => x.cc === cc) ?? mine[0], store = i?.iap?.length ? i : mine.find((x) => x.iap?.length);
    return {
      id: a.id, name: a.name, developer: a.developer, ...(a.person ? { person: true } : {}), store_name: i?.name, subtitle: i?.subtitle ?? undefined, released: a.released, ...(a.indie && Math.max(...Object.values(a.by).map((x) => x.days)) < THIN_DAYS ? { days_on_chart_in_30: Math.max(...Object.values(a.by).map((x) => x.days)) } : {}), income: Object.fromEntries(Object.entries(a.usd).map(([k, v]) => [k, lv(v)])),
      price: priceLine({ iap: store?.iap, iapCc: store?.cc ?? null, price: i?.price ?? null, currency: i?.currency ?? null }) || "商店页没有价格", price_country: store?.cc ?? i?.cc, about: i?.about,
    };
  };
  const nameOf = new Map<number, string>([...trying, ...gone, ...t.data.apps].map((a) => [a.id, a.name]));
  // 掉榜的、在下载榜上的，附商店简介的开头：作者是谁、有多少粉丝常写在第一句
  const store = (id: number) => { const i = info.find((x) => x.id === id && x.about); return { subtitle: i?.subtitle ?? undefined, store_intro: i?.about?.slice(0, 220) }; };
  const supply = await ctx.db.execute<{ cc: Cc; page: { term: string; top: { id: number; name: string; ratings: number }[] } | null }>(sql`select country cc, data->'pages'->0 page from market_supply where market_id = ${t.id}`);
  const user = JSON.stringify({
    today: new Date().toISOString().slice(0, 10), market: { name: t.name, scope: t.description },
    floor: Object.fromEntries(Object.entries(t.data.floors).map(([cc, f]) => [cc, lv(f)])), old: old.map(row), new_total: t.data.total.newEarn, new_facts: factsOf(t.data), new: fresh.map(row), bait: bait.map((a) => ({ ...row(a), complaints: `近 4 个月 ${a.reviews!.n} 条评论，${a.reviews!.charged} 条说被扣费或被骗` })), gone: gone.map((g) => ({ ...g, ...store(g.id) })), trying: trying.map((g) => ({ ...g, ...store(g.id) })),
    search: supply.flatMap((x) => (x.page ? [{ country: x.cc, term: x.page.term, top: x.page.top.map((a) => `${a.name.slice(0, 50)}（${a.ratings} 个评分）`) }] : [])),
    reviews: reviews.map((r) => ({ id: r.id, app: nameOf.get(r.app), country: r.cc, stars: r.stars, text: r.text })),
  });
  const texts = (o: z.infer<typeof Out>) => [o.headline, o.caution?.text ?? "", o.outside?.text ?? "", ...Object.values(o.payer_by ?? {}).filter((x): x is string => !!x), ...Object.values(o.by).filter((x): x is string => !!x), o.source?.text ?? "", o.payer, o.pricing, o.check, ...o.risks, ...o.gap.map((g) => g.text), ...o.newcomers.map((n) => n.angle)];
  const issues = (o: z.infer<typeof Out>) => {
    const bad = unknownNumbers(texts(o), user).map((n) => `输入里没有的数字 ${n}`);
    for (const w of ["可以做", "建议", "切入点", "机会在于", "竞争激烈"]) if (texts(o).some((x) => x.includes(w))) bad.push(`用了「${w}」`);
    if (texts(o).some((x) => /不是[^，。]{1,20}[，,]?而是/.test(x))) bad.push("用了「不是……而是……」");
    if (texts(o).some((x) => /(输入|资料|材料)(里|中|的)|(没有|缺少)[^，。]{0,6}数据/.test(x))) bad.push("提到了「输入里」「资料里」或「没有数据」，读者看不到输入，查不到的就不写");
    // 说的是前几个，点到名的就得在前几个里
    for (const [cc, x] of [["all", o.headline], ...Object.entries(o.by)] as [Cc | "all", string | null | undefined][]) {
      const n = topClaim(x), top = topIn(t.data, cc, n).map((y) => y.a.id), out = n ? fresh.filter((a) => a.name.length >= 2 && x!.includes(a.name) && !top.includes(a.id)) : [];
      if (n && out.length && out.length === fresh.filter((a) => a.name.length >= 2 && x!.includes(a.name)).length) bad.push(`「${x}」说的是收入最高的${n}个，但${out.map((a) => a.name).join("、")}不在里面`);
    }
    const claims = [o.headline, ...Object.values(o.by), o.payer, o.source?.text, ...o.risks.filter((x) => !x.startsWith("背景")), ...o.newcomers.map((x) => x.angle)].filter((x): x is string => !!x);
    if (!reviews.some((r) => r.found) && claims.some((x) => /投放|买量|靠广告|打广告/.test(x))) bad.push("没有评论提到广告，不能说是投放、买量来的");
    if (!bait.length && claims.some((x) => x.includes("诱导"))) bad.push("没有扣费投诉集中的App，不能说诱导");
    const bare = [...o.gap, ...(o.source ? [o.source] : [])].flatMap((g) => g.quotes).filter((q) => !q.zh && foreign(reviews.find((r) => r.id === q.id)?.text ?? ""));
    if (bare.length) bad.push(`评论 ${bare.map((q) => q.id).join("、")} 原文不是中文，缺 zh 译文`);
    if (texts(o).some((x) => /(百万|十万|万|千)美元级/.test(x))) bad.push("写了收入量级，页面上已经有");
    const stood = gone.filter((g) => g.charts.some((c) => c.days_on_chart_in_30 >= THIN_DAYS));
    for (const x of texts(o).flatMap((y) => y.split(/[。；]/)).filter((y) => /没有?站稳|没站住/.test(y))) for (const g of stood) if (x.includes(g.name)) bad.push(`${g.name}上榜满 ${THIN_DAYS} 天，站稳过又掉了，不能写没站稳`);
    if (o.caution && [...o.caution.text].length > 45) bad.push("caution 太长，30 字以内，只写一件事");
    if (gone.some((g) => g.charts.some((c) => c.removed_from_store) && texts(o).some((x) => x.includes(g.name)) && !texts(o).some((x) => x.includes(g.name) && x.includes("下架")))) bad.push("removed_from_store 是 true 的，写明已经从商店下架");
    for (const x of texts(o)) { const m = x.match(/刚上榜|才上榜|刚露头|刚冒头|收入还?不稳|列得出/); if (m) bad.push(`「${m[0]}」过几天就不对，或者读者看不懂，换个写法：${x.slice(0, 40)}`); }
    for (const x of texts(o)) if (/畅销榜(上|里)?站稳/.test(x)) bad.push(`「站稳」包括只在付费榜上的，不写「畅销榜上站稳」：${x.slice(0, 40)}`);
    if (/^(先|最该|最先|首先)/.test(o.check)) bad.push("check 不要以「先弄清」「最该先」开头，直接写那件事");
    if (texts(o).filter((x) => !o.risks.includes(x)).some((x) => x.includes("背景："))) bad.push("「背景：」只能写在 risks 里");
    if ([o.headline, ...Object.values(o.by), ...o.newcomers.map((n) => n.angle)].some((x) => x && LAX.test(x))) bad.push("「没限制、不拒绝」说的如果是内容管控，不能写成卖点，移到 risks 里写清");
    if (o.risks.some((x) => x.indexOf("背景：") > 0)) bad.push("risks 里的背景要单独成一条，不要接在有依据的后面");
    // 点了名的 App 要有它自己的评论
    for (const g of [...o.gap, ...(o.source ? [o.source] : [])]) {
      const cited = new Set(g.quotes.map((q) => reviews.find((r) => r.id === q.id)?.app)), named = [...old, ...fresh, ...bait].filter((a) => a.name.length >= 2 && g.text.includes(a.name));
      const bare = named.filter((a) => !cited.has(a.id));
      if (bare.length) bad.push(`「${g.text.slice(0, 24)}…」点了${bare.map((a) => a.name).join("、")}的名，但没有引它的评论：补一条，或者不点它的名`);
    }
    // 只说一个国家的那句，不能点在那里没有收入的 App
    for (const [cc, x] of Object.entries(o.by)) {
      const away = x ? [...old, ...fresh].filter((a) => a.name.length >= 3 && x.includes(a.name) && !a.usd[cc as Cc]) : [];
      if (away.length) bad.push(`by.${cc} 提到的 ${away.map((a) => a.name).join("、")} 在那里没有收入`);
    }
    // 同一条评论只引一次
    const used = [...o.gap, ...(o.source ? [o.source] : [])].flatMap((g) => g.quotes.map((q) => q.id)), twice = used.filter((id, i) => used.indexOf(id) !== i);
    if (twice.length) bad.push(`评论 ${[...new Set(twice)].join("、")} 引了不止一次：换一条，或者去掉那处`);
    if (fresh.length && [o.headline, ...Object.values(o.by)].some((x) => x && /(进不来|进不去|没人赚|没有人赚|赚不到钱)/.test(x))) bad.push("有新人在赚钱，不能说进不来、没人赚到钱");
    if (!fresh.length && [o.headline, ...o.risks].some((x) => /(进不来|进不去|没人赚|没有人赚|赚不到钱|站不住)/.test(x))) bad.push("看不到收入不等于没赚到钱：写「没有新人进过畅销榜前 100 名」这类看得见的事实");
    const missing = fresh.filter((a) => !o.newcomers.some((n) => n.id === a.id));
    if (missing.length) bad.push(`漏写了新人：${missing.map((a) => a.name).join("、")}`);
    return bad;
  };
  let out = await ask(ctx, Out, SYSTEM, user, 10 * 60_000);
  if (!out) return null;
  const bad = issues(out);
  if (bad.length) {
    const again = await ask(ctx, Out, SYSTEM, `${user}\n\n你上一版有这些问题，改掉后重新输出完整 JSON：${bad.join("；")}\n上一版：${JSON.stringify(out)}`, 10 * 60_000);
    if (again && issues(again).length <= bad.length) out = again;
  }
  const known = new Set(reviews.map((r) => r.id));
  const quotes = (xs: { id: string; zh?: string | null }[]) => xs.filter((q) => known.has(q.id)).slice(0, 3);
  out = hooks(out);
  const { payer_by, search_off, ...rest } = out;
  const brief: Brief = {
    ...rest, caution: out.caution ?? null, outside: out.outside ?? null, search_off: search_off ?? [],
    payerBy: Object.fromEntries(Object.entries(payer_by ?? {}).filter(([, x]) => x)) as Brief["payerBy"],
    by: Object.fromEntries(Object.entries(out.by).filter(([cc, x]) => x && fresh.some((a) => a.usd[cc as Cc]))) as Brief["by"],
    source: out.source && quotes(out.source.quotes).length ? { text: out.source.text, quotes: quotes(out.source.quotes) } : null,
    newcomers: out.newcomers.filter((n) => fresh.some((a) => a.id === n.id)),
    gap: gaps(out.gap, quotes),
  };
  const v = { version: BRIEF_VERSION, brief, basis: { fresh: freshOf(t.data).slice(0, 5).map((a) => a.id), share: Math.round(shareOf(t.data) * 1000) / 1000, removed: removedOf(t.data), steady: steadyOf(t.data), by: Object.fromEntries((["us", "jp", "cn"] as Cc[]).map((cc) => [cc, topIn(t.data, cc).map((x) => x.a.id)])) }, provider: ctx.provider, model: ctx.model ?? "默认", createdAt: new Date() };
  await ctx.db.insert(marketBriefs).values({ marketId: t.id, ...v }).onConflictDoUpdate({ target: marketBriefs.marketId, set: v });
  return brief;
}
