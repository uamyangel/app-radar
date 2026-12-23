#!/usr/bin/env bash
# 一次性脚本：赛道版上线时的数据库部分。建新表、授权、把本地库里已经跑好的赛道数据搬过去，再按目标库当天的榜单重算收入。
# 新增表；补 apps 的商店页字段、缺的评论和回填标记；AI 判过的开发者类型以本地最新的为准。不删任何旧数据；目标库的赛道表已经有数据时直接停下。
# 用法：TARGET=<目标库连接串> bash scripts/launch-markets.sh
set -euo pipefail
cd "$(dirname "$0")/.."
: "${TARGET:?缺少 TARGET（目标库连接串）}"
LOCAL=${LOCAL_DATABASE_URL:-postgres://localhost:5432/app_radar}
SEP='?'; [[ "$TARGET" == *\?* ]] && SEP='&'
case "$TARGET" in *localhost*|*127.0.0.1*) T="$TARGET";; *) T="${TARGET}${SEP}sslmode=require";; esac
TMP=$(mktemp -d -t app-radar-launch); trap 'rm -rf "$TMP"' EXIT
TABLES="markets app_markets market_supply market_briefs store_presence"

echo "1/5 从本地导出"
for t in $TABLES; do psql "$LOCAL" -q -v ON_ERROR_STOP=1 -c "\copy (select * from $t) to '$TMP/$t.csv' csv header"; done
psql "$LOCAL" -q -v ON_ERROR_STOP=1 -c "\copy (select app_id, country, subtitle, iap, store_checked_on from apps where store_checked_on >= date '2026-12-22') to '$TMP/store.csv' csv header"
psql "$LOCAL" -q -v ON_ERROR_STOP=1 -c "\copy (select * from developers where (source = 'ai' and updated_at >= timestamptz '2026-12-23') or person is not null) to '$TMP/devs.csv' csv header"
# 简报引用的评论线上不一定有：本地 12-22 以后抓的全带上，再加上被引用的
RCOLS=$(psql "$LOCAL" -Atc "select string_agg(quote_ident(column_name), ',' order by ordinal_position) from information_schema.columns where table_name = 'reviews' and is_generated = 'NEVER'")
psql "$LOCAL" -q -v ON_ERROR_STOP=1 -c "\copy (select $RCOLS from reviews where fetched_at >= timestamptz '2026-12-22' union all select $RCOLS from reviews where fetched_at < timestamptz '2026-12-22' and review_id = any (array(select q->>'id' from market_briefs b, lateral jsonb_path_query(b.brief, '\$.**.quotes[*]') q))) to '$TMP/reviews.csv' csv header"
psql "$LOCAL" -q -v ON_ERROR_STOP=1 -c "\copy (select * from review_crawl_state where backfilled_at >= timestamptz '2026-12-22') to '$TMP/crawl.csv' csv header"
psql "$LOCAL" -q -v ON_ERROR_STOP=1 -c "\copy (select * from app_store_changes where seen_on >= date '2026-12-22') to '$TMP/changes.csv' csv header"
# 对着搜索结果复查过哪些 App，带上就不用重问
psql "$LOCAL" -q -v ON_ERROR_STOP=1 -c "\copy (select * from insight_cache where key = 'refile') to '$TMP/refile.csv' csv header"

echo "2/5 建表"
DATABASE_URL="$TARGET" node --import tsx apps/pipeline/src/migrate.ts

echo "3/5 授权和导入"
{
  echo "begin;"
  echo "do \$\$ begin if exists (select 1 from markets) or exists (select 1 from app_markets) then raise exception '目标库的赛道表已经有数据，停下'; end if; end \$\$;"
  echo "do \$\$ begin
    if exists (select 1 from pg_roles where rolname = 'app_radar_ro') then grant select on markets, app_markets, market_stats, market_supply, market_briefs, market_marks, app_money, store_presence to app_radar_ro; end if;
    if exists (select 1 from pg_roles where rolname = 'app_radar_feedback') then grant select, insert, update, delete on market_marks to app_radar_feedback; end if;
  end \$\$;"
  for t in $TABLES; do echo "\\copy $t ($(head -1 "$TMP/$t.csv")) from '$TMP/$t.csv' csv header"; done
  echo "select setval(pg_get_serial_sequence('markets', 'id'), (select max(id) from markets));"
  echo "create temp table store_in (app_id bigint, country text, subtitle text, iap jsonb, store_checked_on date) on commit drop;"
  echo "\\copy store_in from '$TMP/store.csv' csv header"
  echo "update apps a set subtitle = s.subtitle, iap = s.iap, store_checked_on = s.store_checked_on from store_in s
        where a.app_id = s.app_id and a.country = s.country and (a.store_checked_on is null or a.store_checked_on < s.store_checked_on);"
  echo "create temp table devs_in (like developers) on commit drop;"
  echo "\\copy devs_in ($(head -1 "$TMP/devs.csv")) from '$TMP/devs.csv' csv header"
  echo "insert into developers select * from devs_in on conflict (developer_id) do update set type = case when developers.source = 'ai' then excluded.type else developers.type end, person = excluded.person, updated_at = excluded.updated_at;"
  echo "create temp table reviews_in (like reviews) on commit drop;"
  echo "\\copy reviews_in ($RCOLS) from '$TMP/reviews.csv' csv header"
  echo "insert into reviews ($RCOLS) select $RCOLS from reviews_in on conflict do nothing;"
  echo "create temp table crawl_in (like review_crawl_state) on commit drop;"
  echo "\\copy crawl_in ($(head -1 "$TMP/crawl.csv")) from '$TMP/crawl.csv' csv header"
  echo "insert into review_crawl_state select * from crawl_in on conflict (app_id, country) do update set backfilled_at = excluded.backfilled_at where review_crawl_state.backfilled_at is null;"
  echo "create temp table changes_in (like app_store_changes) on commit drop;"
  echo "\\copy changes_in ($(head -1 "$TMP/changes.csv")) from '$TMP/changes.csv' csv header"
  echo "insert into app_store_changes select * from changes_in on conflict do nothing;"
  echo "create temp table refile_in (like insight_cache) on commit drop;"
  echo "\\copy refile_in from '$TMP/refile.csv' csv header"
  echo "insert into insight_cache select * from refile_in on conflict (key) do nothing;"
  echo "commit;"
} > "$TMP/load.sql"
psql "$T" -q -v ON_ERROR_STOP=1 -f "$TMP/load.sql" >/dev/null

echo "4/5 重算收入和赛道"
DATABASE_URL="$TARGET" node --import tsx apps/pipeline/src/insights/cli.ts run --steps money,presence,markets --provider cursor

echo "5/5 核对"
psql "$T" -Atc "select '赛道 ' || (select count(*) from markets where merged_into is null) || '，归类 ' || (select count(*) from app_markets) || '，供给 ' || (select count(*) from market_supply) || '，简报 ' || (select count(*) from market_briefs) || '，收入行 ' || (select count(*) from app_money) || '，汇总 ' || (select count(*) from market_stats) || '，数据日 ' || (select max(as_of) from market_stats)"
