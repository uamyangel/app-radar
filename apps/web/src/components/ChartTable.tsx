import type { ChartRow } from "../../functions/_lib/types.ts";
import { fmtCount, type Tags } from "../lib/format.ts";
import { LEAD_INFO } from "../lib/leads.ts";
import { fmtUsd } from "../lib/money.ts";
import { onLinkClick } from "../lib/router.ts";
import { AppIcon, Delta } from "./bits.tsx";

type Row = ChartRow & { tags: Tags };

const COLS = "grid-cols-[2rem_minmax(0,1fr)_auto] gap-x-3 lg:grid-cols-[2.5rem_3rem_3rem_minmax(0,1fr)_12rem_8rem_6rem]";

/** 榜单：名次、比昨天和 7 天前、它在哪个赛道、一个月大约赚多少 */
export function ChartTable({ rows, country, historyDays }: { rows: Row[]; country: string; historyDays: number }) {
  return (
    <div>
      <p className="mb-3 text-sm text-ink-3">名次是当天的；一个月赚多少按最近7天的平均折算，所以两列不完全同序。</p>
      <div className={`${COLS} hidden border-b border-line pb-2 text-right text-sm text-ink-3 lg:grid`}>
        <span /><span>昨天</span><span>7天前</span><span /><span className="text-left">赛道</span><span>评分</span><span>一个月赚</span>
      </div>
      <ol className="tabular divide-y divide-line">
        {rows.map((r) => (
          <li key={r.appId} className={`grid ${COLS} items-center py-2 hover:bg-surface-2`}>
            <span className="text-right text-ink-2">{r.rank}{/* 窄屏放不下两列名次变化，写在名次下面，和昨天比 */}<span className="block text-xs lg:hidden"><Delta now={r.rank} prev={r.prevRank} hasHistory={historyDays > 0} /></span></span>
            <span className="hidden text-right text-sm lg:block"><Delta now={r.rank} prev={r.prevRank} hasHistory={historyDays > 0} /></span>
            <span className="hidden text-right text-sm lg:block"><Delta now={r.rank} prev={r.rank7d} hasHistory={historyDays >= 7} /></span>
            <a href={`/app/${r.appId}?country=${country}`} onClick={onLinkClick} className="flex min-w-0 items-center gap-3 lg:pl-3">
              <AppIcon url={r.iconUrl} size={40} />
              <span className="min-w-0">
                <span className="flex items-center gap-2">
                  <span className="truncate font-medium">{r.name ?? `#${r.appId}`}</span>
                  {r.signalTags?.includes("疑似刷分") && <span title={LEAD_INFO["疑似刷分"]?.desc} className="shrink-0 text-xs text-down">疑似刷分</span>}
                </span>
                <span className="block truncate text-sm text-ink-3">{r.snippet ?? r.developer}</span>
              </span>
            </a>
            <span className="hidden truncate text-sm lg:block">{r.marketId && <a href={`/m/${r.marketId}`} onClick={onLinkClick} className="text-ink-2 underline decoration-line underline-offset-4 hover:text-ink">{r.market}</a>}</span>
            <span className="hidden text-right text-sm text-ink-2 lg:block">{r.ratingCount ? `${r.ratingAvg?.toFixed(1)}星，${fmtCount(r.ratingCount)}` : "–"}</span>
            <span className="text-right font-medium">{r.usd ? fmtUsd(r.usd) : <span className="font-normal text-ink-3">–</span>}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
