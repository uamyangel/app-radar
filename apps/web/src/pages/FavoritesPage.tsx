import type { FavoriteReviewRow, FavoriteRow, FavoritesResp } from "../../functions/_lib/types.ts";
import { AppIcon, ErrorBox } from "../components/bits.tsx";
import { langOf, starText } from "../components/Reviews.tsx";
import { ReviewStar } from "../components/ReviewStar.tsx";
import { useApi } from "../lib/api.ts";
import { fmtUsd } from "../lib/money.ts";
import { onLinkClick, useScrollRestore } from "../lib/router.ts";
import { Trend } from "../market/bits.tsx";

/** 收藏的 App 和评论，最近收藏的在前 */
export function FavoritesPage({ tab }: { tab: "apps" | "reviews" }) {
  const res = useApi<FavoritesResp>("/api/favorites");
  useScrollRestore(!!res.data);
  return (
    <main className="mx-auto max-w-6xl px-4 pb-20">
      {res.error ? <div className="mt-6"><ErrorBox msg={res.error} /></div>
        : !res.data ? <div className="mt-6 h-32 animate-pulse rounded-xl bg-surface-2" />
        : tab === "reviews"
          ? res.data.reviews.length ? <ul className="mt-4 max-w-3xl divide-y divide-line">{res.data.reviews.map((r) => <ReviewItem key={r.reviewId} r={r} />)}</ul> : <p className="mt-8 text-ink-3">还没有收藏评论。App页面里每条评论右边有「收藏」。</p>
          : res.data.rows.length ? <ul className="mt-4 divide-y divide-line">{res.data.rows.map((r) => <AppItem key={r.appId} r={r} />)}</ul> : <p className="mt-8 text-ink-3">还没有收藏App。打开一个App，点「收藏」。</p>}
    </main>
  );
}

function AppItem({ r }: { r: FavoriteRow }) {
  return (
    <li>
      <a href={`/app/${r.appId}?country=${r.country}`} onClick={onLinkClick} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-4 py-3.5 hover:bg-surface-2">
        <AppIcon url={r.iconUrl} size={52} />
        <span className="min-w-0">
          <span className="block truncate text-[17px] font-semibold">{r.name ?? r.appId}</span>
          <span className="block truncate text-sm text-ink-2">{[r.market?.name, r.subtitle].filter(Boolean).join("，")}</span>
          {r.note && <span className="mt-1 block text-sm">{r.note}</span>}
        </span>
        <span className="tabular text-right">
          {r.usd ? <><span className="block text-[17px] font-semibold">{fmtUsd(r.usd)}</span><span className="block text-sm"><Trend now={r.usd} prev={r.prev} week={r.week} /></span></> : <span className="text-sm text-ink-3">{r.last ? `${r.last.slice(5)}以后不在榜` : "没上过畅销榜"}</span>}
        </span>
      </a>
    </li>
  );
}

function ReviewItem({ r }: { r: FavoriteReviewRow }) {
  return (
    <li className="py-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-3">
        <a href={`/app/${r.appId}?country=${r.country}`} onClick={onLinkClick} className="flex items-center gap-2 font-medium text-ink hover:underline"><AppIcon url={r.iconUrl} size={22} />{r.appName ?? r.appId}</a>
        <span className="text-ink">{starText(r.rating)}</span>
        <span className="tabular">{r.reviewedAt.slice(0, 10)}</span>
      </div>
      <div lang={langOf(r.lang)} className="mt-1.5">{r.title && <div className="font-medium">{r.title}</div>}<p className="whitespace-pre-line text-ink-2">{r.content}</p></div>
      <div className="mt-2"><ReviewStar reviewId={r.reviewId} /></div>
    </li>
  );
}
