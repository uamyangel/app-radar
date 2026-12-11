import { useState } from "react";

/**
 * 小走势线：一条线、一个国家一行（小倍数，不用图例）。名次越小越靠上；不在榜的日子线断开，不连过去。
 * 悬停显示当天的值；两端直接标出起止值。
 */
export function Sparkline({ points, invert = false, format = String, width = 160, height = 32, label }: {
  points: { date: string; value: number | null }[];
  invert?: boolean;
  format?: (v: number) => string;
  width?: number;
  height?: number;
  label: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const vals = points.map((p) => p.value).filter((v): v is number => v !== null);
  if (vals.length === 0) return null;
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const pad = 4;
  const x = (i: number) => (points.length === 1 ? width / 2 : pad + (i / (points.length - 1)) * (width - pad * 2));
  const y = (v: number) => {
    const t = hi === lo ? 0.5 : (v - lo) / (hi - lo);
    return pad + (invert ? t : 1 - t) * (height - pad * 2);
  };
  // 连续有值的一段画一条，遇到空值断开
  const segs: string[] = [];
  let cur = "";
  points.forEach((p, i) => {
    if (p.value === null) { if (cur) segs.push(cur); cur = ""; return; }
    cur += `${cur ? "L" : "M"}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`;
  });
  if (cur) segs.push(cur);
  const lastIdx = points.map((p) => p.value).lastIndexOf(vals.at(-1)!);
  const h = hover !== null ? points[hover] : null;
  const step = points.length > 1 ? (width - pad * 2) / (points.length - 1) : width;

  return (
    <span className="relative inline-flex items-center">
      <svg width={width} height={height} role="img" aria-label={`${label}：${points.filter((p) => p.value !== null).map((p) => `${p.date.slice(5)} ${format(p.value!)}`).join("，")}`}
        className="overflow-visible" onMouseLeave={() => setHover(null)}>
        {segs.map((d) => <path key={d} d={d} fill="none" stroke="var(--s1)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />)}
        {/* 只有一个点的段画成点，否则看不见 */}
        {points.map((p, i) => p.value !== null && (points[i - 1]?.value ?? null) === null && (points[i + 1]?.value ?? null) === null
          ? <circle key={p.date} cx={x(i)} cy={y(p.value)} r={2.5} fill="var(--s1)" /> : null)}
        <circle cx={x(lastIdx)} cy={y(vals.at(-1)!)} r={3} fill="var(--s1)" stroke="var(--surface)" strokeWidth={2} />
        {h && h.value !== null && <circle cx={x(hover!)} cy={y(h.value)} r={4} fill="var(--s1)" stroke="var(--surface)" strokeWidth={2} />}
        {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={0} y2={height} stroke="var(--line)" strokeWidth={1} />}
        {/* 悬停热区：每天一条，比线宽得多 */}
        {points.map((p, i) => (
          <rect key={p.date} x={x(i) - step / 2} y={0} width={Math.max(step, 6)} height={height} fill="transparent" onMouseEnter={() => setHover(i)} />
        ))}
      </svg>
      {h && (
        <span className="tabular pointer-events-none absolute -top-6 left-0 whitespace-nowrap rounded bg-ink px-1.5 py-0.5 text-[11px] text-surface">
          {h.date.slice(5)} {h.value === null ? "不在榜" : format(h.value)}
        </span>
      )}
    </span>
  );
}
