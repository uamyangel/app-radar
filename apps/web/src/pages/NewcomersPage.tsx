import { useMemo } from "react";
import { EARN, near, spotOf, steady, whyNot, type Spot } from "@app-radar/shared/markets";
import type { Cc, Newcomer, NewcomersResp } from "../../functions/_lib/types.ts";
import { AppIcon, ErrorBox } from "../components/bits.tsx";
import { useApi } from "../lib/api.ts";
import { ageOf, CC_ZH, chartNote, fmtUsd, starText, thin, whyText } from "../lib/money.ts";
import { onLinkClick, useScrollRestore, useTitle } from "../lib/router.ts";
import { baitText } from "../market/AgeChart.tsx";
import { Phrases, ScopeTabs, scopeOf, setParam, Shots, Spark, Toggle, Trend, type Scope } from "../market/bits.tsx";

const PAGE = 24;
type When = "all" | "week" | "m1" | "m3" | "weak" | "bait";
const WHEN: { key: When; text: string }[] = [{ key: "all", text: "站稳的" }, { key: "week", text: "这周第一次上榜" }, { key: "m1", text: "上架一个月内" }, { key: "m3", text: "上架三个月内" }, { key: "weak", text: "还没站稳的" }, { key: "bait", text: "差评集中骂扣费的" }];
type Item = { a: Newcomer; spot: Spot };

/** 新人：一年内上架、已经在赚钱的小团队 App，看它们长什么样、收多少钱 */
export function NewcomersPage({ search }: { search: string }) {
  const scope = scopeOf(search), q = new URLSearchParams(search);
  const when = WHEN.find((w) => w.key === q.get("when"))?.key ?? "all", n = Math.max(PAGE, Number(q.get("n")) || 0), solo = q.has("solo");
  const res = useApi<NewcomersResp>("/api/newcomers");
  useScrollRestore(!!res.data);
  useTitle("新人");
  const asOf = res.data?.asOf ?? null;
  const rows = useMemo(() => {
    if (!asOf) return [];
    const ago = (d: number) => new Date(Date.parse(asOf) - d * 86_400_000).toISOString().slice(0, 10);
    return res.data!.rows.flatMap((a): Item[] => { const spot = spotOf(a.by, scope); return spot && spot.usd >= EARN && (!a.market || a.market.kind === "consumer") ? [{ a, spot }] : []; })
      .filter(({ a }) => (when === "bait") === !!a.bait)
      .filter(({ a, spot }) => (when !== "all" && when !== "weak") || steady(spot, asOf) === (when === "all"))
      .filter(({ a }) => !solo || a.person)
      .filter(({ a, spot }) => when === "all" || when === "weak" || when === "bait" || (when === "week" ? (scope === "all" ? Object.values(a.by) : [a.by[scope]!]).every((x) => x.first > ago(7)) && near(spot.last, asOf) : (a.released ?? "") > ago(when === "m1" ? 31 : 92)))
      .sort((x, y) => y.spot.usd - x.spot.usd);
  }, [res.data, scope, when, asOf, solo]);
  return (
    <main className="mx-auto max-w-6xl px-4 pb-20">
      <div className="mt-6 flex flex-wrap items-center justify-between gap-4 sm:mt-10">
        <h1 className="text-[26px] font-semibold tracking-tight sm:text-[34px]">赚到钱的新人</h1>
        <span className="flex flex-wrap items-center gap-2"><Toggle on={solo} onClick={() => setParam("solo", solo ? null : "1")}>只看个人开发者</Toggle><ScopeTabs value={scope} /></span>
      </div>
      <div className="strip -mx-4 mt-3 flex gap-5 px-4 text-sm whitespace-nowrap" role="radiogroup" aria-label="看哪些">
        {WHEN.map((w) => <button key={w.key} role="radio" aria-checked={when === w.key} onClick={() => setParam("when", w.key === "all" ? null : w.key)} className={`tabular py-1 ${when === w.key ? "font-semibold text-ink" : "text-ink-3 hover:text-ink"}`}>{w.text}{when === w.key && res.data && ` ${rows.length}`}</button>)}
      </div>
      {res.error && <div className="mt-4"><ErrorBox msg={res.error} /></div>}
      {!res.data && !res.error && <div className="mt-6 h-96 animate-pulse rounded-xl bg-surface-2" />}
      {res.data && rows.length === 0 && <p className="mt-8 text-ink-3">这个范围里没有。换个时间或国家看看。</p>}
      <ul className="mt-5 grid gap-x-8 gap-y-10 md:grid-cols-2">
        {rows.slice(0, n).map((x) => <Card key={x.a.id} {...x} scope={scope} asOf={asOf!} week={when === "week"} />)}
      </ul>
      {rows.length > n && <button onClick={() => setParam("n", String(n + PAGE * 2))} className="mt-8 h-10 w-full rounded-lg bg-surface-2 text-sm text-ink-2 hover:text-ink">再看{Math.min(PAGE * 2, rows.length - n)}个</button>}
    </main>
  );
}

function Card({ a, spot, scope, asOf, week }: Item & { scope: Scope; asOf: string; week: boolean }) {
  const by = (Object.entries(a.by) as [Cc, NonNullable<Newcomer["by"][Cc]>][]).filter(([cc]) => scope === "all" || cc === scope);
  const split = by.filter(([, v]) => v.usd >= 500).sort((x, y) => y[1].usd - x[1].usd);
  const len = by[0]![1].series.length;
  const spark = Array.from({ length: len }, (_, i) => by.reduce((n, [, v]) => n + v.series[i]!, 0)), seen = Array.from({ length: len }, (_, i) => by.some(([, v]) => v.seen[i]));
  const why = whyNot(spot, asOf), first = by.map(([, v]) => v.first).sort()[0]!;
  const note = [week && `${first.slice(5)}第一次上榜`, why === "odd" && whyText(why, spot), chartNote(spot, asOf)].filter(Boolean).join("，");
  return (
    <li className="min-w-0">
      <div className="flex items-start gap-3">
        <a href={`/app/${a.id}?country=${scope === "all" ? a.cc : scope}`} onClick={onLinkClick} className="flex min-w-0 flex-1 items-start gap-3">
          <AppIcon url={a.icon} size={52} alt="" />
          <span className="min-w-0">
            <span className="block truncate text-[17px] font-semibold hover:underline">{a.name}</span>
            <span className="line-clamp-2 text-sm">{a.about ?? a.developer}</span>
          </span>
        </a>
        <span className="tabular shrink-0 text-right">
          <span className={`block text-[17px] font-semibold ${thin(spot.days) ? "text-ink-3" : ""}`}>{fmtUsd(spot.usd)}</span>
          <span className="block text-sm"><Trend now={spot.usd} prev={spot.prev} week={spot.week} days={spot.days} /></span>
        </span>
      </div>
      <div className="tabular mt-2 flex items-end justify-between gap-3 text-sm">
        <span className="min-w-0">
          {a.developer && <span className="block truncate text-ink-3">{a.developer}{a.person && "（个人）"}</span>}
          <span className="block text-ink-3"><Phrases text={[ageOf(a.released, asOf), scope === "all" ? starText(a.stars, a.starsN) : starText(spot.stars, spot.ratings), a.price[scope]].filter(Boolean).join("，")} /></span>
          {(note || a.bait) && <span className="block text-ink-3">{[a.bait && baitText(a.bait), note].filter(Boolean).join("，")}</span>}
          <span className="block truncate">
            {a.market && a.market.kind !== "other" && <a href={`/m/${a.market.id}`} onClick={onLinkClick} className="underline decoration-line underline-offset-4 hover:decoration-ink">{a.market.name}</a>}
            {scope === "all" && <span className="ml-3 text-ink-3">{split.length > 1 ? split.map(([cc, v]) => `${CC_ZH[cc]}${fmtUsd(v.usd)}`).join("，") : split[0] && CC_ZH[split[0][0]]}</span>}
          </span>
        </span>
        <Spark data={spark} seen={seen} />
      </div>
      <div className="mt-3"><Shots urls={a.shots} name={a.name} h={210} small /></div>
    </li>
  );
}
