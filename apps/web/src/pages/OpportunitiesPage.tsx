import { useState } from "react";
import type { EventCheck, MetaResp, OppDaily, OppMarket, OppMember, OppRow, OppsResp, OppVerdict } from "../../functions/_lib/types.ts";
import { AppIcon, Empty, ErrorBox } from "../components/bits.tsx";
import { FeedbackButtons } from "../components/FeedbackButtons.tsx";
import { Lightbox } from "../components/Lightbox.tsx";
import { Sparkline } from "../components/Sparkline.tsx";
import { qs, useApi } from "../lib/api.ts";
import { fmtCount, fmtPrice } from "../lib/format.ts";
import { navigate, onLinkClick, useScrollRestore } from "../lib/router.ts";

type View = "all" | "single" | OppVerdict | "pending" | "nogo";
// 值得看和观察合成一栏按先后分排：复核显示卡片的分档还没跑赢对照组。follow / watch 仍可用地址打开
const VIEWS: View[] = ["all", "single", "skip", "nogo", "pending"];
const VIEW_TEXT: Record<View, string> = { all: "机会", single: "个例", follow: "值得看", watch: "观察", skip: "噪声", nogo: "不做的领域", pending: "待分析" };
const CC: Record<string, string> = { us: "美", jp: "日", cn: "中" };
const CHART: Record<string, string> = { free: "免费", paid: "付费", grossing: "畅销" };
const KIND_TEXT: Record<string, string> = { rising: "起量且赚钱", paid_new: "付费新品" };

/** "6008:paid" + 2 → "付费 #2"；总榜加「总」 */
const place = (chart: string | null, rank: number | null) => {
  if (!chart || !rank) return null;
  const [g, t] = chart.split(":");
  return `${Number(g) === 0 ? "总" : ""}${CHART[t ?? ""] ?? t} #${rank}`;
};
/** Apple CDN 的图片按 URL 里的尺寸返回：{宽}x0w 表示指定宽度、高度按比例 */
const sized = (u: string, w: number) => u.replace(/\/\d+x\d+bb\.(jpg|png)$/, `/${w}x0w.$1`);
const appHref = (appId: number, country: string) => `/app/${appId}?country=${country}`;

/** 机会：同一群用户、同一种产品形态的事件合成一张卡片，跨 App、跨国家。?ids= 只看这几张（本周页、机制页链过来） */
export function OpportunitiesPage({ search }: { meta: MetaResp; search: string }) {
  const p = new URLSearchParams(search);
  const v = p.get("view");
  const only = /^\d+(,\d+)*$/.test(p.get("ids") ?? "") ? p.get("ids") : null;
  const view: View = ([...VIEWS, "follow", "watch"] as string[]).includes(v ?? "") ? (v as View) : "all";
  const res = useApi<OppsResp>(`/api/opportunities?${qs(only ? { ids: only } : { view })}`);
  useScrollRestore(!!res.data && !res.loading);
  const tab = (active: boolean) => `h-8 rounded-md px-3 text-sm ${active ? "bg-ink text-surface" : "text-ink-2 hover:bg-surface-2"}`;

  return (
    <main className="mx-auto max-w-3xl px-4 pb-16">
      <div className="mt-4 flex flex-wrap items-center gap-1">
        {only ? (
          <a href="/opps" onClick={onLinkClick} className="h-8 rounded-md px-1 text-sm leading-8 text-ink-2 hover:text-ink">← 全部机会</a>
        ) : VIEWS.map((x) => ((x === "pending" || x === "nogo") && !res.data?.counts[x] ? null : (
          <button key={x} className={tab(view === x)} onClick={() => navigate(`/opps?${qs({ view: x === "all" ? null : x })}`, { replace: true })}>
            {VIEW_TEXT[x]} <span className="tabular text-xs opacity-70">{res.data?.counts[x] ?? ""}</span>
          </button>
        )))}
      </div>
      <div className="mt-4 space-y-4">
        {res.error && <ErrorBox msg={res.error} />}
        {res.loading && !res.data && <div className="h-64 animate-pulse rounded-lg bg-surface-2" />}
        {view === "single" && !only && <p className="text-sm text-ink-3">只有一个开发者、一个国家的信号。出现第二个开发者或第二个国家时自动移到「机会」。</p>}
        {res.data && res.data.rows.length === 0 && <Empty>这一栏现在是空的</Empty>}
        {res.data?.rows.map((r) => <OppCardView key={r.id} r={r} />)}
      </div>
    </main>
  );
}

export function OppCardView({ r }: { r: OppRow }) {
  const [open, setOpen] = useState<"quotes" | "members" | null>(null);
  const [shot, setShot] = useState<number | null>(null);
  const shots = r.showcase.filter((a) => a.screenshot).map((a) => ({ name: a.name, thumb: sized(a.screenshot!, 400), full: sized(a.screenshot!, 1290) }));
  const c = r.card;
  const toggle = (k: "quotes" | "members") => setOpen(open === k ? null : k);
  const appCount = new Set(r.members.map((m) => m.appId)).size;
  const countries = [...new Set(r.members.map((m) => CC[m.country] ?? m.country))].join("、");

  return (
    <article className="rounded-xl border border-line bg-surface p-5">
      <div className="flex flex-wrap gap-x-1 text-xs text-ink-3">
        <span>{r.name} · {appCount} 个 App · {countries} · 最近 {r.lastDetected}{r.cardAt && ` · 卡片写于 ${r.cardAt.slice(5, 10)}`}</span>
        {r.priority?.score != null && <span className="tabular ml-auto">{r.priority.score} 分</span>}
      </div>
      <h2 className="mt-1 text-lg font-semibold leading-snug">{c?.title ?? r.name}</h2>
      {/* 程序算的依据在前（钱、势头、同类空间），卡片的判断在后 */}
      {r.priority && r.priority.reasons.length > 0 && (
        <ul className="tabular mt-1.5 flex flex-wrap gap-1.5 text-xs">
          {r.priority.reasons.map((x) => <li key={x} className="rounded bg-surface-2 px-1.5 py-0.5 text-ink-2">{x}</li>)}
        </ul>
      )}
      {c && <p className="mt-1.5 text-sm leading-relaxed text-ink-2">{c.verdict_reason}</p>}

      {(r.showcase.length > 0 || r.incumbent) && (
        <div className="mt-4 flex flex-wrap gap-x-5 gap-y-3">
          {r.showcase.map((a) => (
            <a key={a.appId} href={appHref(a.appId, a.country)} onClick={onLinkClick} className="w-28 text-center text-xs leading-snug text-ink-2 hover:text-ink">
              <div className="flex justify-center"><AppIcon url={a.iconUrl} size={52} alt={a.name} /></div>
              <div className="mt-1.5 truncate text-[13px] font-medium text-ink">{a.name}</div>
              <div className="tabular">{fmtPrice(a.price, a.currency)}</div>
              {/* 今天的最好品类名次，和依据里「今天」同一天 */}
              <div className="tabular">{a.places.map((p) => [CC[p.country], place(p.chart, p.rank)].filter(Boolean).join("")).join(" · ")}{a.places.some((p) => p.rank) ? " · 今天" : " · 今天不在榜"}</div>
            </a>
          ))}
          {r.incumbent && (
            <a href={appHref(r.incumbent.appId, r.incumbent.country)} onClick={onLinkClick} className="w-28 text-center text-xs leading-snug text-ink-3 opacity-70 hover:opacity-100">
              <div className="flex justify-center"><AppIcon url={r.incumbent.iconUrl} size={52} alt={r.incumbent.name} /></div>
              <div className="mt-1.5 truncate text-[13px] font-medium text-ink-2">{r.incumbent.name}</div>
              <div>老大 · {CC[r.incumbent.country] ?? r.incumbent.country} · {fmtPrice(r.incumbent.price, r.incumbent.currency)}</div>
              <div className="tabular">{[r.incumbent.releasedYear, r.incumbent.ratingCount !== null ? `${fmtCount(r.incumbent.ratingCount)} 评分` : null].filter(Boolean).join(" · ")}</div>
            </a>
          )}
        </div>
      )}

      {shots.length > 0 && (
        <div className="-mx-1 mt-4 flex gap-2 overflow-x-auto px-1 pb-1">
          {shots.map((im, i) => (
            <a
              key={im.full}
              href={im.full}
              target="_blank"
              rel="noreferrer"
              onClick={(e) => {
                if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                e.preventDefault();
                setShot(i);
              }}
              className="shrink-0 cursor-zoom-in"
            >
              <img src={im.thumb} alt={im.name} loading="lazy" className="h-52 rounded-lg border border-line" />
            </a>
          ))}
        </div>
      )}
      {shot !== null && <Lightbox images={shots} start={shot} onClose={() => setShot(null)} />}

      {c && c.verdict !== "skip" && <DataBlock r={r} />}

      {c && c.verdict !== "skip" && (
        <div className="mt-4 space-y-3 text-[15px] leading-relaxed">
          <Part k="钱">{c.money}</Part>
          {c.why_now.length > 0 && (
            <Part k="为什么是现在">
              <ol className="list-decimal space-y-1 pl-5">
                {c.why_now.map((t) => <li key={t} className={t.startsWith("背景") ? "text-ink-3" : ""}>{t}</li>)}
              </ol>
            </Part>
          )}
          <Part k="用户还在骂什么">{c.complaints}</Part>
          <Part k="老大为什么没挡住">{c.incumbent_note}</Part>
          <Part k="风险">{c.risks}</Part>
          <Part k="接下来看">{c.next}</Part>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-start gap-3 border-t border-line pt-3">
        {c && <FeedbackButtons endpoint="/api/opportunity-feedback" keys={{ opportunityId: r.id }} invalidate={["/api/opportunities"]} initial={r.feedback} withNote labels={["有用", "没用"]} />}
        {r.quotes.length > 0 && <Toggle on={open === "quotes"} onClick={() => toggle("quotes")}>评论原话 {r.quotes.length}</Toggle>}
        <Toggle on={open === "members"} onClick={() => toggle("members")}>{r.members.length} 个事件</Toggle>
      </div>

      {open === "quotes" && (
        <ul className="mt-2 space-y-2 text-sm">
          {r.quotes.map((q) => (
            <li key={q.id} className="rounded bg-surface-2/60 p-2">
              <div className="text-xs text-ink-3">{"★".repeat(q.stars)} · {q.date}{q.app ? ` · ${q.app}` : ""}</div>
              <div className="mt-0.5">{q.text}</div>
              {q.textZh && <div className="mt-0.5 text-ink-3">{q.textZh}</div>}
            </li>
          ))}
        </ul>
      )}
      {open === "members" && <ul className="mt-2 divide-y divide-line text-sm">{r.members.map((m) => <MemberLine key={m.id} m={m} />)}</ul>}
    </article>
  );
}

function Part({ k, children }: { k: string; children: React.ReactNode }) {
  if (!children) return null;
  return (
    <section>
      <h3 className="text-xs font-semibold tracking-wide text-ink-3">{k}</h3>
      <div className="mt-0.5">{children}</div>
    </section>
  );
}

function Toggle({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return <button className="h-7 text-xs text-accent hover:underline" onClick={onClick} aria-expanded={on}>{children}</button>;
}

function MemberLine({ m }: { m: OppMember }) {
  const x = m.latest;
  const paidNew = m.kind === "paid_new";
  const numbers = [
    `上架 ${x.age} 天`,
    `${x.ratings.toLocaleString()} 条评分`,
    !paidNew && x.per_day_7d !== null ? `近 7 天日均 +${x.per_day_7d}` : null,
    x.paid_best ? `付费榜最好 #${x.paid_best}` : null,
    x.grossing_best ? `畅销榜最好 #${x.grossing_best}` : null,
  ].filter(Boolean);
  const checks = Object.entries(m.checks).sort(([a], [b]) => Number(a) - Number(b));
  return (
    <li className="py-2">
      <a href={appHref(m.appId, m.country)} onClick={onLinkClick} className="flex items-center gap-2 hover:underline">
        <AppIcon url={m.iconUrl} size={22} />
        <span className="truncate">{m.name}</span>
        <span className="shrink-0 text-xs text-ink-3">{CC[m.country] ?? m.country} · {KIND_TEXT[m.kind] ?? m.kind} · {m.detectedOn} · {fmtPrice(m.price, m.currency)}</span>
      </a>
      <div className="tabular mt-0.5 flex flex-wrap gap-x-3 pl-[30px] text-xs text-ink-2">
        {numbers.map((t) => <span key={t}>{t}</span>)}
        {checks.map(([d, c]) => <CheckText key={d} days={d} x={c} paidNew={paidNew} />)}
      </div>
    </li>
  );
}

function CheckText({ days, x, paidNew }: { days: string; x: EventCheck; paidNew: boolean }) {
  const ranks = [x.paid_rank ? `付费榜第 ${x.paid_rank}` : null, x.grossing_rank ? `畅销榜第 ${x.grossing_rank}` : null].filter(Boolean).join("、");
  const what = x.dropped ? "已掉出跟踪的榜单"
    : paidNew ? ranks || "不在付费榜和畅销榜上"
    : x.per_day_since !== null ? `触发以来日均 +${x.per_day_since}` : "没有评分数据";
  const verdict = paidNew ? (x.held ? "还站在榜上" : "掉下去了") : x.held ? "还在涨" : "已停涨";
  return <span className={x.held ? "text-up" : "text-down"}>第 {days} 天复核：{what}，{verdict}</span>;
}

/** 程序取的数据（不经过模型）：商店页的定位和收费、近 30 天走势、同类有多少 */
function DataBlock({ r }: { r: OppRow }) {
  const apps = [...r.showcase.map((a) => ({ name: a.name, store: a.store, inc: false })),
    ...(r.incumbent?.store ? [{ name: r.incumbent.name, store: r.incumbent.store, inc: true }] : [])]
    .filter((a) => a.store && (a.store.subtitle || a.store.iap.length));
  const countries = [...new Set(r.daily.map((d) => d.country))].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
  if (!apps.length && !countries.length && !r.markets.length && !r.priority?.scaleText) return null;
  return (
    <div className="mt-4 space-y-3 rounded-lg bg-surface-2/60 p-3 text-sm">
      {apps.length > 0 && (
        <Part k="商店页上怎么说、怎么收">
          <ul className="space-y-1">
            {apps.map((a) => (
              <li key={a.name}>
                <span className="font-medium">{a.name}</span>{a.inc && <span className="text-ink-3">（老大）</span>}
                {a.store!.subtitle && <span className="text-ink-2"> — {a.store!.subtitle}</span>}
                {a.store!.iap.length > 0 && <div className="tabular text-xs text-ink-2" title={a.store!.iap.map((x) => `${x.name} ${x.priceText}`).join("\n")}>{iapLine(a.store!.iap)}</div>}
              </li>
            ))}
          </ul>
        </Part>
      )}
      {countries.length > 0 && (
        <Part k="近 30 天">
          <ul className="space-y-1.5">{countries.map((cc) => <TrendRow key={cc} cc={cc} rows={r.daily.filter((d) => d.country === cc)} />)}</ul>
          {r.priority?.scaleText && <div className="tabular mt-1.5 text-xs text-ink-2">{r.priority.scaleText}</div>}
        </Part>
      )}
      {r.markets.length > 0 && (
        <Part k="同类有多少（商店搜索）">
          <ul className="space-y-1.5">
            {[...r.markets].sort((a, b) => ORDER.indexOf(a.country) - ORDER.indexOf(b.country)).map((m) => <MarketRow key={m.country} m={m} />)}
          </ul>
        </Part>
      )}
    </div>
  );
}

const ORDER = ["us", "jp", "cn"];

/** 内购：同名去重，按价格从低到高，最多 6 个 */
/** 内购按订阅周期归类：「周 ¥68–98 · 月 ¥98–118 · 年 ¥298 · 终身 ¥648 · 其他 3 个 ¥6–30」，名字里写了试用的标出来 */
const IAP_KINDS: [string, RegExp][] = [
  ["终身", /lifetime|forever|永久|终身|買い切り|一生|buyout|买断|永久版/i],
  ["周", /week|weekly|週|周(?!年)/i],
  ["月", /month|月/i],
  ["年", /year|annual|年/i],
];
function iapLine(xs: { name: string; priceText: string; price: number }[]) {
  const groups = new Map<string, { name: string; priceText: string; price: number }[]>();
  for (const x of xs) {
    const k = IAP_KINDS.find(([, re]) => re.test(x.name))?.[0] ?? "其他";
    groups.set(k, [...(groups.get(k) ?? []), x]);
  }
  const range = (g: { priceText: string; price: number }[]) => {
    const s = [...g].sort((a, b) => a.price - b.price);
    return s[0]!.price === s[s.length - 1]!.price ? s[0]!.priceText : `${s[0]!.priceText}–${s[s.length - 1]!.priceText}`;
  };
  const parts = [...IAP_KINDS.map(([k]) => k), "其他"].filter((k) => groups.has(k))
    .map((k) => (k === "其他" ? `其他 ${groups.get(k)!.length} 个 ${range(groups.get(k)!)}` : `${k} ${range(groups.get(k)!)}`));
  const trial = xs.some((x) => /trial|试用|トライアル|お試し/i.test(x.name));
  return parts.join(" · ") + (trial ? " · 有试用档" : "");
}

/** 一个国家一行：画在榜天数最多的那个榜（畅销、付费，同样多时取畅销），都不在就看任一品类榜 */
function TrendRow({ cc, rows }: { cc: string; rows: OppDaily[] }) {
  const days = (k: "grossingBest" | "paidBest") => rows.filter((d) => d[k] !== null).length;
  const g = days("grossingBest"), pd = days("paidBest");
  const key: keyof OppDaily = g === 0 && pd === 0 ? "bestRank" : g >= pd ? "grossingBest" : "paidBest";
  const label = key === "grossingBest" ? "畅销榜最好名次" : key === "paidBest" ? "付费榜最好名次" : "品类榜最好名次";
  const pts = rows.map((d) => ({ date: d.date, value: d[key] as number | null }));
  const first = pts.find((p) => p.value !== null)?.value ?? null;
  const lastRow = rows.at(-1);
  const last = lastRow ? (lastRow[key] as number | null) : null;
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span className="w-4 text-ink-3">{CC[cc] ?? cc}</span>
      {first === null ? <span className="text-ink-3">成员都不在榜</span> : (
        <>
          <Sparkline points={pts} invert format={(v) => `#${v}`} label={`${CC[cc]}${label}`} />
          <span className="tabular text-xs text-ink-2">{label.replace("最好名次", "")} #{first} → {last === null ? "榜外" : `#${last}`}</span>
        </>
      )}
      {lastRow && (
        <span className="tabular text-xs text-ink-3">
          {lastRow.onChart}/{lastRow.apps} 个在榜{lastRow.ratings7d !== null ? ` · 近 7 天 +${lastRow.ratings7d.toLocaleString()} 评分` : ""}
        </span>
      )}
    </li>
  );
}

function MarketRow({ m }: { m: OppMarket }) {
  const terms = m.terms.map((t) => `「${t}」`).join("");
  const rel = m.relevance;
  // 新数据：模型从同品类搜索结果里挑出同类再数；老数据只按品类数，会混进无关 App
  if (m.eligible > 0 && m.found === 0) return <li><span className="text-ink-3">{CC[m.country]}</span> 搜{terms}：搜不到这个机会自己的 App，搜到的多半是别的产品，同类数不可靠，不拿来判拥挤</li>;
  if (rel) {
    if (rel.new12m + rel.established === 0) return <li><span className="text-ink-3">{CC[m.country]}</span> 搜{terms}：没搜到同类（可能是搜索词没覆盖到，不代表空着）</li>;
    const winners = rel.winners.slice(0, 3).map((w) => `${w.name}（${fmtCount(w.ratings)}）`).join("、");
    const leaders = rel.leaders.slice(0, 2).map((w) => `${w.name}（${fmtCount(w.ratings)}）`).join("、");
    return (
      <li className="leading-relaxed">
        <span className="text-ink-3">{CC[m.country]}</span> 搜{terms}：过去 12 个月新上架同类 <b className="font-semibold">{rel.new12m}</b> 个，
        评分过 100 的 <b className="font-semibold">{rel.new12m100}</b> 个{rel.new12m > 0 && <>（{Math.round((rel.new12m100 / rel.new12m) * 100)}%）</>}；
        老牌（评分过 1000）{rel.established} 个{rel.top3Share !== null && rel.established >= 3 ? `，前 3 名占同类评分的 ${Math.round(rel.top3Share * 100)}%` : ""}
        {winners && <span className="text-ink-2">；新品里跑出来的：{winners}</span>}
        {!winners && leaders && <span className="text-ink-2">；评分最多：{leaders}</span>}
        {rel.capped && <span className="text-ink-3">（搜索结果到了 200 条上限，实际更多）</span>}
      </li>
    );
  }
  if (m.total === 0) return <li><span className="text-ink-3">{CC[m.country]}</span> 搜{terms}：没有同品类的 App{m.country !== "us" ? "，这个国家可能还空着" : ""}</li>;
  const winners = m.winners.slice(0, 3).map((w) => `${w.name}（${fmtCount(w.ratings)}）`).join("、");
  return (
    <li className="leading-relaxed">
      <span className="text-ink-3">{CC[m.country]}</span> 搜{terms}：同品类 {m.total} 个，新上架 <b className="font-semibold">{m.new12m}</b> 个，
      评分过 100 的 <b className="font-semibold">{m.new12m100}</b> 个、过 1000 的 {m.new12m1000} 个
      {winners && <span className="text-ink-2">；跑出来的：{winners}</span>}
    </li>
  );
}
