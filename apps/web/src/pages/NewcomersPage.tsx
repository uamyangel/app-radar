import { useMemo, useState } from "react";
import { ladder, PERIOD_ZH, type Period } from "@app-radar/shared/price";
import type { Newcomer, NewcomersResp } from "../../functions/_lib/types.ts";
import { AppIcon, ErrorBox } from "../components/bits.tsx";
import { useApi } from "../lib/api.ts";
import { ageOf, daysOf, CC_ZH, fmtUsd, shortName } from "../lib/money.ts";
import { onLinkClick, useScrollRestore, useTitle } from "../lib/router.ts";
import { baitText } from "../market/AgeChart.tsx";
import { ScopeTabs, scopeOf, Shots, Spark, Trend } from "../market/bits.tsx";

const PAGE = 24;
type When = "week" | "m1" | "m3" | "all" | "bait";
const WHEN: { key: When; text: string }[] = [{ key: "all", text: "全部" }, { key: "week", text: "这周第一次上榜" }, { key: "m1", text: "上架一个月内" }, { key: "m3", text: "三个月内" }, { key: "bait", text: "差评骂扣费的" }];

export function priceLine(iap: Newcomer["iap"], price: number | null): string {
  const l = ladder(iap);
  const parts = (["week", "month", "year", "lifetime"] as Period[]).filter((p) => l[p]).map((p) => `${PERIOD_ZH[p]}${l[p]!.text.replace(/\.00$/, "")}`);
  if (parts.length) return parts.slice(0, 3).join("，");
  if (iap?.length) return `内购${iap[0]!.priceText.replace(/\.00$/, "")}起`;
  return price ? "付费下载" : "";
}

/** 新人：一年内上架、已经在赚钱的小团队 App，看它们长什么样、收多少钱 */
export function NewcomersPage({ search }: { search: string }) {
  const scope = scopeOf(search);
  const res = useApi<NewcomersResp>("/api/newcomers");
  const [when, setWhen] = useState<When>("all");
  const [n, setN] = useState(PAGE);
  useScrollRestore(!!res.data);
  useTitle("新人");
  const asOf = res.data?.asOf ?? null;
  const rows = useMemo(() => {
    if (!asOf) return [];
    const ago = (d: number) => new Date(Date.parse(asOf) - d * 86_400_000).toISOString().slice(0, 10);
    return res.data!.rows.filter((r) => scope === "all" || r.usd[scope])
      .filter((r) => (when === "bait") === !!r.bait)
      .filter((r) => when === "all" || when === "bait" || (when === "week" ? r.firstOn > ago(7) : (r.released ?? "") > ago(when === "m1" ? 31 : 92)))
      .sort((a, b) => (when === "week" ? b.now - a.now : (scope === "all" ? b.usdSum - a.usdSum : b.usd[scope]! - a.usd[scope]!)));
  }, [res.data, scope, when, asOf]);
  return (
    <main className="mx-auto max-w-6xl px-4 pb-20">
      <div className="mt-6 flex flex-wrap items-center justify-between gap-4 sm:mt-10">
        <h1 className="text-[26px] font-semibold tracking-tight sm:text-[34px]">赚到钱的新人</h1>
        <ScopeTabs value={scope} />
      </div>
      <div className="strip mt-3 flex gap-5 text-sm whitespace-nowrap" role="radiogroup" aria-label="时间">
        {WHEN.map((w) => <button key={w.key} role="radio" aria-checked={when === w.key} onClick={() => { setWhen(w.key); setN(PAGE); }} className={`py-1 ${when === w.key ? "font-semibold text-ink" : "text-ink-3 hover:text-ink"}`}>{w.text}</button>)}
      </div>
      {res.error && <div className="mt-4"><ErrorBox msg={res.error} /></div>}
      {!res.data && !res.error && <div className="mt-6 h-96 animate-pulse rounded-xl bg-surface-2" />}
      {res.data && rows.length === 0 && <p className="mt-8 text-ink-3">这个范围里没有。换个时间或国家看看。</p>}
      <ul className="mt-5 grid gap-x-8 gap-y-10 md:grid-cols-2">
        {rows.slice(0, n).map((a) => <Card key={a.id} a={a} asOf={asOf!} />)}
      </ul>
      {rows.length > n && <button onClick={() => setN(n + PAGE * 2)} className="mt-8 h-10 w-full rounded-lg bg-surface-2 text-sm text-ink-2 hover:text-ink">再看{Math.min(PAGE * 2, rows.length - n)}个</button>}
    </main>
  );
}

function Card({ a, asOf }: { a: Newcomer; asOf: string }) {
  const by = (Object.entries(a.usd) as [keyof typeof CC_ZH, number][]).filter(([, v]) => v >= 500).sort((x, y) => y[1] - x[1]);
  const price = priceLine(a.iap, a.price);
  return (
    <li className="min-w-0">
      <div className="flex items-start gap-3">
        <a href={`/app/${a.id}?country=${a.cc}`} onClick={onLinkClick} className="flex min-w-0 flex-1 items-start gap-3">
          <AppIcon url={a.icon} size={52} alt="" />
          <span className="min-w-0">
            <span className="block truncate text-[17px] font-semibold hover:underline">{shortName(a.name)}</span>
            <span className="block truncate text-sm text-ink-2">{a.subtitle ?? a.developer}</span>
            {a.bait && <span className="block truncate text-sm text-ink-2">{baitText(a.bait)}</span>}
            <span className="block truncate text-sm text-ink-3">{[ageOf(a.released, asOf), daysOf(a.days), price].filter(Boolean).join("，")}</span>
          </span>
        </a>
        <span className="tabular shrink-0 text-right">
          <span className="block text-[17px] font-semibold">{fmtUsd(a.usdSum)}</span>
          <span className="block text-sm"><Trend now={a.now} prev={a.prev} /></span>
        </span>
      </div>
      <div className="tabular mt-2 flex items-center justify-between gap-3 text-sm">
        <span className="min-w-0 truncate">
          {a.market && <a href={`/m/${a.market.id}`} onClick={onLinkClick} className="underline decoration-line underline-offset-4 hover:decoration-ink">{a.market.name}</a>}
          <span className="ml-3 text-ink-3">{by.map(([cc, v]) => `${CC_ZH[cc]}${fmtUsd(v)}`).join("，")}</span>
        </span>
        <Spark data={a.spark} />
      </div>
      <div className="mt-3"><Shots urls={a.shots} name={shortName(a.name)} h={210} /></div>
    </li>
  );
}
