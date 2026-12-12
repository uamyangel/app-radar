/**
 * 回头查归并（调 AI，用归并的模型，每周一次）：group 步骤只把新冒头的 App 放进已有机会，从不回头看。
 * 这里把全部机会和成员摆在一起，找两类错：
 *   merges：两个机会其实是同一群用户、同一种产品形态（例如中日的复古播放器外壳和美国的 IvyPod），并成一个
 *   moves：某个成员和它所在机会的其他成员不是同一种产品（例如只读 Apple Music 曲库的外壳和 YouTube 音源播放器），挪到对的机会
 * 只动「明显」的；并掉的机会记下 merged_into，挪动和合并都写进日志，可以追查和撤回。
 * 成员变了，卡片、fit、市场分母会在后面的步骤里自动重做（卡片按 card_events 判断是否要重写）。
 */
import type { Db } from "@app-radar/shared/db";
import { sql } from "@app-radar/shared/orm";
import { z } from "zod";
import { ask, log, recordStep, type RunCtx } from "./runner.ts";

const DAYS = 7;

const Out = z.object({
  merges: z.array(z.object({ ids: z.array(z.coerce.number()).min(2), why: z.string().catch("") })).catch([]),
  moves: z.array(z.object({ app: z.coerce.number(), from: z.coerce.number(), to: z.coerce.number(), why: z.string().catch("") })).catch([]),
});

const SYSTEM = `你在检查应用市场「机会」的归并有没有错。一个机会 = 同一群用户、同一种产品形态：成员 App 互为替代品，用户会在它们之间换来换去。国家不同不影响归并。
给你全部机会：#编号 名称：说明，下面是成员（a编号 名称 / 国家 / 简介）。找两类明显的错：
- merges：两个或几个机会其实是同一群用户、同一种产品形态，应该是一个。例：中国区的「复古播放器外壳」和美国的「怀旧听歌播放器」都是套在 Apple Music 曲库上的复古外壳，就是一个。只是同属一个大类（都是相机、都是记账）不算，要互相替代得了。
- moves：某个成员和同一机会的其他成员不是同一种产品（例：只读 Apple Music 曲库的外壳，和从 YouTube 拿音源的免费播放器放在了一起）。to 填它该去的现有机会编号；没有合适的就不要列。
拿不准的不要列。why 写一句理由。只输出 JSON：{"merges":[{"ids":[12,87],"why":""}],"moves":[{"app":123,"from":12,"to":87,"why":""}]}`;

/** 上次成功跑完不到 7 天就不跑（--force-regroup 例外） */
export async function regroupDue(db: Db): Promise<boolean> {
  const [x] = await db.execute<{ due: boolean }>(sql`
    select coalesce(max(finished_at) < now() - make_interval(days => ${DAYS}), true) due from job_runs where stage = 'insights:regroup' and status = 'ok'`);
  return x?.due ?? true;
}

export async function runRegroup(ctx: RunCtx, opts: { force?: boolean } = {}) {
  const started = new Date();
  // actions 存进 job_runs，撤回时照着反着做
  const s = { opps: 0, merged: 0, moved: 0, skipped: 0, actions: [] as { kind: "merge" | "move"; from: number; to: number; app?: number; why: string }[] };
  if (!opts.force && !(await regroupDue(ctx.db))) { log("regroup", `${DAYS} 天内查过，这次不跑`); return s; }
  const opps = await ctx.db.execute<{ id: number; name: string; description: string | null; title: string | null; members: { app: number; name: string; cc: string; about: string }[]; events: number; feedback: boolean }>(sql`
    select o.id::float8 id, o.name, o.description, o.card->>'title' title,
      (select jsonb_agg(jsonb_build_object('app', x.app_id, 'name', x.name, 'cc', x.cc, 'about', x.about)) from (
         select e.app_id::float8 app_id, min(a.name) name, string_agg(distinct e.country, ',') cc,
           left(regexp_replace(btrim(min(a.description)), '[[:space:]]+', ' ', 'g'), 80) about
         from opportunity_events e join apps a on a.app_id = e.app_id and a.country = e.country
         where e.opportunity_id = o.id group by e.app_id) x) members,
      (select count(*) from opportunity_events e where e.opportunity_id = o.id)::int events,
      exists (select 1 from opportunity_feedback f where f.opportunity_id = o.id) feedback
    from opportunities o
    where o.merged_into is null and exists (select 1 from opportunity_events e where e.opportunity_id = o.id)
    order by o.id`);
  s.opps = opps.length;
  const byId = new Map(opps.map((o) => [o.id, o]));
  const user = opps.map((o) => [`#${o.id} ${o.name}${o.description ? `：${o.description}` : ""}${o.title ? `（卡片：${o.title}）` : ""}`,
    ...(o.members ?? []).map((m) => `  a${m.app} ${m.name} / ${m.cc} / ${m.about}`)].join("\n")).join("\n");
  const out = await ask(ctx, Out, SYSTEM, user, 15 * 60_000);
  if (!out) { await recordStep(ctx, "regroup", started, s, "failed"); return s; }

  const touched = new Set<number>();
  const gone = new Set<number>(); // 这次被并掉的
  await ctx.db.transaction(async (tx) => {
    for (const m of out.merges) {
      const group = [...new Set(m.ids)].map((id) => byId.get(id)).filter((o): o is NonNullable<typeof o> => !!o && !touched.has(o.id));
      if (group.length < 2) { s.skipped++; continue; }
      // 并进有你反馈的那个；都没有就并进事件最多的
      const into = [...group].sort((a, b) => Number(b.feedback) - Number(a.feedback) || b.events - a.events || a.id - b.id)[0]!;
      for (const o of group.filter((x) => x.id !== into.id)) {
        if (o.feedback) { s.skipped++; continue; } // 两个都有反馈的不动，免得你的标注挂到别的卡片上
        await tx.execute(sql`update opportunity_events set opportunity_id = ${into.id} where opportunity_id = ${o.id}`);
        await tx.execute(sql`update opportunities set merged_into = ${into.id} where id = ${o.id}`);
        log("regroup", `并入 #${into.id} ${into.name} ← #${o.id} ${o.name}：${m.why}`);
        s.actions.push({ kind: "merge", from: o.id, to: into.id, why: m.why });
        touched.add(o.id);
        gone.add(o.id);
        s.merged++;
      }
      touched.add(into.id);
    }
    for (const mv of out.moves) {
      const from = byId.get(mv.from), to = byId.get(mv.to);
      if (!from || !to || from.id === to.id || gone.has(from.id) || gone.has(to.id)) { s.skipped++; continue; }
      if (!(from.members ?? []).some((x) => x.app === mv.app)) { s.skipped++; continue; }
      // 只剩它一个成员的机会不挪（那是 merges 的事）
      if ((from.members ?? []).length < 2) { s.skipped++; continue; }
      const target = to.id;
      await tx.execute(sql`update opportunity_events set opportunity_id = ${target} where opportunity_id = ${from.id} and app_id = ${mv.app}`);
      log("regroup", `挪动 a${mv.app}：#${from.id} ${from.name} → #${target} ${to.name}：${mv.why}`);
      s.actions.push({ kind: "move", from: from.id, to: target, app: mv.app, why: mv.why });
      touched.add(from.id);
      touched.add(target);
      s.moved++;
    }
    // 成员变了的机会：搜索词和市场分母按新成员重来
    if (touched.size) {
      const ids = `{${[...touched].join(",")}}`;
      await tx.execute(sql`update opportunities set search_terms = null where id = any(${ids}::bigint[]) and merged_into is null`);
      await tx.execute(sql`delete from opportunity_markets where opportunity_id = any(${ids}::bigint[])`);
    }
  });
  log("regroup", `查了 ${s.opps} 个机会：合并 ${s.merged} 个，挪动成员 ${s.moved} 个，没动 ${s.skipped} 处`);
  await recordStep(ctx, "regroup", started, s, "ok");
  return s;
}
