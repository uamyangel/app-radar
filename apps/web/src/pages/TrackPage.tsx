import type { MetaResp, OppsResp } from "../../functions/_lib/types.ts";
import { Empty, ErrorBox } from "../components/bits.tsx";
import { useApi } from "../lib/api.ts";
import { navigate, useScrollRestore } from "../lib/router.ts";
import { FavoritesPage } from "./FavoritesPage.tsx";
import { OppCardView } from "./OpportunitiesPage.tsx";
import { WatchPage } from "./WatchPage.tsx";

export type TrackTab = "watch" | "apps" | "reviews" | "opps";
const TABS: { key: TrackTab; text: string }[] = [
  { key: "watch", text: "竞品" },
  { key: "opps", text: "有用的机会" },
  { key: "apps", text: "收藏的 App" },
  { key: "reviews", text: "收藏的评论" },
];

/** 跟踪：你在盯的东西放在一页——竞品名单（config.yaml）、标了有用的机会、收藏的 App 和评论 */
export function TrackPage({ meta, country, search }: { meta: MetaResp; country: string; search: string }) {
  const t = new URLSearchParams(search).get("tab");
  const tab: TrackTab = TABS.some((x) => x.key === t) ? (t as TrackTab) : "watch";
  const cls = (active: boolean) => `h-8 rounded-md px-3 text-sm ${active ? "bg-ink text-surface" : "text-ink-2 hover:bg-surface-2"}`;
  return (
    <>
      <div className="mx-auto mt-4 flex max-w-4xl flex-wrap gap-1 px-4" role="tablist" aria-label="跟踪">
        {TABS.map((x) => (
          <button key={x.key} role="tab" aria-selected={tab === x.key} className={cls(tab === x.key)}
            onClick={() => navigate(`/track?tab=${x.key}&country=${country}`, { replace: true })}>{x.text}</button>
        ))}
      </div>
      {tab === "watch" && <WatchPage meta={meta} country={country} />}
      {(tab === "apps" || tab === "reviews") && <FavoritesPage meta={meta} country={country} tab={tab} />}
      {tab === "opps" && <LikedOpps />}
    </>
  );
}

function LikedOpps() {
  const res = useApi<OppsResp>("/api/opportunities?view=liked");
  useScrollRestore(!!res.data);
  return (
    <main className="mx-auto max-w-3xl px-4 pb-16">
      <div className="mt-4 space-y-4">
        {res.error && <ErrorBox msg={res.error} />}
        {!res.data && !res.error && <div className="h-64 animate-pulse rounded-lg bg-surface-2" />}
        {res.data && res.data.rows.length === 0 && <Empty>还没有标为有用的机会。在机会卡片下面点「有用」，就会出现在这里。</Empty>}
        {res.data?.rows.map((r) => <OppCardView key={r.id} r={r} />)}
      </div>
    </main>
  );
}
