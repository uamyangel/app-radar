#!/usr/bin/env bash
# 一次性脚本：赛道版上线时的数据库部分。建新表、授权、把本地库里已经跑好的赛道数据搬过去，再按目标库当天的榜单重算收入。
# 只新增表、补 apps 的商店页字段和还没分类的开发者，不删不改旧数据；目标库的赛道表已经有数据时直接停下。
# 用法：TARGET=<目标库连接串> bash scripts/launch-markets.sh
set -euo pipefail
cd "$(dirname "$0")/.."
: "${TARGET:?缺少 TARGET（目标库连接串）}"
LOCAL=${LOCAL_DATABASE_URL:-postgres://localhost:5432/app_radar}
SEP='?'; [[ "$TARGET" == *\?* ]] && SEP='&'
case "$TARGET" in *localhost*|*127.0.0.1*) T="$TARGET";; *) T="${TARGET}${SEP}sslmode=require";; esac
TMP=$(mktemp -d -t app-radar-launch); trap 'rm -rf "$TMP"' EXIT
TABLES="markets app_markets market_supply market_briefs"

echo "1/5 从本地导出"
for t in $TABLES; do psql "$LOCAL" -q -v ON_ERROR_STOP=1 -c "\copy (select * from $t) to '$TMP/$t.csv' csv header"; done
psql "$LOCAL" -q -v ON_ERROR_STOP=1 -c "\copy (select app_id, country, subtitle, iap, store_checked_on from apps where store_checked_on >= date '2026-12-22') to '$TMP/store.csv' csv header"
psql "$LOCAL" -q -v ON_ERROR_STOP=1 -c "\copy (select * from developers where source = 'ai' and updated_at >= timestamptz '2026-12-23') to '$TMP/devs.csv' csv header"
psql "$LOCAL" -q -v ON_ERROR_STOP=1 -c "\copy (select * from app_store_changes where seen_on >= date '2026-12-22') to '$TMP/changes.csv' csv header"

echo "2/5 建表"
DATABASE_URL="$TARGET" node --import tsx apps/pipeline/src/migrate.ts

echo "3/5 授权和导入"
{
  echo "begin;"
  echo "do \$\$ begin if exists (select 1 from markets) or exists (select 1 from app_markets) then raise exception '目标库的赛道表已经有数据，停下'; end if; end \$\$;"
  echo "do \$\$ begin
    if exists (select 1 from pg_roles where rolname = 'app_radar_ro') then grant select on markets, app_markets, market_stats, market_supply, market_briefs, market_marks, app_money to app_radar_ro; end if;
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
  echo "insert into developers select * from devs_in on conflict do nothing;"
  echo "create temp table changes_in (like app_store_changes) on commit drop;"
  echo "\\copy changes_in ($(head -1 "$TMP/changes.csv")) from '$TMP/changes.csv' csv header"
  echo "insert into app_store_changes select * from changes_in on conflict do nothing;"
  echo "commit;"
} > "$TMP/load.sql"
psql "$T" -q -v ON_ERROR_STOP=1 -f "$TMP/load.sql" >/dev/null

echo "4/5 重算收入和赛道"
DATABASE_URL="$TARGET" node --import tsx apps/pipeline/src/insights/cli.ts run --steps money,markets --provider cursor

echo "5/5 核对"
psql "$T" -Atc "select '赛道 ' || (select count(*) from markets where merged_into is null) || '，归类 ' || (select count(*) from app_markets) || '，供给 ' || (select count(*) from market_supply) || '，简报 ' || (select count(*) from market_briefs) || '，收入行 ' || (select count(*) from app_money) || '，汇总 ' || (select count(*) from market_stats) || '，数据日 ' || (select max(as_of) from market_stats)"
