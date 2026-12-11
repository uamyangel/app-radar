import { watch } from "virtual:app-config";
import { useState } from "react";
import type { DigestApp, DigestOpp, MetaResp, ScoreRow, WeekDigest } from "../../functions/_lib/types.ts";
import { AppIcon, Empty, ErrorBox } from "../components/bits.tsx";
import { qs, useApi } from "../lib/api.ts";
import { navigate, onLinkClick, useScrollRestore } from "../lib/router.ts";

const CC: Record<string, string> = { us: "美", jp: "日", cn: "中" };
const VERDICT: Record<string, string> = { follow: "值得看", watch: "观察", skip: "噪声" };
const KIND: Record<string, string> = { rising: "起量", paid_new: "付费新品" };
const RANGES = [7, 14, 30] as const;
const LAST_VISIT = "app-radar:week-visit";

const oppHref = (ids: number[]) => `/opps?ids=${ids.join(",")}`;
const appHref = (a: DigestApp) => `/app/${a.appId}?country=${a.country}`;
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "–");

/** 上次打开网站的日期（本机记住，打开时读一次再更新）：比它新的条目标「新」 */
const LAST_VISIT_DATE: string | null = (() => {
  try {
    const prev = localStorage.getItem(LAST_VISIT);
    localStorage.setItem(LAST_VISIT, new Date().toISOString().slice(0, 10));
    return prev;
  } catch {
    return null;
  }
})();

/** 本周：最近 7 天值得知道的变化，和每周邮件同一份数据。读完就可以走 */
export function WeekPage({ search }: { meta: MetaResp; search: string }) {
  const d = Number(new URLSearchParams(search).get("days"));
  const days = (RANGES as readonly number[]).includes(d) ? d : 7;
  const w = watch.map((x) => `${x.id}:${x.countries.join(".")}`).join(",");
  const res = useApi<WeekDigest>(`/api/week?${qs({ days: days === 7 ? null : days, watch: w || null })}`);
  const last = LAST_VISIT_DATE;
  useScrollRestore(!!res.data);
  const tab = (active: boolean) => `h-7 rounded-md px-2.5 text-xs ${active ? "bg-ink text-surface" : "text-ink-2 hover:bg-surface-2"}`;
  const isNew = (date: string) => last !== null && date > last;

  if (res.error) return <main className="mx-auto max-w-3xl px-4 pb-16"><div className="mt-4"><ErrorBox msg={res.error} /></div></main>;
  if (!res.data) return <main className="mx-auto max-w-3xl px-4 pb-16"><div className="mt-4 h-64 animate-pulse rounded-lg bg-surface-2" /></main>;
  const x = res.data;
  const follow = x.newOpps.filter((o) => o.verdict === "follow").length;
  const freshLead = x.lead && x.leadWeek && Date.parse(x.to) - Date.parse(x.leadWeek) < 7 * 86_400_000 ? x.lead : null;

  return (
    <main className="mx-auto max-w-3xl px-4 pb-16">
      <div className="mt-5 flex flex-wrap items-baseline justify-between gap-2">
        <div className="tabular text-sm text-ink-3">{x.from.slice(5)} – {x.to.slice(5)}</div>
        <div className="flex gap-1">
          {RANGES.map((n) => <button key={n} className={tab(days === n)} onClick={() => navigate(n === 7 ? "/" : `/?days=${n}`, { replace: true })}>{n} 天</button>)}
        </div>
      </div>
      {freshLead && <p className="mt-2 text-xl font-semibold leading-snug">{freshLead}</p>}

      <Block title="新机会" extra={`值得看 ${follow} · 观察 ${x.newOpps.length - follow}${x.newSkips ? ` · 另有 ${x.newSkips} 个噪声` : ""}`}>
        {x.newOpps.length === 0 ? <Empty>这段时间没有新机会</Empty> : (
          <>
            {/* 值得看：标题、理由、图标都给；观察：一行标题，多了折起来 */}
            <ul className="divide-y divide-line border-y border-line">
              {x.newOpps.filter((o) => o.verdict === "follow").map((o) => (
                <li key={o.id}>
                  <a href={oppHref([o.id])} onClick={onLinkClick} className="block px-1 py-3 hover:bg-surface-2">
                    <div className="flex items-center gap-2 text-xs text-ink-3">
                      <Verdict v={o.verdict} />
                      <span>{o.name} · {o.countries.map((c) => CC[c] ?? c).join("、")} · {o.firstSeen.slice(5)} 发现</span>
                      {isNew(o.firstSeen) && <NewDot />}
                    </div>
                    <div className="mt-1 font-medium leading-snug">{o.title}</div>
                    <div className="mt-1 line-clamp-2 text-sm text-ink-2">{o.reason}</div>
                    {o.apps.length > 0 && <div className="mt-2 flex gap-1.5">{o.apps.map((a) => <AppIcon key={a.appId} url={a.iconUrl} size={28} alt={a.name} />)}</div>}
                  </a>
                </li>
              ))}
            </ul>
            <WatchOpps rows={x.newOpps.filter((o) => o.verdict !== "follow")} isNew={isNew} />
          </>
        )}
      </Block>

      {x.moves.length > 0 && (
        <Block title="走势" extra={`和 ${x.days} 天前比`}>
          <ul className="space-y-2 text-sm">
            {x.moves.map((m) => (
              <li key={`${m.id}-${m.country}`} className="flex gap-2">
                <span className={`tabular shrink-0 ${m.direction === "up" ? "text-up" : "text-down"}`}>{m.direction === "up" ? "▲" : "▼"}</span>
                <div className="min-w-0">
                  <a href={oppHref([m.id])} onClick={onLinkClick} className="font-medium hover:underline">{m.name}</a>
                  <span className="tabular text-ink-2"> {m.text}</span>
                  <div className="truncate text-xs text-ink-3">{m.title}</div>
                </div>
              </li>
            ))}
          </ul>
        </Block>
      )}

      {x.joined.length > 0 && (
        <Block title="已有机会的新成员">
          <ul className="space-y-3">
            {x.joined.map((j) => (
              <li key={j.id} className="text-sm">
                <a href={oppHref([j.id])} onClick={onLinkClick} className="font-medium hover:underline"><Verdict v={j.verdict} /> {j.title}</a>
                <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
                  {j.apps.map((a) => (
                    <a key={`${a.appId}-${a.country}`} href={appHref(a)} onClick={onLinkClick} className="flex items-center gap-1.5 text-ink-2 hover:text-ink">
                      <AppIcon url={a.iconUrl} size={20} />{a.name}<span className="text-xs text-ink-3">{CC[a.country]} · {KIND[a.kind] ?? a.kind} · {a.detectedOn.slice(5)}</span>
                    </a>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </Block>
      )}

      {x.watch.length > 0 && (
        <Block title="竞品">
          <ul className="space-y-1.5 text-sm">
            {x.watch.map((c, i) => (
              <li key={`${c.app.appId}-${c.app.country}-${c.kind}-${i}`} className="flex gap-2">
                <a href={appHref(c.app)} onClick={onLinkClick} className="flex shrink-0 items-center gap-1.5 font-medium hover:underline"><AppIcon url={c.app.iconUrl} size={18} />{c.app.name}</a>
                <span className="shrink-0 text-xs leading-5 text-ink-3">{c.countries.map((x) => CC[x] ?? x).join("")} · {c.at.slice(5)}</span>
                <span className="min-w-0 truncate text-ink-2" title={c.text}>{c.text}</span>
              </li>
            ))}
          </ul>
        </Block>
      )}

      {x.pricing.length > 0 && (
        <Block title="定价和定位变化" extra="机会里的 App">
          <ul className="space-y-1.5 text-sm">
            {x.pricing.map((p) => (
              <li key={`${p.app.appId}-${p.app.country}-${p.seenOn}`}>
                <a href={appHref(p.app)} onClick={onLinkClick} className="inline-flex items-center gap-1.5 font-medium hover:underline"><AppIcon url={p.app.iconUrl} size={18} />{p.app.name}</a>
                <span className="text-xs text-ink-3"> {CC[p.app.country]} · {p.seenOn.slice(5)}</span>
                <div className="pl-6 text-ink-2">{p.texts.join("；")}</div>
              </li>
            ))}
          </ul>
        </Block>
      )}

      <Block title="卡片判得准不准">
        <Scorecard rows={x.scorecard} />
        {x.checks.length > 0 && (
          <ul className="mt-3 space-y-1.5 text-sm">
            {x.checks.map((c) => (
              <li key={`${c.eventId}-${c.day}`} className="flex items-center gap-2">
                <span className={c.held ? "text-up" : "text-down"}>{c.held ? "站住" : "没站住"}</span>
                <a href={appHref(c.app)} onClick={onLinkClick} className="flex items-center gap-1.5 hover:underline"><AppIcon url={c.app.iconUrl} size={18} />{c.app.name}</a>
                <span className="text-xs text-ink-3">{CC[c.app.country]} · 第 {c.day} 天 · 当时判{VERDICT[c.firstVerdict ?? ""] ?? "？"} · {c.detail}</span>
              </li>
            ))}
          </ul>
        )}
      </Block>

      {x.mechanisms.count > 0 && (
        <a href="/mechanisms" onClick={onLinkClick} className="mt-8 block rounded-lg border border-line px-4 py-3 text-sm hover:bg-surface-2">
          机制 {x.mechanisms.count} 条：跨卡片归纳出能搬到别的场景的做法 <span className="text-ink-3">· {x.mechanisms.builtOn?.slice(5)} 整理</span> →
        </a>
      )}
    </main>
  );
}

/** 观察：一行一个，先给 6 个，其余点开 */
function WatchOpps({ rows, isNew }: { rows: DigestOpp[]; isNew: (d: string) => boolean }) {
  const [all, setAll] = useState(false);
  if (rows.length === 0) return null;
  const shown = all ? rows : rows.slice(0, 6);
  return (
    <ul className="mt-2 space-y-1 text-sm">
      {shown.map((o) => (
        <li key={o.id}>
          <a href={oppHref([o.id])} onClick={onLinkClick} className="flex items-baseline gap-2 rounded px-1 py-0.5 hover:bg-surface-2">
            <span className="shrink-0 text-xs text-ink-3">观察 · {o.countries.map((c) => CC[c] ?? c).join("")}</span>
            <span className="min-w-0 truncate text-ink-2" title={o.title}>{o.title}</span>
            {isNew(o.firstSeen) && <NewDot />}
          </a>
        </li>
      ))}
      {rows.length > 6 && (
        <li><button onClick={() => setAll(!all)} className="px-1 text-xs text-accent hover:underline">{all ? "收起" : `其余 ${rows.length - 6} 个`}</button></li>
      )}
    </ul>
  );
}

/** 站住率的差别够不够大，直接写成一句话；样本少于 20 个时不下结论 */
function scoreVerdict(rows: ScoreRow[], key: "live" | "formal"): string | null {
  const rate = (v: string) => {
    const r = rows.find((x) => x.verdict === v);
    const n = r ? r[key] : 0;
    return n >= 20 ? (key === "live" ? r!.liveHeld : r!.formalHeld) / n : null;
  };
  const f = rate("follow"), w = rate("watch"), k = rate("skip");
  if (f === null || w === null) return null;
  const pp = (x: number) => Math.round(x * 100);
  if (f - w >= 0.1 && (k === null || f - k >= 0.1)) return `值得看的站住率比观察高 ${pp(f - w)} 个百分点：卡片的分档有用，先读值得看。`;
  return `值得看和观察的站住率差不多（${pp(f)}% / ${pp(w)}%）${k !== null && k >= f ? `，噪声反而更高（${pp(k)}%，多是大公司和刷量，本来就站得住）` : ""}：分档还没有预测出谁能站住，排先后看走势和同类数量。`;
}

function Scorecard({ rows }: { rows: ScoreRow[] }) {
  const live = rows.reduce((n, r) => n + r.live, 0);
  if (live === 0) return <Empty>事件触发满 7 天后才有数据</Empty>;
  const formal = rows.reduce((n, r) => n + r.formal, 0);
  const say = scoreVerdict(rows, formal >= 60 ? "formal" : "live");
  return (
    <>
      {say && <p className="mb-2 text-[15px] leading-relaxed">{say}</p>}
      <table className="tabular w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-ink-3">
            <th className="py-1 font-normal">第一次上卡片时判为</th>
            <th className="py-1 text-right font-normal">事件</th>
            <th className="py-1 text-right font-normal">今天还站住</th>
            <th className="py-1 text-right font-normal">第 30 天复核</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line border-y border-line">
          {rows.map((r) => (
            <tr key={r.verdict}>
              <td className="py-1.5"><Verdict v={r.verdict} /></td>
              <td className="py-1.5 text-right text-ink-2">{r.events}</td>
              <td className="py-1.5 text-right">{pct(r.liveHeld, r.live)} <span className="text-xs text-ink-3">{r.liveHeld}/{r.live}</span></td>
              <td className="py-1.5 text-right">{r.formal ? <>{pct(r.formalHeld, r.formal)} <span className="text-xs text-ink-3">{r.formalHeld}/{r.formal}</span></> : <span className="text-ink-3">12-28 起</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1.5 text-xs text-ink-3">站住：起量的触发以来日均评分不低于触发时的一半；付费新品还在付费榜前 25 或畅销榜前 100。</p>
    </>
  );
}

function Verdict({ v }: { v: string }) {
  const cls = v === "follow" ? "bg-ink text-surface" : v === "watch" ? "border border-line text-ink-2" : "text-ink-3";
  return <span className={`inline-block rounded px-1.5 py-px text-[11px] leading-4 ${cls}`}>{VERDICT[v] ?? v}</span>;
}

function NewDot() {
  return <span className="rounded-full bg-accent px-1.5 text-[10px] leading-4 text-surface">新</span>;
}

function Block({ title, extra, children }: { title: string; extra?: string; children: React.ReactNode }) {
  return (
    <section className="mt-8">
      <div className="mb-2 flex flex-wrap items-baseline gap-x-2">
        <h2 className="text-base font-semibold">{title}</h2>
        {extra && <span className="text-xs text-ink-3">{extra}</span>}
      </div>
      {children}
    </section>
  );
}
