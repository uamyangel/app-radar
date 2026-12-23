import { useEffect } from "react";
import type { MetaResp } from "../functions/_lib/types.ts";
import { BackToTop } from "./components/BackToTop.tsx";
import { ErrorBox } from "./components/bits.tsx";
import { FilterBar } from "./components/FilterBar.tsx";
import { TopNav, type Tab } from "./components/TopNav.tsx";
import { useApi } from "./lib/api.ts";
import { useFilters } from "./lib/filters.ts";
import { navigate } from "./lib/router.ts";
import { AppPage } from "./pages/AppPage.tsx";
import { CategoryPage } from "./pages/CategoryPage.tsx";
import { MarketPage } from "./pages/MarketPage.tsx";
import { MarketsPage } from "./pages/MarketsPage.tsx";
import { NewcomersPage } from "./pages/NewcomersPage.tsx";
import { OpportunitiesPage } from "./pages/OpportunitiesPage.tsx";
import { TrackPage } from "./pages/TrackPage.tsx";

/** 改版前的地址：2026-12-11 之前首页是榜单；2026-12-23 之前是「本周 / 机会 / 机制」，机会卡片只留单张的链接 */
function legacyRedirect(path: string, search: string): string | null {
  const p = new URLSearchParams(search);
  if (path === "/" && (p.has("genre") || p.has("chart"))) return `/charts${search}`;
  if (path.startsWith("/watch")) return `/track?tab=watch${p.get("country") ? `&country=${p.get("country")}` : ""}`;
  if (path.startsWith("/favorites")) return `/track?tab=${p.get("tab") === "reviews" ? "reviews" : "apps"}${p.get("country") ? `&country=${p.get("country")}` : ""}`;
  // 其余认不出的地址（旧的 /week、/leads、/mechanisms，或者打错的）回首页
  if (path !== "/" && !/^\/(m|app)\/\d+\/?$/.test(path) && !/^\/(new|track|charts)\/?$/.test(path) && !(path.startsWith("/opps") && p.has("ids"))) return "/";
  return null;
}

const tabOf = (path: string): Tab => (path === "/" || path.startsWith("/m/") ? "markets" : path.startsWith("/new") ? "newcomers" : path.startsWith("/track") ? "track" : path.startsWith("/charts") ? "charts" : "none");

export function App() {
  const meta = useApi<MetaResp>("/api/meta");
  const { filters, setFilters, path, search } = useFilters();
  const appId = path.match(/^\/app\/(\d+)\/?$/)?.[1], marketId = path.match(/^\/m\/(\d+)\/?$/)?.[1];
  const redirect = legacyRedirect(path, search);
  useEffect(() => { if (redirect) navigate(redirect, { replace: true }); }, [redirect]);
  if (redirect) return null;
  const tab = tabOf(path);
  // 赛道和新人两页不等 meta，先出来
  const body = appId || tab === "track" || tab === "charts" || tab === "none"
    ? meta.error ? <div className="mx-auto max-w-xl p-6"><ErrorBox msg={`加载失败：${meta.error}`} /></div>
      : !meta.data ? <div className="p-6 text-sm text-ink-3">加载中…</div>
        : appId ? <AppPage key={appId} meta={meta.data} appId={Number(appId)} country={filters.country} onCountry={(cc) => setFilters({ country: cc })} />
          : tab === "track" ? <TrackPage meta={meta.data} filters={filters} setFilters={setFilters} search={search} />
            : tab === "charts" ? <><FilterBar meta={meta.data} filters={filters} onChange={setFilters} /><CategoryPage meta={meta.data} filters={filters} setFilters={setFilters} /></>
              : <OpportunitiesPage search={search} />
    : marketId ? <MarketPage key={marketId} id={Number(marketId)} search={search} />
      : tab === "newcomers" ? <NewcomersPage search={search} /> : <MarketsPage search={search} />;
  return <><TopNav tab={tab} />{body}<BackToTop /></>;
}
