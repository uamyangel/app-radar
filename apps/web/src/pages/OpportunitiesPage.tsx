import type { OppRow, OppsResp } from "../../functions/_lib/types.ts";
import { AppIcon, ErrorBox } from "../components/bits.tsx";
import { FeedbackButtons } from "../components/FeedbackButtons.tsx";
import { starText } from "../components/Reviews.tsx";
import { qs, useApi } from "../lib/api.ts";
import { shortName } from "../lib/money.ts";
import { goBack, onLinkClick, useScrollRestore } from "../lib/router.ts";
import { Shots } from "../market/bits.tsx";

/** 以前写的机会卡片（2026-12-23 起不再新写）：赛道页链到这里，?ids= 指定看哪几张 */
export function OpportunitiesPage({ search }: { search: string }) {
  const ids = new URLSearchParams(search).get("ids") ?? "", ok = /^\d+(,\d+)*$/.test(ids);
  const res = useApi<OppsResp>(ok ? `/api/opportunities?${qs({ ids })}` : null);
  useScrollRestore(!!res.data && !res.loading);
  return (
    <main className="mx-auto max-w-3xl px-4 pb-20">
      <button onClick={() => goBack("/")} className="mt-4 -ml-1 h-9 rounded-md px-1 text-sm text-ink-2 hover:text-ink">← 返回</button>
      {res.error && <ErrorBox msg={res.error} />}
      {res.loading && !res.data && <div className="mt-6 h-64 animate-pulse rounded-xl bg-surface-2" />}
      {((res.data && res.data.rows.length === 0) || !ok) && <p className="mt-6 text-ink-3">没有这张卡片。</p>}
      {res.data?.rows.map((r) => <OppCardView key={r.id} r={r} />)}
    </main>
  );
}

export function OppCardView({ r }: { r: OppRow }) {
  const c = r.card;
  const parts: [string, React.ReactNode][] = [
    ["钱", c.money],
    ["为什么是现在", c.why_now.length > 0 && <ul className="space-y-1.5">{c.why_now.map((t) => <li key={t}>{t}</li>)}</ul>],
    ["用户还在骂什么", c.complaints],
    ["老大为什么没挡住", c.incumbent_note],
    ["风险", c.risks],
  ];
  return (
    <article className="border-b border-line pt-8 pb-10 last:border-0">
      <h2 className="text-2xl leading-snug font-semibold tracking-tight">{c.title}</h2>
      <p className="mt-2 text-ink-2">{c.verdict_reason}</p>
      <p className="mt-2 text-sm text-ink-3">写于{r.day}，数字都是那天的。{r.market && <a href={`/m/${r.market.id}`} onClick={onLinkClick} className="text-ink underline decoration-line underline-offset-4 hover:decoration-ink">看{r.market.name}现在的样子</a>}</p>
      {r.apps.map((a) => (
        <div key={a.id} className="mt-6">
          <a href={`/app/${a.id}?country=${a.country}`} onClick={onLinkClick} className="mb-2 flex items-center gap-2.5 font-medium hover:underline"><AppIcon url={a.icon} size={32} />{shortName(a.name)}</a>
          <Shots urls={a.shots.slice(0, 6)} h={200} name={a.name} />
        </div>
      ))}
      <div className="mt-8 space-y-5">
        {parts.map(([k, v]) => v && <section key={k}><h3 className="font-semibold">{k}</h3><div className="mt-1 text-ink-2">{v}</div></section>)}
      </div>
      {r.quotes.length > 0 && (
        <details className="mt-6">
          <summary className="cursor-pointer text-sm">评论原话{r.quotes.length}条</summary>
          <ul className="mt-3 space-y-4">
            {r.quotes.map((q) => (
              <li key={q.id}>
                <div className="flex gap-3 text-sm text-ink-3"><span className="text-ink">{starText(q.stars)}</span>{q.app && <span className="truncate">{shortName(q.app)}</span>}<span className="tabular shrink-0">{q.date}</span></div>
                <p className="mt-1 text-ink-2">{q.textZh ?? q.text}</p>
              </li>
            ))}
          </ul>
        </details>
      )}
      <div className="mt-6"><FeedbackButtons endpoint="/api/opportunity-feedback" keys={{ opportunityId: r.id }} invalidate={["/api/opportunities"]} initial={r.feedback} withNote labels={["有用", "没用"]} /></div>
    </article>
  );
}
