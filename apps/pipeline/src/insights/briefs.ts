/**
 * 赛道简报（docs/market-method.md 第 6 节）：给排在前面的赛道写判断材料。
 *
 * 分工：每天都在变、程序算得出的（站稳没有、占几成、排第几、上榜几天、掉没掉榜、上架多久、收入多少）全由页面实时显示；
 * 简报只写要读了商店简介和评论才知道的：他们在卖什么、谁在付钱、用户抱怨什么、风险在哪。
 * 所以那些东西既不给模型看，写出来的话也逐句检查（dated），查出来就不入库。
 * 2026-12-25 的教训：以前让模型把「谁站稳了」写进标题，又靠一条条重写条件去追数据，171 篇里有 20 篇和页面上的数字对不上，一天要重写 39 篇。
 *
 * 写哪些：排在前面的 N 个，加上已经写过的。重写条件见 needsBrief。
 */
import { marketBriefs } from "@app-radar/shared";
import { baits, EARN, type Brief, type Cc, type MarketApp, type MarketData } from "@app-radar/shared/markets";
import { priceLine, type IapItem } from "@app-radar/shared/price";
import { sql } from "@app-radar/shared/orm";
import { z } from "zod";
import { unknownNumbers } from "./numbers.ts";
import { log, recordStep, tryAsk, type RunCtx } from "./runner.ts";

export const BRIEF_VERSION = "market-brief-v8";
/** insight_cache 里的键：按最新数字算，哪些赛道的简报要写 */
export const BRIEFS_DUE = "briefs-due";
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

const SYSTEM = `你是老板的幕僚。老板连续做过几家公司，现在自己做 App，在找下一个能做的赛道。他打开这个赛道的页面，先看你写的一句话，再决定要不要往下看。

页面上的数字由程序每天更新：谁站稳了、新人占几成、谁排第几、谁掉了榜、上架多久、赚多少。这些都轮不到你写，输入里也没有。你写的是数字背后、要读了简介和评论才知道的东西：钱为什么付给这些人，新人凭什么让人付钱。你写的话会在页面上放一个多月，所以每一句都要在榜单天天变动的情况下仍然成立。

输入：赛道（market）；老产品（old）；新人（new：一年内上架、在赚钱的小团队 App，越重要的排得越前；countries 是它在哪几国有收入）；扣费投诉集中的新 App（bait：评论集中在骂扣费、骗人，页面上单独列，不算新人）；同类里别的新 App（others）；商店搜索第一页（search）；评论（reviews，注明 App、国家、星级）。每个 App 有商店简介和价格。

只输出 JSON（简体中文）：
{
  "headline": "一句话，40 字以内。老板读完要知道：新人凭什么让人付钱。写一件具体的事：排在前面的那几个新人共同做对了什么，或者他们都卡在哪；一个排在后面的 App 的轶事、一句用户的牢骚，都答不了这个问题。说的是一两个 App 就点它们的名；说的是好几个的共同点，直接从那件事写起，不用交代主语，读者知道说的是新人；说「都」的必须每一个都成立。新人靠作者自带的粉丝、名气、公司背景或者老用户的，写明这一点：没有这个底子的人照做不了。例：「老相机卖滤镜数量，新人每个只卖一种胶片味道，照样有人买断」「搜家人定位的人都很急，新App靠这份急收周费」「把菜谱视频变成购物清单，省掉抄食材那一步」「Brickify由YouTuber做、宝可雷达靠宝可梦，借的都是现成人气」。几十个赛道的这句话会排成一列，开头几个字最值钱：不以「几个新人」「新人」「都」开头，也不要写成谁都能套的句式。说用户怎么想、从哪来，必须有评论这么说过",
  "by": {"us": "只看美国时的那一句，30 字以内，只说 countries 里有美国的 App；new 里一个都没有就给 null", "jp": "同上，日本", "cn": "同上，中国"},
  "caution": 排在最前面的一两个新人，钱靠的是很可能被苹果下架、或者不能当成正常需求的东西（做假凭证、违规内容、仿冒或蹭大牌名字、名不副实骗下载）时才写：{"cc": ["cn"], "text": "30 字以内，点名写出是谁、怎么回事、会有什么后果，一句通顺的话，例：某某的副标题写着微信零钱生成器，可能被下架"}。cc 只写既在那里有收入、依据也成立的国家。拿不准会不会被下架的写进 risks，这里给 null。会放在首页，只写最要紧的一件；骂扣费的、成本高、竞争多都写在 risks 里，这里给 null,
  "payer": "谁在付钱、在什么时刻付、付了换来什么。1–2 句，写具体的人和场景，不写「有需求的用户」。写几国共通的，不用「在中国，……」开头",
  "payer_by": 某一国付钱的人或原因明显不同才写：{"us": "只说美国的 1–2 句", "jp": null, "cn": "……"}；都一样就给 null,
  "outside": 做同一件事的大产品，钱主要不从苹果内购走（佣金、广告、网页上付、线下）：看 search 里评分很多、却不在 old 和 new 里的那些，只写你确知怎么赚钱的。{"cc": ["us"], "text": "一句话写清是哪几个、钱从哪来，例：Fetch、Ibotta和Rakuten靠商家佣金，不走苹果内购", "most": true}。most 只在这件事的大部分钱都不走苹果时写 true（返利、订餐抽成、网购佣金）；只是个别产品另有收入的写 false。母公司养着的免费工具（iMovie、Google翻译、系统自带的）、把软件卖给企业的、search 里只是沾边的，都不写；没有就给 null,
  "search_off": search 里前 10 名大多不是这类产品的国家，例 ["jp"]；都对得上就给 []，
  "newcomers": [{"id": 新人的 id, "angle": "它和老产品不一样的那一点，30 字左右：做窄了什么、换了什么人群、省了哪一步、怎么收钱。看不出不一样，就直说「和老产品没有明显差别」"}],
  "source": 新人的用户从哪来，1–2 句，点名是哪几个 App、哪个渠道（TikTok 广告、小红书博主、商店搜索……），只写评论里有人说过的，并附评论：{"text": "……", "quotes": [1–2 条，格式同下]}；没有一条评论说过就给 null,
  "gap": [1–4 条，{"text": "老产品或新人的用户反复抱怨的一件事，写清是哪几个 App。只写做得不好、缺了什么，收费抱怨只有特别集中时才写", "quotes": [2–3 条最能说明这件事的评论；只找得到一条的，text 里写明「有一位用户说」，并排在后面。同一条评论全篇只能引一次。{"id": "评论 id", "zh": "原文不是中文时，译成通顺的中文，不增不减；原文是中文就给 null"}]}],
  "pricing": "收费方式里值得注意的差别：谁敢收贵的、新人比老产品便宜还是贵、按周收还是买断。1–2 句",
  "risks": ["1–4 条这个赛道特有的风险：门槛在哪、苹果或大模型自带了、节日性、要什么小团队没有的资源、好几家做得一模一样。写依据"],
  "check": "动手前最该弄清的一件事，以及怎么弄清。直接写那件事，例：「拉来一个付费用户要花多少钱：用只带扫描的简版在日本投一小笔」。不以「先弄清」「最该先」开头"
}

不写的（写了会退回）：
- 站没站稳、进不进得来、上没上榜、掉没掉榜、第几名、「收入最高的」「前几名」「领头的」、新人一共几个、占几成、「大头」、赚多少、涨跌、评分数。要说重要的那几个，直接点名。
- 日期、「最近几天」、上架多久、「刚上架」「半年左右」。
- 谁赚不到钱、谁没人付费、为什么掉榜：你看不到。
- 替老板出的主意：「可以做」「建议」「机会在于」「切入点」。

写法要求：
- 每句都要有信息量。换一个赛道也成立的话一律删掉（「竞争激烈」「需求真实」「体验很重要」）。
- 用完整、通顺的句子，像当面讲给人听；不要电报体，不要堆名词，不要用「不是……而是……」。主语要对：是人收藏了店，不是店收藏完。
- 提到 App 一律用输入里的 name，一个字都不改；页面上的列表用的就是这个名字，写错了对不上。
- 可以写价格，照抄输入里的写法。写了几档的，买断价只认 price 里标「买断」的那个。同一周期写成区间（年$19.99–99.99）的是好几档，拿来比较时写整个区间，不能只拿其中一档说它便宜或者贵。只写了「内购$2.99–449.99」的，是认不出周期的几档，评论里有人说每周、每月付多少的，写出来。
- new 里的每个 App 都要写 angle（bait 和 others 里的不写），从简介和评论里看它具体做了什么，不照抄它的宣传语。简介里写着能解释它为什么起来的事（作者自己有几十万粉丝、是某个网红做的），一定写出来。
- new 为空时，newcomers 给空数组，headline 写 others 和 old 里的人在卖什么、用户拿什么换掉它们。
- bait 不为空，在 risks 里点名写清是哪几个、用户骂的是什么；几个新人名字、描述几乎一样的，直说是哪几个长得一样。
- 「投放」「买量」「靠广告」只有评论里有人说在广告里看到它才能写，并写明是谁说的；「诱导」「评论集中骂扣费」只能用来说 bait 里的；别的 App 有人抱怨扣费，写「有人说」。没有依据就不猜钱是怎么来的。
- 有的 AI App 被夸「没限制」「什么都不拒绝」：这是放松了内容管控，不是可以照着做的卖点。不写进 headline、by、angle；在 risks 里点名写清，说明苹果可能因此下架它、收入不能当成正常需求。评论里提到它能改真人照片的衣服、或者绕过未成年人限制的，直接写出来，但不引用那条评论。
- developer 相同的几个 App 是同一家做的：不能当成几家各自做成，也不能拿它们长得像来说明「别人能照搬」。person 是 true 的是个人开发者。
- gap 和 source 里点名的每个 App，都要有它自己的一条评论撑着；引的评论必须真的在说这件事，说的是别的就换一条，找不到就不点它的名。
- 读者看不到这份输入，正文里不提「输入里」「资料里」「没有数据」。查不到的事就不写；真要紧的，写成事实（「商店页没标价」「评论里没人提到收费」）。
- 只依据输入；你确知的平台背景只能写在 risks 里，单独成一条，以「背景：」开头（页面会把它们和有依据的分开放）。引用的数字必须是输入里的原数。id 只能用输入里出现过的，正文里不出现 id。
- 汉字和数字、字母之间不加空格；英文产品名内部的空格保留（Camera Coach、Pixel 10）。`;

/**
 * 过几天就可能不成立、或者页面上由程序实时显示的说法。App 名里带的（「榜单达人」「Rank 1」）先去掉再查。
 * 返回查到的那几个词；空的才能入库
 */
const DATED = [
  /站稳|站得?住|站不住|(?<![Bb])站上|进得来|进不来|新人.{0,8}进不去|挤进|挤不进/,
  /[上在进掉]了?榜|掉出|冲榜|榜单|(畅销|付费|免费|下载)榜|冲到第/,
  /第[一二三四五六七八九十\d]+名|前[一二两三四五六七八九十\d]+(名|位|个新|家|款)|头[一二两三四五]名|排名(第|靠前|最|上升|下滑)|排在(最?前|第)|领头|领跑|领先/,
  /(收入|赚得|赚钱|挣得|赚的)(最[高多]|第[一二三]|前|靠前|居首|不低|很高|垫底)|最(能)?赚(钱)?的|最赚|收入(居|占|合计|一共|涨|跌|翻|下滑|上升|增)/,
  // 「省九成」「月费的四成」说的是价格，不算
  /(?<![省宜贵的一二三四五六七八九])[一二三四五六七八九两半\d]成半?(?![人本年绩功立为份品员熟交型长像套双对])|(收入|钱)的[一二三四五六七八九]成|过半|大头(?!贴|照)|大半(的?(收入|钱)|个?赛道)|一多半|多半(的钱|收入)|占了?(大多数|多数|绝大)/,
  /新人(合计|一共|总共)|(只有|仅有?|没有|还没有?).{0,3}(个|家|款)?新人|新人里?只有/,
  /上[架线]了?(还)?(不到|才|仅|大约|约|将近|近|快)?[一二两三四五六七八九十半几\d]+个?(多)?(天|周|星期|月|年)|(刚|新近|最近|近期)刚?(上架|上线|发布)|半年(左右|内|多|前|来)|今年(刚|才|新)/,
  /最近(?!的?(文件|项目|联系人|使用|删除|播放|打开))|(?<![附靠最接贴临])近(期|来|一?[周月年]|[两三半一\d]+个?[天周月年])|这(周|几天|两天|两周|几周|个月(?!龄)|阵子)|(?<!以)上(周(?![订付费卡])|个月(?!龄))|昨天|截至/,
  /已经?(被)?(从商店)?下架|(还|仍)在架|每月(约|大约)?[¥$￥]?[\d.]+万|月(入|收入)|(百万|十万|万|千)美元级|赚不到钱|没人(付费|赚)|没有人(付费|赚)|评分(只有|才|高达|是)?\d/,
];
export function dated(text: string | null | undefined, names: string[] = []): string[] {
  if (!text) return [];
  // 引号里是 App 自己的文案或者用户的原话，不算
  let t = text.replace(/「[^」]*」|《[^》]*》/g, "");
  for (const n of [...names].sort((a, b) => b.length - a.length)) if (n.length >= 2) t = t.replaceAll(n, "〇");
  return DATED.flatMap((re) => t.match(re)?.[0] ?? []);
}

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
/** 同类里别的新 App：赚到过钱、现在看不见收入的，和在下载榜上的。只当成「有人也在做这个」给模型看，不说它们现在怎样 */
const othersOf = (d: MarketData) => {
  const gone = d.apps.filter((a) => a.indie && !a.usdSum && Object.values(a.by).some((x) => (x.peak ?? 0) >= EARN)).sort((x, y) => Math.max(...Object.values(y.by).map((v) => v.peak ?? 0)) - Math.max(...Object.values(x.by).map((v) => v.peak ?? 0))).slice(0, 5);
  const trying = [...Map.groupBy(d.trying, (t) => t.id).values()].sort((x, y) => Math.min(...x.map((t) => t.best)) - Math.min(...y.map((t) => t.best))).slice(0, 8).map((xs) => xs[0]!);
  return [...new Map([...gone, ...trying].map((a) => [a.id, { id: a.id, name: a.name, about: a.about }])).values()];
};
/** 简报里所有给人看的话，按字段 */
export const textsOf = (o: { headline: string; by?: Brief["by"]; payer: string; payerBy?: Brief["payerBy"]; caution?: Brief["caution"]; outside?: Brief["outside"]; source?: { text: string } | null; pricing: string; risks: string[]; check: string; gap: { text: string }[]; newcomers: { angle: string }[] }): string[] =>
  [o.headline, ...Object.values(o.by ?? {}), o.payer, ...Object.values(o.payerBy ?? {}), o.caution?.text, o.outside?.text, o.source?.text, o.pricing, ...o.risks, o.check, ...o.gap.map((g) => g.text), ...o.newcomers.map((n) => n.angle)].filter((x): x is string => !!x);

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

type Basis = { /** 写到了的新人：每个都有一句「靠什么」 */ covered: number[]; /** 标题点了名、当时看得见收入的。当时就看不见的不记：不然刚写完又要重写，没完没了 */ named: number[] };
type Target = { live: boolean; id: number; name: string; description: string | null; data: MarketData; version: string | null; brief?: Brief | null; basis: Basis | null; created_at: string | Date | null };
/**
 * 简报里没有每天变的东西，所以只有内容真的旧了才重写：
 *   写法版本变了；写了超过 45 天；
 *   现在最重要的 5 个新人里，有 2 个以上当时没写到；
 *   标题点了名的 App 全都看不见收入了（掉榜满一周，或者下架）
 */
export function needsBrief(t: Pick<Target, "data" | "version" | "basis" | "created_at">): boolean {
  if (t.version !== BRIEF_VERSION || !t.basis) return true;
  if (Date.now() - new Date(t.created_at!).getTime() > MAX_AGE_DAYS * 86_400_000) return true;
  const fresh = freshOf(t.data), covered = new Set(t.basis.covered), on = new Set(t.data.apps.filter((a) => a.usdSum > 0).map((a) => a.id));
  return fresh.slice(0, 5).filter((a) => !covered.has(a.id)).length >= 2 || (t.basis.named.length > 0 && !t.basis.named.some((id) => on.has(id)));
}

/** 写了两遍都不合格的，隔几天再试，不每 30 分钟重写一遍 */
const RETRY_DAYS = 3;
type Due = { version: string; ids: number[]; /** 从什么时候起要写 */ since?: Record<number, string>; tried?: Record<number, string> };
async function dueOf(db: RunCtx["db"]): Promise<Partial<Due>> {
  const [x] = await db.execute<{ value: Due }>(sql`select value from insight_cache where key = ${BRIEFS_DUE}`);
  return x?.value.version === BRIEF_VERSION ? x.value : {};
}
const triedOf = (d: Partial<Due>): Record<number, string> => Object.fromEntries(Object.entries(d.tried ?? {}).filter(([, at]) => Date.now() - Date.parse(at) < RETRY_DAYS * 86_400_000));
/** 按最新数字算出哪些简报要写，记下来。谁重算了赛道谁来记，定时任务看的是这份名单，不看时间 */
export async function noteBriefsDue(ctx: Pick<RunCtx, "db" | "cfg">, limit: number, fresh: Record<number, string> = {}): Promise<number[]> {
  const was = await dueOf(ctx.db), tried = { ...triedOf(was), ...fresh }, now = new Date().toISOString();
  const all = await ctx.db.execute<Target>(briefTargets(limit, ctx.cfg.watch.filter((w) => w.rival).map((w) => w.id)));
  const ids = all.filter((t) => t.live && needsBrief(t) && !tried[t.id]).map((t) => t.id), due: Due = { version: BRIEF_VERSION, ids, since: Object.fromEntries(ids.map((id) => [id, was.since?.[id] ?? now])), tried };
  await ctx.db.execute(sql`insert into insight_cache (key, value, computed_at) values (${BRIEFS_DUE}, ${JSON.stringify(due)}::jsonb, now())
    on conflict (key) do update set value = excluded.value, computed_at = excluded.computed_at`);
  return ids;
}

export async function runBriefs(ctx: RunCtx, opts: { markets: number; only?: number[] }) {
  const started = new Date();
  const all = await ctx.db.execute<Target>(briefTargets(opts.only ? 100_000 : opts.markets, ctx.cfg.watch.filter((w) => w.rival).map((w) => w.id)));
  const tried = opts.only ? {} : triedOf(await dueOf(ctx.db)), bad: Record<number, string> = {};
  const todo = all.filter((t) => t.live && (opts.only ? opts.only.includes(t.id) : needsBrief(t) && !tried[t.id]));
  // 已经没有新人在赚钱的赛道，过时的简报删掉，页面退回到赛道界定和数字：旧话不如没有
  const gone = opts.only ? [] : all.filter((t) => !t.live && needsBrief(t));
  const drop = async (ids: number[]) => { if (ids.length) await ctx.db.execute(sql`delete from market_briefs where market_id = any(${`{${ids.join(",")}}`}::bigint[])`); };
  await drop(gone.map((t) => t.id));
  const s = { targets: all.length, todo: todo.length, written: 0, failed: 0, removed: gone.length, trimmed: 0 };
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(ctx.concurrency, Math.max(1, todo.length)) }, async () => {
    while (!ctx.stopped && next < todo.length) {
      const t = todo[next++]!, b = await write(ctx, t);
      if (typeof b === "object") { s.written++; if (b.cut.length) s.trimmed++; log("briefs", `${s.written}/${todo.length} ${t.name}：${b.brief.headline}${b.cut.length ? `（去掉了 ${b.cut.join("；")}）` : ""}`); }
      else if (b === "call") s.failed++; // 没调通，跟写得好不好无关：原来那篇留着，下次再写
      else {
        s.failed++; bad[t.id] = new Date().toISOString();
        // 照现在的规矩写不出来：老写法的那篇也不留，页面显示赛道界定
        if (t.version && t.version !== BRIEF_VERSION) await drop([t.id]);
      }
    }
  }));
  await noteBriefsDue(ctx, opts.markets, bad);
  await recordStep(ctx, "briefs", started, s);
  return s;
}

type Draft = z.infer<typeof Out>;
/** 一处不合格：在哪个字段、为什么。改了两遍还不合格的，选填的字段去掉，必填的整篇不要 */
type Flaw = { at: string; why: string; /** 只是文风：退回去改，改不好也照样用 */ soft?: boolean };
/** 一篇简报里每句给人看的话和它所在的字段 */
const parts = (o: Draft): [string, string][] => ([
  ["headline", o.headline], ...Object.entries(o.by).map(([cc, x]) => [`by.${cc}`, x]), ["payer", o.payer], ...Object.entries(o.payer_by ?? {}).map(([cc, x]) => [`payer_by.${cc}`, x]),
  ["caution", o.caution?.text], ["outside", o.outside?.text], ["source", o.source?.text], ["pricing", o.pricing], ["check", o.check],
  ...o.risks.map((x, i) => [`risks.${i}`, x]), ...o.gap.map((g, i) => [`gap.${i}`, g.text]), ...o.newcomers.map((n) => [`newcomers.${n.id}`, n.angle]),
] as [string, string | null | undefined][]).filter((x): x is [string, string] => !!x[1]);
/** 结论不能这样开头：170 篇里有 57 篇这样写过，首页一列看下去全是同一句 */
export const SAME_START = /^都|^(中国|日本|美国|[国日美]区|中文|中日)?的?(有?[几两三]个|不少|多个|这几个)?(中国|日本|美国|中文|中日)?的?新人/;
/** 去掉不合格的选填字段；必填的有一处不合格就是 null */
export function trim(o: Draft, flaws: Flaw[]): Draft | null {
  const bad = new Set(flaws.filter((f) => !f.soft).map((f) => f.at)), ok = (at: string) => !bad.has(at);
  if (["headline", "payer", "pricing", "check"].some((k) => bad.has(k))) return null;
  const keep = <T,>(x: Record<string, T> | null | undefined, k: string) => Object.fromEntries(Object.entries(x ?? {}).filter(([cc]) => ok(`${k}.${cc}`)));
  return {
    ...o, by: keep(o.by, "by"), payer_by: keep(o.payer_by, "payer_by"), caution: ok("caution") ? o.caution : null, outside: ok("outside") ? o.outside : null, source: ok("source") ? o.source : null,
    risks: o.risks.filter((_, i) => ok(`risks.${i}`)), gap: o.gap.filter((_, i) => ok(`gap.${i}`)), newcomers: o.newcomers.filter((n) => ok(`newcomers.${n.id}`)),
  } as Draft;
}

/** 写成了返回简报；没写成返回原因：call 是没调通，bad 是退回两遍还不合格 */
async function write(ctx: RunCtx, t: Target): Promise<{ brief: Brief; cut: string[] } | "call" | "bad"> {
  const old = t.data.apps.filter((a) => !a.indie).slice(0, OLD), fresh = freshOf(t.data).slice(0, NEW), bait = t.data.apps.filter((a) => a.indie && baits(a.reviews)).slice(0, BAIT), others = othersOf(t.data);
  const ids = [...new Set([...old, ...fresh, ...bait, ...others].map((a) => a.id))];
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
  const row = (a: MarketApp) => {
    const cc = (Object.entries(a.by).sort((x, y) => y[1].usd - x[1].usd)[0]?.[0] ?? "us") as Cc;
    const mine = info.filter((i) => i.id === a.id), i = mine.find((x) => x.cc === cc) ?? mine[0], store = i?.iap?.length ? i : mine.find((x) => x.iap?.length);
    return {
      id: a.id, name: a.name, developer: a.developer, ...(a.person ? { person: true } : {}), store_name: i?.name, subtitle: i?.subtitle ?? undefined, countries: Object.keys(a.usd),
      price: priceLine({ iap: store?.iap, iapCc: store?.cc ?? null, price: i?.price ?? null, currency: i?.currency ?? null }) || "商店页没有价格", price_country: store?.cc ?? i?.cc, about: i?.about,
    };
  };
  const nameOf = new Map<number, string>([...others, ...t.data.apps].map((a) => [a.id, a.name])), names = [...nameOf.values()];
  // 同类里别的新 App 附商店简介的开头：作者是谁、有多少粉丝常写在第一句
  const store = (id: number) => { const i = info.find((x) => x.id === id && x.about); return { subtitle: i?.subtitle ?? undefined, store_intro: i?.about?.slice(0, 220) }; };
  const supply = await ctx.db.execute<{ cc: Cc; page: { term: string; top: { id: number; name: string; ratings: number }[] } | null }>(sql`select country cc, data->'pages'->0 page from market_supply where market_id = ${t.id}`);
  const user = JSON.stringify({
    market: { name: t.name, scope: t.description }, old: old.map(row), new: fresh.map(row), bait: bait.map(row), others: others.map((g) => ({ ...g, ...store(g.id) })),
    search: supply.flatMap((x) => (x.page ? [{ country: x.cc, term: x.page.term, top: x.page.top.map((a) => `${a.name.slice(0, 50)}${a.ratings >= 50_000 ? "（评分很多）" : ""}`) }] : [])),
    reviews: reviews.map((r) => ({ id: r.id, app: nameOf.get(r.app), country: r.cc, stars: r.stars, text: r.text })),
  });
  const textOf = (id: string) => reviews.find((r) => r.id === id)?.text ?? "", appOf = (id: string) => reviews.find((r) => r.id === id)?.app;
  const flawsOf = (o: Draft): Flaw[] => {
    const out: Flaw[] = [], seen = new Set<string>();
    for (const [at, x] of parts(o)) {
      const say = (why: string) => out.push({ at, why: `${why}：「${x.slice(0, 40)}」` }), top = at.split(".")[0]!, risk = top === "risks", background = risk && x.startsWith("背景");
      const live = dated(x, names);
      if (live.length) say(`写了每天会变、或者页面上由程序显示的东西（${live.join("、")}）`);
      const nums = unknownNumbers([x], user);
      if (nums.length) say(`输入里没有的数字 ${nums.join("、")}`);
      const advice = ["可以做", "建议", "切入点", "机会在于", "竞争激烈"].filter((w) => x.includes(w));
      if (advice.length) say(`用了${advice.map((w) => `「${w}」`).join("")}`);
      if (/不是[^，。]{1,20}[，,]?而是/.test(x)) say("用了「不是……而是……」");
      if (/(输入|资料|材料)(里|中|的)|(没有|缺少)[^，。]{0,6}数据/.test(x)) say("提到了输入，读者看不到，查不到的就不写");
      if (!background && !reviews.some((r) => r.found) && /投放|买量|靠广告|打广告/.test(x)) say("没有评论提到广告，不能说是投放、买量来的");
      if (!background && !bait.length && x.includes("诱导")) say("没有扣费投诉集中的App，不能说诱导");
      if (["headline", "by", "newcomers"].includes(top) && LAX.test(x)) say("「没限制、不拒绝」说的如果是内容管控，不能写成卖点，移到 risks 里写清");
      if (at === "headline" && SAME_START.test(x)) out.push({ at, soft: true, why: `几十个赛道的结论排成一列，都这样开头就看不出差别；去掉主语，直接从他们卖什么、怎么收钱写起：「${x}」` });
      if (risk ? x.indexOf("背景：") > 0 : x.includes("背景：")) say("「背景：」只能在 risks 里，而且单独成一条");
      if (at === "check" && /^(先|最该|最先|首先)/.test(x)) say("不要以「先弄清」「最该先」开头，直接写那件事");
      if (at === "caution" && [...x].length > 45) say("太长，30 字以内，只写一件事");
      if (top === "by") {
        const away = [...old, ...fresh].filter((a) => a.name.length >= 3 && x.includes(a.name) && !a.usd[at.slice(3) as Cc]);
        if (away.length) say(`${away.map((a) => a.name).join("、")} 在那里没有收入`);
      }
    }
    // 引的评论：要真有、要译成中文、点了名的 App 要有它自己的一条、全篇只引一次
    for (const [at, g] of [...o.gap.map((g, i) => [`gap.${i}`, g] as const), ...(o.source ? [["source", o.source] as const] : [])]) {
      const say = (why: string) => out.push({ at, why: `${why}：「${g.text.slice(0, 30)}」` });
      if (!g.quotes.some((q) => textOf(q.id))) { say("没有引到输入里的评论"); continue; }
      const bare = g.quotes.filter((q) => !q.zh && foreign(textOf(q.id)));
      if (bare.length) say(`评论 ${bare.map((q) => q.id).join("、")} 原文不是中文，缺 zh 译文`);
      const cited = new Set(g.quotes.map((q) => appOf(q.id))), alone = [...old, ...fresh, ...bait].filter((a) => a.name.length >= 2 && g.text.includes(a.name) && !cited.has(a.id));
      if (alone.length) say(`点了${alone.map((a) => a.name).join("、")}的名，但没有引它的评论：补一条，或者不点它的名`);
      const twice = g.quotes.filter((q) => seen.has(q.id));
      if (twice.length) say(`评论 ${twice.map((q) => q.id).join("、")} 前面引过了：换一条`);
      for (const q of g.quotes) seen.add(q.id);
    }
    for (const a of fresh) if (!o.newcomers.some((n) => n.id === a.id)) out.push({ at: "newcomers", why: `漏写了新人：${a.name}` });
    return out;
  };
  const first = await tryAsk(ctx, Out, SYSTEM, user, 10 * 60_000);
  if (!first.value) return first.why === "call" ? "call" : "bad";
  let out: Draft = first.value, flaws = flawsOf(out), cutOff = false;
  // 能入库的优先，再比毛病多少：毛病在选填的句子上，去掉那句就行；在结论上，整篇都不能要
  const cost = (o: Draft, f: Flaw[]) => f.length + (trim(o, f) ? 0 : 1000);
  // 最多退回两遍；留好的那一版
  for (let i = 0; i < 2 && flaws.length; i++) {
    const again = await tryAsk(ctx, Out, SYSTEM, `${user}\n\n你上一版有这些问题，只改这些地方，其余不动，重新输出完整 JSON：\n${flaws.map((f) => `- ${f.at}：${f.why}`).join("\n")}\n上一版：${JSON.stringify(out)}`, 10 * 60_000);
    if (!again.value) { cutOff = again.why === "call"; break; }
    const left = flawsOf(again.value);
    if (cost(again.value, left) <= cost(out, flaws)) { out = again.value; flaws = left; }
  }
  const ok = trim(out, flaws);
  if (!ok) { log("briefs", `${t.name} 没写成：${flaws.map((f) => `${f.at} ${f.why}`).join("；").slice(0, 300)}`); return cutOff ? "call" : "bad"; }
  out = hooks(ok);
  const known = new Set(reviews.map((r) => r.id));
  const quotes = (xs: { id: string; zh?: string | null }[]) => xs.filter((q) => known.has(q.id)).slice(0, 3);
  const { payer_by, search_off, ...rest } = out;
  const brief: Brief = {
    ...rest, caution: out.caution ?? null, outside: out.outside ?? null, search_off: search_off ?? [],
    payerBy: Object.fromEntries(Object.entries(payer_by ?? {}).filter(([, x]) => x)) as Brief["payerBy"],
    by: Object.fromEntries(Object.entries(out.by).filter(([cc, x]) => x && fresh.some((a) => a.usd[cc as Cc]))) as Brief["by"],
    source: out.source && quotes(out.source.quotes).length ? { text: out.source.text, quotes: quotes(out.source.quotes) } : null,
    newcomers: out.newcomers.filter((n) => fresh.some((a) => a.id === n.id)),
    gap: gaps(out.gap, quotes),
  };
  const basis: Basis = { covered: fresh.map((a) => a.id), named: t.data.apps.filter((a) => a.usdSum > 0 && a.name.length >= 2 && brief.headline.includes(a.name)).map((a) => a.id) };
  const v = { version: BRIEF_VERSION, brief, basis, provider: ctx.provider, model: ctx.model ?? "默认", createdAt: new Date() };
  await ctx.db.insert(marketBriefs).values({ marketId: t.id, ...v }).onConflictDoUpdate({ target: marketBriefs.marketId, set: v });
  return { brief, cut: flaws.filter((f) => !f.soft).map((f) => f.at) };
}
