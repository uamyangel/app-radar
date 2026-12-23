import { useMemo } from "react";
import type { ChartsResp, MetaResp } from "../../functions/_lib/types.ts";
import { ChartTable } from "../components/ChartTable.tsx";
import { Empty, ErrorBox } from "../components/bits.tsx";
import { qs, useApi } from "../lib/api.ts";
import type { Filters } from "../lib/filters.ts";
import { tagsOf, TAG_INFO } from "../lib/format.ts";
import { useScrollRestore, useTitle } from "../lib/router.ts";

type Props = { meta: MetaResp; filters: Filters; setFilters: (p: Partial<Filters>) => void };

export function CategoryPage({ meta, filters, setFilters }: Props) {
  const { country, genre, chart, date, quick } = filters;
  const charts = useApi<ChartsResp>(`/api/charts?${qs({ country, genre, chart, date })}`);
  // 从详情页后退时，等榜单渲染出来再滚回原来的位置
  useScrollRestore(!!charts.data && !charts.loading);
  useTitle("榜单");

  const rows = useMemo(() => (charts.data?.rows ?? []).map((r) => ({ ...r, tags: tagsOf(r, charts.data!.historyDays) })), [charts.data]);
  const counts = { new: rows.filter((r) => r.tags.isNew).length, surge: rows.filter((r) => r.tags.surge).length, lowhigh: rows.filter((r) => r.tags.lowHigh).length };
  const shown = rows.filter((r) => (quick === "new" ? r.tags.isNew : quick === "surge" ? r.tags.surge : quick === "lowhigh" ? r.tags.lowHigh : true));

  return (
    <main className="mx-auto max-w-6xl px-4 pb-16">
        <div className="strip mt-5 mb-4 flex items-baseline gap-5 text-sm whitespace-nowrap" role="radiogroup" aria-label="快捷筛选">
          <button role="radio" aria-checked={quick === ""} className={quick === "" ? "font-semibold text-ink" : "text-ink-3 hover:text-ink"} onClick={() => setFilters({ quick: "" })}>全部 {rows.length}</button>
          {(["new", "surge", "lowhigh"] as const).map((k) => (
            <button key={k} role="radio" aria-checked={quick === k} title={TAG_INFO[k].hint} className={`tabular ${quick === k ? "font-semibold text-ink" : "text-ink-3 hover:text-ink"}`} onClick={() => setFilters({ quick: quick === k ? "" : k })}>
              {TAG_INFO[k].label} {counts[k]}
            </button>
          ))}
        </div>
        {charts.error && <ErrorBox msg={charts.error} />}
        {charts.loading && !charts.data && <div className="h-96 animate-pulse rounded-lg bg-surface-2" />}
        {charts.data && (charts.data.rows.length === 0
          ? <Empty>{charts.data.date ? "Apple这一天的这个榜单是空的" : "还没有这个榜单的数据"}</Empty>
          : shown.length === 0 ? <Empty>没有符合条件的App</Empty>
          : <ChartTable rows={shown} country={country} historyDays={charts.data.historyDays} />)}
    </main>
  );
}
