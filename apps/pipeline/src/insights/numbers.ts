const NUM_RE = /(\d[\d,]*(?:\.\d+)?)\s*(万|%)?/g;
/** 「¥48.00」和「48 元」是同一个数：去掉千分位和小数末尾的 0 */
const norm = (s: string) => s.replace(/,/g, "").replace(/\.0+$/, "").replace(/(\.\d*?)0+$/, "$1");

/**
 * 正文里输入中没有的数字。按输入里的写法逐个比（app_id 这类长数字是一个整体，不会被拆开碰巧对上）；
 * 个位整数（几个 App、几国、前 3 名）和「近 7、14、30、90 天」不查；百分比只和输入里的百分比比；「17.2 万」按万换算后差 5% 以内算对上；
 * 约数按写法给范围：「约 3000」差 10% 以内，「7000 多」在 7000 到 8000 之间（按末尾的 0 定），「不到 3500」比它小 20% 以内。
 */
export function unknownNumbers(texts: string[], input: string): string[] {
  const tokens = new Set((input.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map(norm)), values = [...tokens].map(Number);
  const pcts = new Set([...input.matchAll(/(\d+(?:\.\d+)?)\s*%/g)].map((m) => m[1]!));
  const out = new Set<string>();
  for (const t of texts) for (const m of t.matchAll(NUM_RE)) {
    const raw = norm(m[1]!), v = Number(raw), unit = m[2], before = t.slice(0, m.index), after = t.slice(m.index + m[0].length);
    if (Number.isInteger(v) && v < 10 && !unit) continue;
    if (/^\s*天/.test(after) && [7, 14, 30, 90].includes(v)) continue;
    if (unit === "%") { if (!pcts.has(raw)) out.add(m[0].trim()); continue; }
    if (tokens.has(raw)) continue;
    const wan = unit === "万", scale = wan ? 10_000 : 1, step = wan ? 1 : 10 ** (raw.match(/0+$/)?.[0].length ?? 0);
    const fits = (y: number) => (wan && Math.abs(y - v) <= v * 0.05)
      || (v >= 100 || wan) && (/约\s*$/.test(before) ? Math.abs(y - v) <= v * 0.1 : /^\s*多/.test(after) ? y >= v && y < v + step : /不到\s*$/.test(before) && y < v && y >= v * 0.8);
    if (!values.some((x) => fits(x / scale))) out.add(m[0].trim());
  }
  return [...out];
}
