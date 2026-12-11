import { useEffect } from "react";
import type { MetaResp } from "../functions/_lib/types.ts";
import { BackToTop } from "./components/BackToTop.tsx";
import { ErrorBox } from "./components/bits.tsx";
import { FilterBar, type Page } from "./components/FilterBar.tsx";
import { useApi } from "./lib/api.ts";
import { useFilters } from "./lib/filters.ts";
import { navigate } from "./lib/router.ts";
import { AppPage } from "./pages/AppPage.tsx";
import { CategoryPage } from "./pages/CategoryPage.tsx";
import { MechanismsPage } from "./pages/MechanismsPage.tsx";
import { OpportunitiesPage } from "./pages/OpportunitiesPage.tsx";
import { TrackPage } from "./pages/TrackPage.tsx";
import { WeekPage } from "./pages/WeekPage.tsx";

/** 2026-12-11 改版前的地址：首页是榜单，竞品、收藏、线索各一页 */
function legacyRedirect(path: string, search: string): string | null {
  const p = new URLSearchParams(search);
  if (path === "/" && (p.has("genre") || p.has("chart"))) return `/charts${search}`;
  if (path.startsWith("/watch")) return `/track?tab=watch${p.get("country") ? `&country=${p.get("country")}` : ""}`;
  if (path.startsWith("/favorites")) return `/track?tab=${p.get("tab") === "reviews" ? "reviews" : "apps"}${p.get("country") ? `&country=${p.get("country")}` : ""}`;
  if (path.startsWith("/leads")) return "/opps";
  return null;
}

function pageOf(path: string): Page {
  if (path.startsWith("/charts")) return "charts";
  if (path.startsWith("/opps")) return "opps";
  if (path.startsWith("/mechanisms")) return "mechanisms";
  if (path.startsWith("/track")) return "track";
  return "week";
}

export function App() {
  const meta = useApi<MetaResp>("/api/meta");
  const { filters, setFilters, path, search } = useFilters();
  const appMatch = path.match(/^\/app\/(\d+)\/?$/);
  const redirect = legacyRedirect(path, search);
  useEffect(() => { if (redirect) navigate(redirect, { replace: true }); }, [redirect]);

  if (meta.error) return <div className="mx-auto max-w-xl p-6"><ErrorBox msg={`加载失败：${meta.error}`} /></div>;
  if (!meta.data || redirect) return <div className="p-6 text-sm text-ink-3">加载中…</div>;
  const page = pageOf(path);

  return (
    <>
      {/* 详情页不要顶部导航，空间留给内容；返回和国家在页面自己的第一行 */}
      {!appMatch && <FilterBar meta={meta.data} filters={filters} onChange={setFilters} page={page} search={search} />}
      {appMatch
        ? <AppPage meta={meta.data} appId={Number(appMatch[1])} country={filters.country} onCountry={(cc) => setFilters({ country: cc })} />
        : page === "charts" ? <CategoryPage meta={meta.data} filters={filters} setFilters={setFilters} />
        : page === "opps" ? <OpportunitiesPage meta={meta.data} search={search} />
        : page === "mechanisms" ? <MechanismsPage meta={meta.data} />
        : page === "track" ? <TrackPage meta={meta.data} country={filters.country} search={search} />
        : <WeekPage meta={meta.data} search={search} />}
      <BackToTop />
    </>
  );
}
