import type { MetaResp } from "../../functions/_lib/types.ts";
import type { Filters } from "../lib/filters.ts";

type Props = { meta: MetaResp; filters: Filters; onChange: (p: Partial<Filters>) => void; };
const sel = "h-9 rounded-lg border border-line bg-surface px-2 text-sm text-ink focus:outline-2 focus:outline-accent";

/** 榜单页的筛选：国家、品类、榜单、日期 */
export function FilterBar({ meta, filters, onChange }: Props) {
  const groups = [
    { label: "全部", items: meta.genres.filter((g) => g.tier === "all") },
    { label: "核心品类", items: meta.genres.filter((g) => g.tier === "core") },
    { label: "次要品类", items: meta.genres.filter((g) => g.tier === "secondary") },
  ];
  return (
    <div className="mx-auto mt-6 flex max-w-6xl flex-wrap items-center gap-2 px-4 sm:mt-10">
      <Seg label="国家" value={filters.country} items={meta.countries.map((c) => [c.code, c.name])} onChange={(country) => onChange({ country })} />
          <select aria-label="品类" className={sel} value={filters.genre} onChange={(e) => onChange({ genre: Number(e.target.value), quick: "" })}>
            {groups.map((g) => <optgroup key={g.label} label={g.label}>{g.items.map((x) => <option key={x.id} value={x.id}>{x.zh}</option>)}</optgroup>)}
          </select>
          <Seg label="榜单" value={filters.chart} items={meta.charts.map((c) => [c.code, c.name])} onChange={(chart) => onChange({ chart: chart as Filters["chart"], quick: "" })} />
          <select aria-label="日期" className={`${sel} tabular`} value={filters.date ?? ""} onChange={(e) => onChange({ date: e.target.value || null })}>
            <option value="">最新{meta.dates[0] ? `（${meta.dates[0]}）` : ""}</option>
            {meta.dates.slice(1).map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
    </div>
  );
}

export function Seg({ label, value, items, onChange }: { label: string; value: string; items: [string, string][]; onChange: (v: string) => void }) {
  return (
    <div className="inline-flex rounded-lg bg-surface-2 p-0.5 text-sm" role="radiogroup" aria-label={label}>
      {items.map(([k, text]) => (
        <button key={k} role="radio" aria-checked={k === value} onClick={() => onChange(k)}
          className={`h-8 rounded-md px-3 ${k === value ? "bg-surface font-medium text-ink shadow-sm" : "text-ink-2 hover:text-ink"}`}>{text}</button>
      ))}
    </div>
  );
}
