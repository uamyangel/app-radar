import { useState } from "react";
import type { Feedback } from "../../functions/_lib/types.ts";
import { clearCache, postJson } from "../lib/api.ts";

type Props = {
  /** 写到哪个接口、带哪些主键字段；保存后清掉哪些读接口的缓存 */
  endpoint: string; keys: Record<string, unknown>; invalidate: string[];
  initial: Feedback | null; withNote?: boolean; labels?: [string, string];
};

/** 两个按钮二选一：再点一次同一个按钮撤销 */
export function FeedbackButtons({ endpoint, keys, invalidate, initial, withNote = false, labels = ["有价值", "没价值"] }: Props) {
  const [fb, setFb] = useState<Feedback | null>(initial);
  const [note, setNote] = useState(initial?.note ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (verdict: "up" | "down" | null, noteText = note) => {
    setSaving(true);
    setError(null);
    try {
      const r = await postJson<{ feedback: Feedback | null }>(endpoint, { ...keys, verdict, note: noteText || null });
      setFb(r.feedback);
      for (const p of invalidate) clearCache(p);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  const btn = (active: boolean) => `h-9 rounded-lg border px-3.5 text-sm disabled:opacity-50 ${active ? "border-ink bg-ink text-surface" : "border-line text-ink hover:border-ink-3"}`;

  return (
    <div onClick={(e) => e.preventDefault()} className="inline-flex flex-col gap-1.5">
      <div className="flex items-center gap-1.5">
        <button disabled={saving} className={btn(fb?.verdict === "up")} onClick={() => save(fb?.verdict === "up" ? null : "up")} aria-pressed={fb?.verdict === "up"}>{labels[0]}</button>
        <button disabled={saving} className={btn(fb?.verdict === "down")} onClick={() => save(fb?.verdict === "down" ? null : "down")} aria-pressed={fb?.verdict === "down"}>{labels[1]}</button>
        {error && <span className="text-sm text-down">{error}</span>}
      </div>
      {withNote && fb && (
        <div className="flex items-start gap-1.5">
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="记一句为什么"
            maxLength={500}
            rows={2}
            className="w-72 rounded-lg border border-line bg-surface px-2 py-1 text-sm"
          />
          <button disabled={saving || note === (fb.note ?? "")} className="h-9 rounded-lg border border-line px-2 text-sm text-ink-2 hover:bg-surface-2 disabled:opacity-40" onClick={() => save(fb.verdict, note)}>保存</button>
        </div>
      )}
    </div>
  );
}
