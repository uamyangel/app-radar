import { useEffect, useState } from "react";
import type { Review, ReviewsResp } from "../../functions/_lib/types.ts";
import { getJson, qs } from "../lib/api.ts";
import { ErrorBox } from "./bits.tsx";
import { ReviewStar } from "./ReviewStar.tsx";

type Props = { appId: number; country: string; counts: Record<string, number> };
export const starText = (n: number) => <span className="shrink-0 tracking-tight" aria-label={`${n}星`}>{"★".repeat(n)}<span className="text-mute">{"★".repeat(5 - n)}</span></span>;
export const langOf = (l: string | null) => (l === "zh" ? "zh" : l === "ja" ? "ja" : undefined);

/** 评论原文，低分在前；按星级筛、搜字。不翻译：中文标 lang="zh"，让沉浸式翻译跳过 */
export function Reviews({ appId, country, counts }: Props) {
  const [rating, setRating] = useState<number | null>(null);
  const [sort, setSort] = useState<"low" | "recent">("low");
  const [typed, setTyped] = useState("");
  const [text, setText] = useState("");
  const [items, setItems] = useState<Review[]>([]);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { const t = setTimeout(() => setText(typed.trim()), 300); return () => clearTimeout(t); }, [typed]);
  // 条件变化时从第一页重新加载
  useEffect(() => { setItems([]); setPage(0); }, [appId, country, rating, sort, text]);
  useEffect(() => {
    let alive = true;
    setLoading(true); setError(null);
    getJson<ReviewsResp>(`/api/apps/${appId}/reviews?${qs({ country, rating, sort, page, text: text || null })}`).then(
      (r) => { if (!alive) return; setItems((xs) => (page === 0 ? r.reviews : [...xs, ...r.reviews])); setHasMore(r.hasMore); setLoading(false); },
      (e: Error) => { if (!alive) return; setError(e.message); setLoading(false); },
    );
    return () => { alive = false; };
  }, [appId, country, rating, sort, page, text]);

  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  if (!total) return <p className="text-ink-3">还没有采到评论。</p>;
  const max = Math.max(...Object.values(counts));
  return (
    <div>
      <div className="flex flex-wrap items-end gap-x-10 gap-y-4">
        {/* 每个星级的条数就是筛选按钮 */}
        <div className="w-full max-w-72" role="radiogroup" aria-label="星级">
          {[5, 4, 3, 2, 1].map((r) => {
            const n = counts[String(r)] ?? 0, on = rating === r;
            return (
              <button key={r} role="radio" aria-checked={on} disabled={!n} onClick={() => setRating(on ? null : r)} className={`grid h-6 w-full grid-cols-[2rem_1fr_3rem] items-center gap-2 text-left text-sm disabled:opacity-40 ${rating !== null && !on ? "text-ink-3" : "text-ink"}`}>
                <span className="tabular">{r}星</span>
                <span className="h-2 overflow-hidden rounded-full bg-surface-2"><span className={`block h-full rounded-full ${on || rating === null ? "bg-ink-3" : "bg-mute"}`} style={{ width: `${(100 * n) / max}%` }} /></span>
                <span className="tabular text-right">{n.toLocaleString("en-US")}</span>
              </button>
            );
          })}
        </div>
        <div className="flex min-w-0 flex-1 basis-64 flex-wrap items-center gap-x-4 gap-y-2 text-sm">
          <input type="search" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="搜评论里的字" aria-label="搜评论里的字" maxLength={60}
            className="h-9 min-w-0 flex-1 basis-40 rounded-lg border border-line bg-surface px-3 placeholder:text-ink-3 focus:outline-2 focus:outline-accent sm:max-w-64" />
          <div className="flex gap-4" role="radiogroup" aria-label="排序">
            {([["low", "低分在前"], ["recent", "最新在前"]] as const).map(([k, t]) => <button key={k} role="radio" aria-checked={sort === k} onClick={() => setSort(k)} className={sort === k ? "font-semibold" : "text-ink-3 hover:text-ink"}>{t}</button>)}
          </div>
        </div>
      </div>
      {error && <div className="mt-4"><ErrorBox msg={error} /></div>}
      {!loading && !error && items.length === 0 && <p className="mt-6 text-ink-3">没有这样的评论。</p>}
      <ul className="mt-4 divide-y divide-line">
        {items.map((r) => (
          <li key={r.reviewId} className="py-4">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-3">
              <span className="text-ink">{starText(r.rating)}</span>
              <span className="tabular">{r.reviewedAt.slice(0, 10)}</span>
              {r.appVersion && <span className="tabular">{r.appVersion}版</span>}
              <span className="ml-auto"><ReviewStar reviewId={r.reviewId} /></span>
            </div>
            <div lang={langOf(r.lang)} className="mt-1 max-w-3xl">
              {r.title && <div className="font-medium">{r.title}</div>}
              <p className="whitespace-pre-line text-ink-2">{r.content}</p>
            </div>
          </li>
        ))}
      </ul>
      {(hasMore || loading) && <button disabled={loading} onClick={() => setPage((p) => p + 1)} className="mt-2 h-10 w-full rounded-lg bg-surface-2 text-sm text-ink-2 hover:text-ink disabled:opacity-50">{loading ? "加载中…" : "再看20条"}</button>}
    </div>
  );
}
