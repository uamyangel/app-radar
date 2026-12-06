import type { MetaResp } from "../functions/_lib/types.ts";
import { BackToTop } from "./components/BackToTop.tsx";
import { ErrorBox } from "./components/bits.tsx";
import { FilterBar } from "./components/FilterBar.tsx";
import { useApi } from "./lib/api.ts";
import { useFilters } from "./lib/filters.ts";
import { AppPage } from "./pages/AppPage.tsx";
import { CategoryPage } from "./pages/CategoryPage.tsx";
import { FavoritesPage } from "./pages/FavoritesPage.tsx";
import { LeadsPage } from "./pages/LeadsPage.tsx";
import { EventsPage } from "./pages/EventsPage.tsx";
import { WatchPage } from "./pages/WatchPage.tsx";

export function App() {
  const meta = useApi<MetaResp>("/api/meta");
  const { filters, setFilters, path, search } = useFilters();
  const appMatch = path.match(/^\/app\/(\d+)\/?$/);
  const onLeads = path.startsWith("/leads");
  const onOpps = path.startsWith("/opps");
  const onFavs = path.startsWith("/favorites");
  const onWatch = path.startsWith("/watch");

  if (meta.error) return <div className="mx-auto max-w-xl p-6"><ErrorBox msg={`加载失败：${meta.error}`} /></div>;
  if (!meta.data) return <div className="p-6 text-sm text-ink-3">加载中…</div>;

  return (
    <>
      {/* 详情页不要顶部筛选，空间留给内容；返回和国家在页面自己的第一行 */}
      {!appMatch && (
        <FilterBar meta={meta.data} filters={filters} onChange={setFilters} page={onWatch ? "watch" : onFavs ? "favs" : onOpps ? "opps" : onLeads ? "leads" : "charts"} />
      )}
      {appMatch
        ? <AppPage meta={meta.data} appId={Number(appMatch[1])} country={filters.country} onCountry={(cc) => setFilters({ country: cc })} />
        : onWatch
        ? <WatchPage meta={meta.data} country={filters.country} />
        : onFavs
        ? <FavoritesPage meta={meta.data} country={filters.country} search={search} />
        : onOpps
        ? <EventsPage meta={meta.data} country={filters.country} search={search} />
        : onLeads
          ? <LeadsPage meta={meta.data} country={filters.country} search={search} />
          : <CategoryPage meta={meta.data} filters={filters} setFilters={setFilters} />}
      <BackToTop />
    </>
  );
}
