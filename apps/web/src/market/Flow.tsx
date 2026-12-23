import { LineChart } from "../components/LineChart.tsx";
import { fmtUsd } from "../lib/money.ts";

const fmt = (v: number) => (v ? fmtUsd(v) : "0");
/** 每天折成的月收入：整个赛道和新人各一张，各用各的刻度（新人常常只占百分之几，画在一张图上就是一条贴底的线）。没有新人在榜的日子断开 */
export function Flow({ days, usd, newUsd, height = 150 }: { days: string[]; usd: number[]; newUsd: (number | null)[]; height?: number }) {
  if (days.length < 2) return null;
  const range: [string, string] = [days[0]!, days.at(-1)!];
  const one = (title: string, color: string, vs: (number | null)[]) => {
    const points = vs.flatMap((v, i) => (v === null ? [] : [{ date: days[i]!, value: v }]));
    return points.length > 0 && (
      <figure className="min-w-0">
        <figcaption className="text-sm text-ink-2">{title}</figcaption>
        <LineChart height={height} range={range} yDomain={[0, Math.max(...points.map((p) => p.value), 1000) * 1.12]} format={fmt} series={[{ key: title, label: title, color, points }]} />
      </figure>
    );
  };
  return <div className="grid gap-x-8 gap-y-4 sm:grid-cols-2">{one("整个赛道", "var(--ink-2)", usd)}{one("新人", "var(--new)", newUsd)}</div>;
}
