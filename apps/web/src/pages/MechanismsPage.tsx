import { useState } from "react";
import type { Mechanism, MechanismsResp, MetaResp } from "../../functions/_lib/types.ts";
import { Empty, ErrorBox } from "../components/bits.tsx";
import { useApi } from "../lib/api.ts";
import { onLinkClick, useScrollRestore } from "../lib/router.ts";

const CC: Record<string, string> = { us: "美", jp: "日", cn: "中" };

/** 机制：跨机会卡片归纳出的、能搬到别的场景的做法。每条挂着来源机会，并标出有多少可能是筛选方式造成的 */
/** 来源场景里新上架的同类跑出来的比例，是全部机会的几倍；新上架不到 200 个的比不出来 */
const lift = (m: Mechanism) => (m.newcomers >= 200 && m.baseNewcomers > 0 && m.baseNewcomersRan > 0 ? (m.newcomersRan / m.newcomers) / (m.baseNewcomersRan / m.baseNewcomers) : null);

export function MechanismsPage(_: { meta: MetaResp }) {
  const res = useApi<MechanismsResp>("/api/mechanisms");
  const [more, setMore] = useState(false);
  useScrollRestore(!!res.data);
  // 先列来源场景里新人更容易跑出来的（1.5 倍以上），其余折起来：它们只说明有人这么做，不说明这么做更容易成
  const strong = res.data?.rows.filter((m) => (lift(m) ?? 0) >= 1.5) ?? [];
  const rest = res.data?.rows.filter((m) => (lift(m) ?? 0) < 1.5) ?? [];
  return (
    <main className="mx-auto max-w-3xl px-4 pb-16">
      {res.error && <div className="mt-4"><ErrorBox msg={res.error} /></div>}
      {!res.data && !res.error && <div className="mt-4 h-64 animate-pulse rounded-lg bg-surface-2" />}
      {res.data && res.data.rows.length === 0 && <div className="mt-4"><Empty>还没有整理出机制</Empty></div>}
      {res.data && res.data.rows.length > 0 && (
        <>
          <p className="mt-5 text-sm text-ink-3">
            {res.data.builtOn?.slice(5)} 从值得看和观察的卡片里整理，每周重整一次。只在一个场景出现的不算机制。
            {strong.length === 0 ? "这周没有一条的来源场景比平均更容易跑出新人。" : `下面 ${strong.length} 条的来源场景里，新上架的同类跑出来的比例至少是平均的 1.5 倍。`}
          </p>
          {rest.length > 0 && (
            <div className="mt-3 text-sm">
              <button onClick={() => setMore(!more)} className="text-accent hover:underline">{more ? "收起" : `其余 ${rest.length} 条和平均差不多或比不出来`}</button>
              {!more && <span className="text-ink-3">：{rest.map((m) => m.name).join("、")}</span>}
            </div>
          )}
          <ol className="mt-4 space-y-6">
            {(more ? [...strong, ...rest] : strong).map((m) => {
              const skew = m.paidNewShare - m.baseShare;
              const ids = m.opps.map((o) => o.id).join(",");
              return (
                <li key={m.id} className="rounded-xl border border-line p-5">
                  <h2 className="text-lg font-semibold leading-snug"><span className="tabular mr-2 text-ink-3">{m.rank}</span>{m.name}</h2>
                  <p className="mt-2 text-[15px] leading-relaxed">{m.summary}</p>
                  {m.borrow && (
                    <section className="mt-3">
                      <h3 className="text-xs font-semibold tracking-wide text-ink-3">怎么搬</h3>
                      <p className="mt-0.5 text-[15px] leading-relaxed">{m.borrow}</p>
                    </section>
                  )}
                  {m.opps.length > 0 && (
                    <section className="mt-3">
                      <h3 className="text-xs font-semibold tracking-wide text-ink-3">有多少是筛选出来的</h3>
                      {/* 先写实测；模型写的筛选偏差只在实测确实偏高时作为原因附上，免得两者打架 */}
                      <p className={`tabular mt-0.5 text-sm leading-relaxed ${skew > 0.1 ? "text-down" : "text-ink-2"}`}>
                        来源机会里只靠付费新品事件的占 {Math.round(m.paidNewShare * 100)}%，全部卡片是 {Math.round(m.baseShare * 100)}%，
                        {skew > 0.2 ? `高 ${Math.round(skew * 100)} 个百分点，这条多半是付费榜筛出来的，要打折扣。`
                          : skew > 0.1 ? `高 ${Math.round(skew * 100)} 个百分点；来源只有 ${m.opps.length} 个，分不清是筛选还是运气。`
                          : skew < -0.1 ? `低 ${Math.round(-skew * 100)} 个百分点，不是付费榜筛出来的。` : "相差 10 个百分点以内，看不出筛选造成的偏差。"}
                      </p>
                      {skew > 0.2 && m.bias && <p className="mt-1 text-sm leading-relaxed text-ink-2">{m.bias}</p>}
                    </section>
                  )}
                  {m.newcomers >= 10 && m.baseNewcomers > 0 && (
                    <section className="mt-3">
                      <h3 className="text-xs font-semibold tracking-wide text-ink-3">试了多少、跑出来多少</h3>
                      <p className="tabular mt-0.5 text-sm leading-relaxed text-ink-2">
                        这些来源机会的同类里，近一年新上架 {m.newcomers} 个，{m.newcomersRan} 个过 100 评分（{Math.round((m.newcomersRan / m.newcomers) * 100)}%）；
                        全部机会的同类是 {Math.round((m.baseNewcomersRan / m.baseNewcomers) * 100)}%。
                        {(() => {
                          const a = m.newcomersRan / m.newcomers, b = m.baseNewcomersRan / m.baseNewcomers;
                          const x = b > 0 ? a / b : 1;
                          if (m.newcomers < 200) return "新上架的同类不到 200 个，比不出来。";
                          return x >= 1.5 ? `约是平均的 ${x.toFixed(1)} 倍：新人在这些场景里更容易跑出来。` : x <= 0.67 ? "不到平均的三分之二：看到的成功是少数。" : "和平均差不多：这招本身不保证跑得出来。";
                        })()}
                        <span className="text-ink-3"> 数的是场景里所有新 App，不只是用了这招的。</span>
                      </p>
                    </section>
                  )}
                  <section className="mt-3">
                    <h3 className="text-xs font-semibold tracking-wide text-ink-3">
                      来源 {m.opps.length} 个机会 · <a href={`/opps?ids=${ids}`} onClick={onLinkClick} className="font-normal text-accent hover:underline">看这些卡片</a>
                    </h3>
                    <ul className="mt-1 space-y-1 text-sm">
                      {m.opps.map((o) => (
                        <li key={o.id} className="flex gap-2">
                          <span className={`shrink-0 text-xs leading-5 ${o.verdict === "follow" ? "text-ink" : "text-ink-3"}`}>{o.verdict === "follow" ? "值得看" : "观察"}</span>
                          <a href={`/opps?ids=${o.id}`} onClick={onLinkClick} className="min-w-0 text-ink-2 hover:text-ink hover:underline">
                            {o.title} <span className="text-xs text-ink-3">{(o.countries ?? []).map((c) => CC[c] ?? c).join("、")}</span>
                          </a>
                        </li>
                      ))}
                    </ul>
                  </section>
                </li>
              );
            })}
          </ol>
        </>
      )}
    </main>
  );
}
