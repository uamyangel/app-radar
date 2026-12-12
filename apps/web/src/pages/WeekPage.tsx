import { watch } from "virtual:app-config";
import { useState } from "react";
import type { ControlRow, DigestApp, DigestNear, DigestTop, MetaResp, ScoreRow, WatchChange, WeekDigest } from "../../functions/_lib/types.ts";
import { AppIcon, Empty, ErrorBox } from "../components/bits.tsx";
import { qs, useApi } from "../lib/api.ts";
import { navigate, onLinkClick, useScrollRestore } from "../lib/router.ts";

const CC: Record<string, string> = { us: "美", jp: "日", cn: "中" };
const VERDICT: Record<string, string> = { follow: "值得看", watch: "观察", skip: "噪声" };
const RANGES = [7, 14, 30] as const;
const LAST_VISIT = "app-radar:week-visit";

const oppHref = (ids: number[]) => `/opps?ids=${ids.join(",")}`;
const appHref = (a: DigestApp) => `/app/${a.appId}?country=${a.country}`;
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "–");
/** 比例的 95% 误差范围（正态近似），按百分点 */
const moe = (a: number, b: number) => (b ? Math.round(1.96 * Math.sqrt((a / b) * (1 - a / b) / b) * 100) : 0);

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
  const w = watch.filter((x) => x.rival).map((x) => `${x.id}:${x.countries.join(".")}`).join(",");
  const res = useApi<WeekDigest>(`/api/week?${qs({ days: days === 7 ? null : days, watch: w || null })}`);
  const last = LAST_VISIT_DATE;
  useScrollRestore(!!res.data);
  const tab = (active: boolean) => `h-7 rounded-md px-2.5 text-xs ${active ? "bg-ink text-surface" : "text-ink-2 hover:bg-surface-2"}`;
  const isNew = (date: string) => last !== null && date > last;

  if (res.error) return <main className="mx-auto max-w-3xl px-4 pb-16"><div className="mt-4"><ErrorBox msg={res.error} /></div></main>;
  if (!res.data) return <main className="mx-auto max-w-3xl px-4 pb-16"><div className="mt-4 h-64 animate-pulse rounded-lg bg-surface-2" /></main>;
  const x = res.data;
  // 导语是按 7 天写的，只在 7 天视图显示，免得和 14、30 天的排序对不上
  const freshLead = days === 7 && x.lead && x.leadWeek && Date.parse(x.to) - Date.parse(x.leadWeek) < 7 * 86_400_000 ? x.lead : null;
  const rest = restRows(x);

  return (
    <main className="mx-auto max-w-3xl px-4 pb-16">
      <div className="mt-5 flex flex-wrap items-baseline justify-between gap-2">
        <div className="tabular text-sm text-ink-3">{x.from.slice(5)} – {x.to.slice(5)}</div>
        <div className="flex gap-1">
          {RANGES.map((n) => <button key={n} className={tab(days === n)} onClick={() => navigate(n === 7 ? "/" : `/?days=${n}`, { replace: true })}>{n} 天</button>)}
        </div>
      </div>
      {freshLead && <p className="mt-2 text-xl font-semibold leading-snug">{freshLead}</p>}

      <Block title={x.top.length ? `先看这 ${x.top.length} 个` : "先看"} extra={x.top.some((t) => t.miss) ? "过线的不到 3 个，补位的标了差哪一条" : undefined}>
        {x.top.length === 0
          ? <p className="text-sm">{x.weak.length ? "这周没有切口站得住的新方向，20 分钟留给 x-camera。" : "这段时间没有过线的机会。"}</p>
          : <ol className="space-y-3">{x.top.map((t, i) => <TopCard key={t.id} t={t} i={i} />)}</ol>}
        {x.weak.length > 0 && <WeakList items={x.weak} />}
      </Block>

      <Block title="离你最近" extra="摄影品类或和 x-camera 同一群用户、今天在榜的，不管其他门槛，量小的标出来">
        {x.near.length ? <ul className="space-y-2">{x.near.map((n) => <NearRow key={n.id} n={n} />)}</ul>
          : <p className="text-sm text-ink-2">这段时间没有在榜的。</p>}
      </Block>

      {(x.watch.length > 0 || x.rivals) && (
        <Block title="竞品" extra={x.rivals ? `${x.rivals.week.slice(5)} 起这周的结论，数据截至 ${x.rivals.asOf ?? ""}，下面列表是此刻的数；点开看依据` : undefined}>
          {x.rivals && (
            <ul className="mb-3 space-y-1.5 text-[15px] leading-relaxed">
              {x.rivals.points.map((p, i) => <RivalItem key={i} p={p} />)}
            </ul>
          )}
          <WatchList rows={x.watch} folded={!!x.rivals} />
        </Block>
      )}

      <Rest rows={rest} isNew={isNew} skips={x.newSkips} noGo={x.newNoGo} days={x.days} pricing={x.pricing} />

      <Accuracy bt={x.backtest} rows={x.scorecard}>
        <Backtest bt={x.backtest} />
        <Scorecard rows={x.scorecard} control={x.control} />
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
      </Accuracy>

      {x.mechanisms.count > 0 && (
        <a href="/mechanisms" onClick={onLinkClick} className="mt-8 block rounded-lg border border-line px-4 py-3 text-sm hover:bg-surface-2">
          机制：跨卡片归纳出能搬到别的场景的做法 <span className="text-ink-3">· {x.mechanisms.builtOn?.slice(5)} 整理</span> →
        </a>
      )}
    </main>
  );
}

/** 其余变化：每个机会一行（新出现、新成员、各国走势合在一起），按先后分排；先看里已有的不重复 */
type RestRow = { id: number; title: string; score: number | null; firstSeen: string | null; bits: string[]; up: boolean | null };
function restRows(x: WeekDigest): RestRow[] {
  const top = new Set([...x.top.map((t) => t.id), ...x.near.map((n) => n.id)]); // 先看和离你最近里已有的不重复
  const by = new Map<number, RestRow>();
  const get = (id: number, title: string, score: number | null) => {
    const r = by.get(id) ?? { id, title, score, firstSeen: null, bits: [], up: null };
    by.set(id, r);
    return r;
  };
  for (const o of x.newOpps) {
    const r = get(o.id, o.title, o.score);
    r.firstSeen = o.firstSeen;
    r.bits.push(`${o.firstSeen.slice(5)} 新出现`, ...o.reasons.slice(0, 2));
  }
  for (const j of x.joined) get(j.id, j.title, null).bits.push(`新成员 ${j.apps.map((a) => `${a.name}（${CC[a.country]}）`).slice(0, 2).join("、")}`);
  for (const m of x.moves) {
    const r = get(m.id, m.title, null);
    r.bits.push(`${m.direction === "up" ? "▲" : "▼"} ${m.text}`);
    r.up = r.up === null ? m.direction === "up" : r.up || m.direction === "up";
  }
  return [...by.values()].filter((r) => !top.has(r.id)).sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
}

function Rest({ rows, isNew, skips, noGo, days, pricing }: { rows: RestRow[]; isNew: (d: string) => boolean; skips: number; noGo: number; days: number; pricing: WeekDigest["pricing"] }) {
  const [open, setOpen] = useState(false);
  const n = rows.length + pricing.length;
  return (
    <section className="mt-8">
      <button onClick={() => setOpen(!open)} className="text-sm text-accent hover:underline">
        {open ? "收起" : `其余 ${n} 条变化，本周可以不看`}
      </button>
      <span className="ml-2 text-xs text-ink-3">和 {days} 天前比{skips ? ` · 另有 ${skips} 个噪声` : ""}{noGo ? ` · ${noGo} 个属于你不做的领域` : ""}</span>
      {open && (
        <>
          <ul className="mt-3 divide-y divide-line border-y border-line text-sm">
            {rows.map((r) => (
              <li key={r.id}>
                <a href={oppHref([r.id])} onClick={onLinkClick} className="block px-1 py-2 hover:bg-surface-2">
                  <div className="flex items-baseline gap-2">
                    <span className="tabular w-10 shrink-0 text-xs text-ink-3">{r.score !== null ? `${r.score} 分` : ""}</span>
                    <span className="min-w-0 font-medium leading-snug">{r.title}</span>
                    {r.firstSeen && isNew(r.firstSeen) && <NewDot />}
                  </div>
                  <div className="tabular pl-12 text-xs text-ink-2">{r.bits.join(" · ")}</div>
                </a>
              </li>
            ))}
          </ul>
          <h3 className="mt-5 text-sm font-semibold">定价和定位变化 <span className="font-normal text-xs text-ink-3">机会里的 App</span></h3>
          {pricing.length === 0 ? <p className="mt-1 text-sm text-ink-3">这段时间没有变化</p> : (
            <ul className="mt-1.5 space-y-1.5 text-sm">
              {pricing.map((p) => (
                <li key={`${p.app.appId}-${p.app.country}-${p.seenOn}`}>
                  <a href={appHref(p.app)} onClick={onLinkClick} className="inline-flex items-center gap-1.5 font-medium hover:underline"><AppIcon url={p.app.iconUrl} size={18} />{p.app.name}</a>
                  <span className="text-xs text-ink-3"> {CC[p.app.country]} · {p.seenOn.slice(5)}</span>
                  <div className="pl-6 text-ink-2">{p.texts.join("；")}</div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

/** 先后分回测：高、中、低三档的后续，和只按当天名次排的对照比；差不到 5 个百分点就直说没多带信息 */
function Backtest({ bt }: { bt: WeekDigest["backtest"] }) {
  if (!bt) return <p className="mb-3 text-sm text-ink-3">先后分的回测要有至少 7 天前的打分，数据还不够。</p>;
  const rate = (r: { n: number }, v: number) => (r.n ? v / r.n : 0);
  const [hi, , lo] = bt.rows;
  const [rhi] = bt.byRank;
  if (!hi || !lo || !rhi) return null;
  const pp = (x: number) => Math.round(x * 100);
  const vsRank = pp(rate(hi, hi.accel) - rate(rhi, rhi.accel));
  const say = `用 ${bt.asOf.slice(5)} 的数据打分、看到 ${bt.to.slice(5)}：高分一档还在榜 ${pp(rate(hi, hi.held))}%、量没掉 ${pp(rate(hi, hi.accel))}%，低分一档是 ${pp(rate(lo, lo.held))}% 和 ${pp(rate(lo, lo.accel))}%。` +
    (Math.abs(vsRank) < 5 ? "但只按当天畅销榜名次排的前三分之一也是这个水平：先后分目前没有比「现在排得高」多带信息，用它排顺序，不要把分数当预测。"
      : vsRank > 0 ? `比只按当天名次排的前三分之一多 ${vsRank} 个百分点，先后分多带了一些信息。` : `比只按当天名次排的前三分之一少 ${-vsRank} 个百分点。`);
  const B: Record<string, string> = { high: "高", mid: "中", low: "低" };
  return (
    <div className="mb-5">
      <h3 className="text-sm font-semibold">先后分</h3>
      <p className="mt-1 text-[15px] leading-relaxed">{say}</p>
      <table className="tabular mt-2 w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-ink-3">
            <th className="py-1 font-normal">分档（{bt.days} 天前的分）</th>
            <th className="py-1 text-right font-normal">机会</th>
            <th className="py-1 text-right font-normal">还在榜</th>
            <th className="py-1 text-right font-normal">量没掉</th>
            <th className="py-1 text-right font-normal">畅销榜更靠前</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line border-y border-line">
          {bt.rows.map((r, i) => {
            const c = bt.byRank[i]!;
            return (
              <tr key={r.band}>
                <td className="py-1.5">{B[r.band]} <span className="text-xs text-ink-3">{r.minScore}–{r.maxScore} 分</span></td>
                <td className="py-1.5 text-right text-ink-2">{r.n}</td>
                <td className="py-1.5 text-right">{pct(r.held, r.n)}<span className="text-xs text-ink-3">±{moe(r.held, r.n)}</span> <span className="text-xs text-ink-3">按名次 {pct(c.held, c.n)}</span></td>
                <td className="py-1.5 text-right">{pct(r.accel, r.n)}<span className="text-xs text-ink-3">±{moe(r.accel, r.n)}</span> <span className="text-xs text-ink-3">按名次 {pct(c.accel, c.n)}</span></td>
                <td className="py-1.5 text-right">{pct(r.better, r.n)}<span className="text-xs text-ink-3">±{moe(r.better, r.n)}</span> <span className="text-xs text-ink-3">按名次 {pct(c.better, c.n)}</span></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-1.5 text-xs leading-relaxed text-ink-3">
        只算那天之前就有事件的机会，成员也只算那天之前触发的。还在榜：有成员在品类畅销榜前 100 或付费榜前 25；量没掉：近 7 天新增评分不低于那天。同类数量和规模参照用的是现在的数据。样本少，差 10 个百分点以内都可能是运气。
      </p>
      <h3 className="mt-5 text-sm font-semibold">卡片的分档</h3>
    </div>
  );
}

/** 先看的机会：为什么这周出现、分数依据、规模参照 */
function TopCard({ t, i }: { t: DigestTop; i: number }) {
  return (
    <li>
      <a href={oppHref([t.id])} onClick={onLinkClick} className="block rounded-lg border border-line px-4 py-3 hover:bg-surface-2">
        <div className="flex items-center gap-2 text-xs text-ink-3">
          {/* 卡片分档和分数都没跑赢只按名次排（见「判得准不准」），这里只给排序和依据 */}
          <span className="tabular font-semibold text-ink">{i + 1}</span>
          <span className="tabular">{t.why}</span>
          {t.miss && <span className="rounded bg-surface-2 px-1.5 py-0.5 text-ink-2">补位 · 差一条：{t.miss}</span>}
        </div>
        <div className="mt-1 font-medium leading-snug">{t.title}</div>
        <ul className="tabular mt-1.5 flex flex-wrap gap-1.5 text-xs">
          {t.reasons.map((r) => <li key={r} className="rounded bg-surface-2 px-1.5 py-0.5 text-ink-2">{r}</li>)}
        </ul>
        {t.scaleText && <div className="tabular mt-1.5 text-sm text-ink-2">{t.scaleText}</div>}
        {t.plan ? (
          <dl className="mt-2 space-y-1 text-sm leading-relaxed">
            {([["从哪切", t.plan.entry], ["这周做", t.plan.action], ["放弃条件", t.plan.give_up], ["对不上", t.plan.conflict]] as const).filter(([, v]) => v).map(([k, v]) => (
              <div key={k} className="flex gap-2"><dt className={`shrink-0 text-ink-3 ${k === "对不上" ? "text-down" : ""}`}>{k}</dt><dd className="text-ink-2">{v}</dd></div>
            ))}
          </dl>
        ) : t.next && <div className="mt-1.5 text-sm text-ink-2">下一步：{t.next}</div>}
        {t.apps.length > 0 && <div className="mt-2 flex gap-1.5">{t.apps.map((a) => <AppIcon key={`${a.appId}-${a.country}`} url={a.iconUrl} size={24} alt={a.name} />)}</div>}
      </a>
    </li>
  );
}

function NearRow({ n }: { n: DigestNear }) {
  return (
    <li>
      <a href={oppHref([n.id])} onClick={onLinkClick} className="flex gap-3 rounded-lg px-2 py-1.5 hover:bg-surface-2">
        {n.apps[0] && <AppIcon url={n.apps[0].iconUrl} size={28} alt={n.apps[0].name} />}
        <div className="min-w-0">
          <div className="leading-snug">{n.title}</div>
          <div className="tabular mt-0.5 text-xs text-ink-3">{[...n.flags, ...n.reasons].join(" · ")}</div>
        </div>
      </a>
    </li>
  );
}

/** 竞品的原始变化：提到收费的标出来放前面，其余先给 8 条 */
/** 竞品结论：一行标题，点开看依据 */
/** 过了门槛、切口站不住的候选：折起来，点开看它卡在哪 */
function WeakList({ items }: { items: WeekDigest["weak"] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-3 text-sm">
      <button onClick={() => setOpen(!open)} className="text-ink-3 hover:text-accent">{open ? "▾" : "▸"} 切口证据不够的 {items.length} 个</button>
      {open && <ul className="mt-2 space-y-2 pl-4">{items.map((t) => (
        <li key={t.id}><a href={`/opps?ids=${t.id}`} className="font-medium hover:text-accent">{t.title}</a>
          {t.plan && <p className="text-ink-2">{t.plan.conflict ? `对不上：${t.plan.conflict}` : t.plan.entry}</p>}</li>))}</ul>}
    </div>
  );
}

/** 竞品结论里「这周可以：……」那一句：不用点开就看得到 */
const doThisWeek = (text: string) => /这周可以[：:]\s*([^\n]+?)(?:$|\n)/.exec(text)?.[1]?.trim() ?? null;

function RivalItem({ p }: { p: { text: string; headline?: string } }) {
  const [open, setOpen] = useState(false);
  if (!p.headline) return <li className="flex gap-2"><span className="text-ink-3">·</span><span>{p.text}</span></li>;
  const act = doThisWeek(p.text);
  return (
    <li>
      <button onClick={() => setOpen(!open)} className="flex gap-2 text-left hover:text-accent">
        <span className="text-ink-3">{open ? "▾" : "▸"}</span><span className="font-medium">{p.headline}</span>
      </button>
      {act && !open && <p className="mt-1 pl-5 text-sm leading-relaxed"><span className="text-ink-3">这周可以 </span>{act}</p>}
      {open && <p className="mt-1 pl-5 text-sm leading-relaxed text-ink-2">{p.text}</p>}
    </li>
  );
}

/** 判得准不准：默认一行结论，点开看回测和对照表 */
function Accuracy({ bt, rows, children }: { bt: WeekDigest["backtest"]; rows: ScoreRow[]; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const f = rows.find((r) => r.verdict === "follow");
  const hi = bt?.rows[0], rhi = bt?.byRank[0];
  // 三个指标都和只按名次排比；任何一个比它差 10 个百分点以上就照实说没跑赢
  const d = hi && rhi && hi.n && rhi.n ? (["held", "accel", "better"] as const).map((k) => hi[k] / hi.n - rhi[k] / rhi.n) : null;
  const line = [
    d === null ? null : d.some((v) => v <= -0.1) ? `先后分高分一档没跑赢只按畅销榜名次排（畅销榜更靠前 ${pct(hi!.better, hi!.n)}，按名次 ${pct(rhi!.better, rhi!.n)}），12-28 复核再看要不要换排法`
      : d.some((v) => v >= 0.1) ? "先后分高分一档有一项比只按名次排好 10 个百分点以上，见回测" : "先后分目前和只按畅销榜名次排差不多",
    f && f.baseBetter !== null ? `卡片判值得看的，畅销榜变好的比例 ${pct(f.better, f.events)}，对照组 ${pct(f.baseBetter, f.events)}` : null,
    // 唯一有区分度的是噪声判断：判成噪声的掉榜明显比对照多，它是主要的过滤器
    (() => { const s = rows.find((r) => r.verdict === "skip"); return s && s.baseHeld !== null && s.events >= 10 && s.held / s.events <= s.baseHeld / s.events - 0.15
      ? `判成噪声的还在榜 ${pct(s.held, s.events)}、对照组 ${pct(s.baseHeld, s.events)}，噪声判断是目前唯一有区分度的，先看靠它排除假信号` : null; })(),
    "事件多在名次正涨时触发，之后普遍回落：别按触发那天的峰值下判断",
  ].filter(Boolean).join("；");
  return (
    <section className="mt-8">
      <h2 className="text-sm font-semibold">判得准不准</h2>
      <p className="mt-1 text-sm text-ink-2">{line || "数据还不够"}{" "}
        <button onClick={() => setOpen(!open)} className="text-accent hover:underline">{open ? "收起" : "看回测和对照"}</button>
      </p>
      {open && <div className="mt-3">{children}</div>}
    </section>
  );
}

function WatchList({ rows, folded }: { rows: WatchChange[]; folded: boolean }) {
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState(!folded);
  if (rows.length === 0) return null;
  if (!open) return <button onClick={() => setOpen(true)} className="text-xs text-accent hover:underline">原始变化 {rows.length} 条（新版本、名次、评分量）</button>;
  const shown = all ? rows : rows.slice(0, 8);
  return (
    <ul className="space-y-1.5 text-sm">
      {shown.map((c, i) => (
        <li key={`${c.app.appId}-${c.app.country}-${c.kind}-${i}`} className="flex gap-2">
          <a href={appHref(c.app)} onClick={onLinkClick} className="flex shrink-0 items-center gap-1.5 font-medium hover:underline"><AppIcon url={c.app.iconUrl} size={18} />{c.app.name}</a>
          <span className="shrink-0 text-xs leading-5 text-ink-3">{c.countries.map((x) => CC[x] ?? x).join("")} · {c.at.slice(5)}</span>
          <span className={`min-w-0 truncate ${c.kind === "model" || c.kind === "core" ? "text-down" : "text-ink-2"}`} title={c.text}>{c.text}</span>
        </li>
      ))}
      {rows.length > 8 && <li><button onClick={() => setAll(!all)} className="text-xs text-accent hover:underline">{all ? "收起" : `其余 ${rows.length - 8} 条`}</button></li>}
    </ul>
  );
}

/**
 * 和对照组比：同一天、同一国家、同一名次段、同样上架时长、没被挑出来的 App，按同样的事件类型比例折算。
 * 比对照组多不出 5 个百分点就说「没多带信息」；样本少于 20 不下结论。
 */
function scoreVerdict(rows: ScoreRow[]): string | null {
  const f = rows.find((x) => x.verdict === "follow");
  const w = rows.find((x) => x.verdict === "watch");
  if (!f || f.events < 20 || f.baseHeld === null || f.baseBetter === null) return null;
  const pp = (a: number, b: number) => Math.round(((a - b) / f.events) * 100);
  const held = pp(f.held, f.baseHeld), better = pp(f.better, f.baseBetter);
  const parts: string[] = [];
  parts.push(held >= 5 ? `值得看的事件还在榜的比对照组多 ${held} 个百分点` : held <= -5 ? `值得看的事件还在榜的比对照组少 ${-held} 个百分点` : "值得看的事件还在榜的比例和对照组差不多");
  parts.push(better >= 5 ? `畅销榜变好的多 ${better} 个百分点` : better <= -5 ? `畅销榜变好的反而少 ${-better} 个百分点` : "畅销榜变好的也差不多");
  const useful = held >= 5 || better >= 5;
  const vsWatch = w && w.events >= 20 ? Math.round((f.better / f.events - w.better / w.events) * 100) : null;
  return `${parts.join("，")}${vsWatch !== null ? `；和观察比，变好的${vsWatch >= 5 ? `多 ${vsWatch}` : vsWatch <= -5 ? `少 ${-vsWatch}` : "差不多"}${Math.abs(vsWatch) >= 5 ? " 个百分点" : ""}` : ""}。` +
    (useful ? "挑选和分档带了一些信息。" : "到目前为止，挑出来本身没比同名次的 App 多带信息：先后看上面的钱、势头和同类空间，卡片当作读材料的入口。");
}

function Scorecard({ rows, control }: { rows: ScoreRow[]; control: ControlRow[] }) {
  if (rows.length === 0) return <Empty>事件触发满 7 天后才有数据</Empty>;
  const say = scoreVerdict(rows);
  const n = control.reduce((a, c) => a + c.n, 0);
  const cell = (v: number, base: number | null, total: number) => (
    <>
      {pct(v, total)}<span className="text-xs text-ink-3">±{moe(v, total)}</span>
      {base !== null && <span className={`ml-1 text-xs ${v - base >= total * 0.05 ? "text-up" : v - base <= -total * 0.05 ? "text-down" : "text-ink-3"}`}>对照 {pct(base, total)}</span>}
    </>
  );
  return (
    <>
      {say && <p className="mb-2 text-[15px] leading-relaxed">{say}</p>}
      <table className="tabular w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-ink-3">
            <th className="py-1 font-normal">第一次上卡片时判为</th>
            <th className="py-1 text-right font-normal">事件</th>
            <th className="py-1 text-right font-normal">今天还在榜</th>
            <th className="py-1 text-right font-normal">畅销榜比当时靠前</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line border-y border-line">
          {rows.map((r) => (
            <tr key={r.verdict}>
              <td className="py-1.5"><Verdict v={r.verdict} /></td>
              <td className="py-1.5 text-right text-ink-2">{r.events}</td>
              <td className="py-1.5 text-right">{cell(r.held, r.baseHeld, r.events)}</td>
              <td className="py-1.5 text-right">{cell(r.better, r.baseBetter, r.events)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1.5 text-xs leading-relaxed text-ink-3">
        只算触发满 7 天的事件。还在榜：付费新品在品类付费榜前 25 或畅销榜前 100，起量在品类畅销榜前 100。
        对照组 {n.toLocaleString()} 个：触发那天同一国家、同一名次段、上架时长相近、没被挑出来的 App；按事件类型和「触发前 7 天名次是否在涨」分层折算，
        免得刚涨上来、之后容易回落的事件天然吃亏。±是 95% 误差范围。第一批第 30 天复核 12-28 到期。
      </p>
    </>
  );
}

function Verdict({ v }: { v: string }) {
  const cls = v === "follow" ? "bg-ink text-surface" : v === "watch" ? "border border-line text-ink-2" : "text-ink-3";
  return <span className={`inline-block rounded px-1.5 py-px text-[11px] leading-4 ${cls}`}>{VERDICT[v] ?? v}</span>;
}

function NewDot() {
  return <span title="你上次打开之后才出现" className="rounded-full bg-accent px-1.5 text-[10px] leading-4 text-surface">新</span>;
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
