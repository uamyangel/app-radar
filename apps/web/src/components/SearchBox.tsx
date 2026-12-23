import { useEffect, useRef, useState } from "react";
import type { SearchResp } from "../../functions/_lib/types.ts";
import { getJson, qs } from "../lib/api.ts";
import { fmtUsd } from "../lib/money.ts";
import { navigate } from "../lib/router.ts";
import { AppIcon } from "./bits.tsx";

type Hit = { to: string; key: string; name: string; sub: string; usd: number | null; icon: string | null | undefined };

/** 搜赛道，或按名称、开发者搜三国进过榜单的 App */
export function SearchBox() {
  const [q, setQ] = useState("");
  const [res, setRes] = useState<Hit[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const term = q.trim();
    if (!term) { setRes([]); setBusy(false); return; }
    let alive = true;
    setBusy(true); setOpen(true);
    const t = setTimeout(() => {
      getJson<SearchResp>(`/api/search?${qs({ q: term })}`).then(
        (r) => {
          if (!alive) return;
          setRes([...r.markets.map((m): Hit => ({ to: `/m/${m.id}`, key: `m${m.id}`, name: m.name, sub: "赛道", usd: m.usd, icon: undefined })),
            ...r.apps.map((a): Hit => ({ to: `/app/${a.id}?country=${a.cc}`, key: `a${a.id}`, name: a.name, sub: a.about ?? a.developer ?? "", usd: a.usd, icon: a.icon }))]);
          setActive(0); setBusy(false);
        },
        () => { if (alive) { setRes([]); setBusy(false); } },
      );
    }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [q]);

  useEffect(() => {
    const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const go = (h: Hit) => { setOpen(false); setQ(""); navigate(h.to); };

  return (
    <div ref={box} className="relative w-full">
      <input
        type="search"
        value={q}
        placeholder={matchMedia("(min-width: 640px)").matches ? "搜赛道、App、开发者" : "搜索"}
        aria-label="搜赛道、App、开发者"
        onChange={(e) => setQ(e.target.value)}
        onFocus={() => res.length && setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, res.length - 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
          else if (e.key === "Enter" && res[active]) go(res[active]);
          else if (e.key === "Escape") setOpen(false);
        }}
        className="h-9 w-full rounded-lg border border-line bg-surface px-3 text-sm placeholder:text-ink-3 focus:outline-2 focus:outline-accent"
      />
      {open && q.trim() && (
        <ul className="absolute right-0 z-30 mt-1 max-h-[70vh] w-full min-w-80 overflow-auto rounded-xl border border-line bg-surface py-1 shadow-lg" role="listbox">
          {res.length === 0 && <li className="px-3 py-2 text-sm text-ink-3">{busy ? "正在搜…" : "没有找到。App只能搜到进过榜单的"}</li>}
          {res.map((r, i) => (
            <li key={r.key} role="option" aria-selected={i === active}>
              <button onMouseEnter={() => setActive(i)} onClick={() => go(r)}
                className={`flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-sm ${i === active ? "bg-surface-2" : ""}`}>
                {r.icon !== undefined && <AppIcon url={r.icon} size={28} />}
                <span className="min-w-0 flex-1">
                  <span className={`block truncate text-ink ${r.icon === undefined ? "font-semibold" : ""}`}>{r.name}</span>
                  <span className="block truncate text-xs text-ink-3">{r.sub}</span>
                </span>
                {!!r.usd && <span className="tabular shrink-0">{fmtUsd(r.usd)}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
