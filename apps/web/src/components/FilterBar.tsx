import type { MetaResp } from "../../functions/_lib/types.ts";
import type { Filters } from "../lib/filters.ts";
import { onLinkClick } from "../lib/router.ts";
import { filtersToSearch } from "../lib/filters.ts";
import { SearchBox } from "./SearchBox.tsx";

export type Page = "week" | "opps" | "mechanisms" | "track" | "charts";
type Props = { meta: MetaResp; filters: Filters; onChange: (p: Partial<Filters>) => void; page: Page; search: string };

/** 按做事的顺序排：先看这周变了什么，再看机会和机制，跟踪你盯着的，榜单是查原始数据的工具 */
const NAV: { page: Page; text: string; href: (f: Filters) => string }[] = [
  { page: "week", text: "本周", href: () => "/" },
  { page: "opps", text: "机会", href: () => "/opps" },
  { page: "mechanisms", text: "机制", href: () => "/mechanisms" },
  { page: "track", text: "跟踪", href: (f) => `/track?country=${f.country}` },
  { page: "charts", text: "榜单", href: (f) => `/charts${filtersToSearch({ ...f, date: null, quick: "" })}` },
];

const sel = "h-8 rounded-md border border-line bg-surface px-2 text-sm text-ink focus:outline-2 focus:outline-accent";

export function FilterBar({ meta, filters, onChange, page, search }: Props) {
  const groups = [
    { label: "全部", items: meta.genres.filter((g) => g.tier === "all") },
    { label: "核心品类", items: meta.genres.filter((g) => g.tier === "core") },
    { label: "次要品类", items: meta.genres.filter((g) => g.tier === "secondary") },
  ];
  return (
    <header className="sticky top-0 z-20 border-b border-line bg-surface/95 backdrop-blur">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2 px-4 py-2">
        <a href="/" onClick={onLinkClick} className="mr-1 font-semibold tracking-tight text-ink">
          App Radar
        </a>
        <nav className="mr-2 flex gap-1 text-sm" aria-label="页面">
          {NAV.map((n) => (
            <a key={n.page} href={n.href(filters)} onClick={onLinkClick} aria-current={page === n.page ? "page" : undefined}
              className={`rounded px-2 py-1 ${page === n.page ? "bg-surface-2 text-ink" : "text-ink-2 hover:text-ink"}`}>{n.text}</a>
          ))}
        </nav>
        {/* 国家/地区：只有按国家看的页面才有（榜单、竞品、收藏）；本周、机会、机制都跨国家 */}
        {(page === "charts" || (page === "track" && new URLSearchParams(search).get("tab") !== "opps")) && <div className="flex overflow-hidden rounded-md border border-line" role="radiogroup" aria-label="国家/地区">
          {meta.countries.map((c) => (
            <button
              key={c.code}
              role="radio"
              aria-checked={filters.country === c.code}
              onClick={() => onChange({ country: c.code })}
              className={`h-8 px-3 text-sm ${filters.country === c.code ? "bg-ink text-surface" : "text-ink-2 hover:bg-surface-2"}`}
            >
              {c.name}
            </button>
          ))}
        </div>}
        {page === "charts" && <>
        <select aria-label="品类" className={sel} value={filters.genre} onChange={(e) => onChange({ genre: Number(e.target.value), quick: "" })}>
          {groups.map((g) => (
            <optgroup key={g.label} label={g.label}>
              {g.items.map((x) => <option key={x.id} value={x.id}>{x.zh}</option>)}
            </optgroup>
          ))}
        </select>
        <div className="flex overflow-hidden rounded-md border border-line" role="radiogroup" aria-label="榜单">
          {meta.charts.map((c) => (
            <button
              key={c.code}
              role="radio"
              aria-checked={filters.chart === c.code}
              onClick={() => onChange({ chart: c.code, quick: "" })}
              className={`h-8 px-3 text-sm ${filters.chart === c.code ? "bg-ink text-surface" : "text-ink-2 hover:bg-surface-2"}`}
            >
              {c.name}
            </button>
          ))}
        </div>
        <select aria-label="日期" className={`${sel} tabular`} value={filters.date ?? ""} onChange={(e) => onChange({ date: e.target.value || null })}>
          <option value="">最新{meta.dates[0] ? `（${meta.dates[0]}）` : ""}</option>
          {meta.dates.slice(1).map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
        </>}
        <div className="w-full sm:ml-auto sm:w-auto">
          <SearchBox country={filters.country} />
        </div>
      </div>
    </header>
  );
}
