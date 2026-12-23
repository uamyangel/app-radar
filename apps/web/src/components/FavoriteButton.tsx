import { useEffect, useState } from "react";
import type { Favorite, FavoriteResp } from "../../functions/_lib/types.ts";
import { clearCache, postJson, useApi } from "../lib/api.ts";

/** 收藏这个 App；收藏后可以写一句为什么收藏，以后回看时知道当初看中它什么 */
export function FavoriteButton({ appId, country }: { appId: number; country: string }) {
  const res = useApi<FavoriteResp>(`/api/favorites/${appId}`);
  const [fav, setFav] = useState<Favorite | null>(null);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!res.data) return;
    setFav(res.data.favorite);
    setNote(res.data.favorite?.note ?? "");
  }, [res.data]);

  const save = async (starred: boolean, noteText = note) => {
    setSaving(true);
    setError(null);
    try {
      const r = await postJson<FavoriteResp>("/api/favorites", { appId, country, starred, note: noteText || null });
      setFav(r.favorite);
      if (!r.favorite) setNote("");
      clearCache("/api/favorites");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  if (res.error) return <span className="text-xs text-down">收藏状态加载失败</span>;
  const on = !!fav;
  return (
    <div className={on ? "flex w-full flex-wrap items-center gap-2" : ""}>
      <div className="flex items-center gap-2">
        <button
          disabled={saving || res.loading}
          onClick={() => save(!on)}
          aria-pressed={on}
          className={`h-9 rounded-lg border px-3.5 text-sm disabled:opacity-50 ${on ? "border-ink bg-ink text-surface" : "border-line text-ink hover:border-ink-3"}`}
        >
          {on ? "已收藏" : "收藏"}
        </button>
        {error && <span className="text-xs text-down">{error}</span>}
      </div>
      {on && <input value={note} onChange={(e) => setNote(e.target.value)} onBlur={() => { if (note.trim() !== (fav.note ?? "")) void save(true, note.trim()); }}
        onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} placeholder="记一句为什么" aria-label="备注" maxLength={500}
        className="h-9 w-full rounded-lg border border-line bg-surface px-3 text-sm placeholder:text-ink-3 sm:w-80" />}
    </div>
  );
}
