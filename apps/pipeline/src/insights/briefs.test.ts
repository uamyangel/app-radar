import assert from "node:assert/strict";
import { test } from "node:test";
import type { MarketApp, MarketData } from "@app-radar/shared/markets";
import { BRIEF_VERSION, dated, foreign, gaps, needsBrief, SAME_START, textsOf, trim } from "./briefs.ts";

const app = (id: number, usdSum = 5000) => ({ id, indie: true, usdSum } as MarketApp);
const data = (ids: number[]) => ({ apps: ids.map((i) => app(i)), total: { usd: 1000, newUsd: 40 } } as unknown as MarketData);
const t = (o: object) => ({ data: data([1, 2, 3, 4, 5]), version: BRIEF_VERSION, basis: { covered: [1, 2, 3, 4, 5], named: [] }, created_at: new Date(), ...o });

test("简报什么时候重写：没写过、写法变了、没写到的新人有两个以上、太久没写", () => {
  assert.equal(needsBrief(t({})), false);
  assert.equal(needsBrief(t({ basis: null })), true);
  assert.equal(needsBrief(t({ version: "market-brief-v1" })), true);
  assert.equal(needsBrief(t({ data: data([1, 2, 3, 4, 9]) })), false);
  assert.equal(needsBrief(t({ data: data([1, 2, 3, 8, 9]) })), true);
  assert.equal(needsBrief(t({ created_at: new Date(Date.now() - 60 * 86_400_000) })), true);
});

test("名次、份额、站没站稳变了不重写：简报里没有这些", () => {
  const moved = { ...data([5, 4, 3, 2, 1]), total: { usd: 1000, newUsd: 900, steady: 0 } } as unknown as MarketData;
  assert.equal(needsBrief(t({ data: moved })), false);
});

test("标题点了名的 App 全都看不见收入了才重写", () => {
  const at = (named: number[]) => needsBrief(t({ data: { ...data([1, 2]), apps: [app(1), app(2, 0)] } as unknown as MarketData, basis: { covered: [1, 2], named } }));
  assert.deepEqual([at([1]), at([1, 2]), at([2])], [false, false, true]);
});

test("每天会变的说法查得出（前六句是 2026-12-25 线上和页面对不上的写法）", () => {
  for (const x of ["站稳的爱日历靠黄历择日收费", "新人合计不到半成", "收入最高的两个都在日本", "上架半年就站住了", "目前只有一个新人", "刚上架的几个都掉了榜", "拿走了八成收入", "前三名都卖模板", "最近两周冲到第12名", "每月约¥30万", "11月下旬起掉出畅销榜", "已从商店下架", "至今没人付费"]) assert.ok(dated(x).length, x);
});

test("说产品和用户的话不误伤：做成、大头贴、以上月付、附近来的、可能被下架、App 名和引号里的字", () => {
  for (const x of ["把菜谱视频做成购物清单", "拍大头贴的人想要复古边框", "三十元以上月付的都带课程", "给附近来的客人看菜单", "副标题写着零钱生成器，可能被苹果下架", "这两个App都让人买断", "基本月费之外还卖点数包", "半年$29.99，比按年贵", "它喊省九成，评论说并不便宜", "只买一周要花月费的四成多", "网速太差进不去游戏", "四选一答题，给好友排名次", "报税集中在每年2月中旬到3月中旬", "B站上的课一大堆", "家长拿不准这个月龄能吃什么", "录到的内容少了大半", "有人说「刚上架就买了」"]) assert.deepEqual(dated(x), [], x);
  assert.deepEqual(dated("榜单达人按周收费", ["榜单达人"]), []);
});

const draft = { headline: "几个新人都把视频变成购物清单", by: { us: "甲", jp: "乙" }, payer: "做饭的人", payer_by: null, caution: { cc: ["us"], text: "某某可能被下架" }, outside: null, search_off: null, newcomers: [{ id: 1, angle: "一" }, { id: 2, angle: "二" }], source: { text: "短视频", quotes: [] }, gap: [{ text: "认不准", quotes: [] }, { text: "闪退", quotes: [] }], pricing: "买断", risks: ["甲", "乙"], check: "量一量" } as unknown as Parameters<typeof trim>[0];
test("改了两遍还不合格：选填的那一处去掉，必填的整篇不要", () => {
  const cut = trim(draft, ["by.jp", "caution", "source", "gap.0", "risks.1", "newcomers.2"].map((at) => ({ at, why: "" })))!;
  assert.deepEqual([cut.by, cut.caution, cut.source, cut.gap.map((g) => g.text), cut.risks, cut.newcomers.map((n) => n.id)], [{ us: "甲" }, null, null, ["闪退"], ["甲"], [1]]);
  for (const at of ["headline", "payer", "pricing", "check"]) assert.equal(trim(draft, [{ at, why: "" }]), null, at);
  assert.deepEqual(trim(draft, [{ at: "headline", why: "", soft: true }]), trim(draft, []), "只是文风的毛病，不丢");
  assert.equal(textsOf({ ...draft, payerBy: {} } as never).length, 14);
});

test("原文不是中文的认得出", () => {
  assert.deepEqual(["とても使いやすい", "Great app", "很好用 app", "👍"].map(foreign), [true, true, false, false]);
});

test("抱怨的证据：同一条评论只用一次，没有证据的去掉，只有一个人说的排后面", () => {
  const xs = gaps([
    { text: "认不准", quotes: [{ id: "a" }] },
    { text: "扫不出旧卡", quotes: [{ id: "a" }, { id: "b" }, { id: "c" }] },
    { text: "没有证据", quotes: [{ id: "a" }] },
  ], (q) => q);
  assert.deepEqual(xs.map((g) => [g.text, g.quotes.map((q) => q.id)]), [["扫不出旧卡", ["b", "c"]], ["认不准", ["a"]]]);
});

test("结论不以「几个新人」开头：首页排成一列会看不出差别", () => {
  for (const x of ["几个新人卖的还是查重删照片那一套", "几个中国新人让卖货的人传一张商品图", "新人多靠拍照估转卖价收钱", "中国几个新人让装修业主付费", "国区几个新人靠连外网收钱", "都把几样安全小工具打包按周收费"]) assert.ok(SAME_START.test(x), x);
  for (const x of ["椰子相机卖打开就拍的实时全妆", "Msats让手表自动记组", "把菜谱视频变成购物清单", "搜家人定位的人都很急，新App靠这份急收周费", "新手学吉他先买谱"]) assert.ok(!SAME_START.test(x), x);
});
