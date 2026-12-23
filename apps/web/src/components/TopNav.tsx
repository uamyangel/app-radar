import { onLinkClick } from "../lib/router.ts";
import { SearchBox } from "./SearchBox.tsx";

export type Tab = "markets" | "newcomers" | "track" | "charts" | "none";
const NAV: { tab: Tab; text: string; href: string }[] = [
  { tab: "markets", text: "赛道", href: "/" },
  { tab: "newcomers", text: "新人", href: "/new" },
  { tab: "track", text: "跟踪", href: "/track" },
  { tab: "charts", text: "榜单", href: "/charts" },
];

export function TopNav({ tab }: { tab: Tab }) {
  return (
    <header className="sticky top-0 z-20 border-b border-line bg-surface/95 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center gap-x-3 px-4 py-2 sm:gap-x-5">
        <nav className="-ml-2.5 flex shrink-0 items-center sm:ml-0 sm:gap-1" aria-label="页面">
          {NAV.map((n) => (
            <a key={n.tab} href={n.href} onClick={onLinkClick} aria-current={tab === n.tab ? "page" : undefined}
              className={`rounded-lg px-2.5 py-1.5 text-[15px] sm:px-3 ${tab === n.tab ? "bg-surface-2 font-semibold text-ink" : "text-ink-2 hover:text-ink"}`}>{n.text}</a>
          ))}
        </nav>
        <div className="ml-auto min-w-0 flex-1 sm:w-72 sm:flex-none"><SearchBox /></div>
      </div>
    </header>
  );
}
