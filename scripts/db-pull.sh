#!/usr/bin/env bash
# 把 Railway 上的数据拉到本地库，供本地前端开发用（本地 workerd 连不了 TLS，见 DECISIONS.md）。
# 传输经 SSL；会覆盖本地库 app_radar 的 public schema。
# 用法：pnpm db:pull
set -euo pipefail
cd "$(dirname "$0")/.."
REMOTE=$(grep '^DATABASE_URL=' .env | cut -d= -f2-)
LOCAL=${LOCAL_DATABASE_URL:-postgres://localhost:5432/app_radar}
case "$REMOTE" in *localhost*|*127.0.0.1*) echo ".env 里的 DATABASE_URL 是本地库，不需要同步"; exit 1;; esac
SEP='?'; [[ "$REMOTE" == *\?* ]] && SEP='&'
DUMP=$(mktemp -t app-radar-dump)
trap 'rm -f "$DUMP"' EXIT
echo "从 Railway 导出…"
pg_dump "${REMOTE}${SEP}sslmode=require" --format=custom --no-owner --no-privileges --schema=public --schema=drizzle -f "$DUMP"
echo "导入本地 $LOCAL …"
# Railway 的 Postgres 给新建的表加了自己的列参数 pg_attver，本地的不认，会整张表建不出来：去掉那几行再导。有一句失败就停，不留下缺表的库
pg_restore --no-owner --no-privileges --clean --if-exists -f - "$DUMP" | sed '/^ALTER TABLE ONLY .* SET (pg_attver=[0-9]*);$/d' | psql "$LOCAL" -X -q -v ON_ERROR_STOP=1 -o /dev/null
# --clean 会重建表，--no-privileges 不带授权：本地前端用的两个角色要重新授权，否则查询报 relation does not exist
psql "$LOCAL" -q -v ON_ERROR_STOP=1 <<'SQL'
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'app_radar_ro') then
    grant usage on schema public to app_radar_ro;
    grant select on all tables in schema public to app_radar_ro;
  end if;
  if exists (select 1 from pg_roles where rolname = 'app_radar_feedback') then
    grant usage on schema public to app_radar_feedback;
    grant select, insert, update, delete on feedback, favorites, favorite_reviews, seen, event_feedback, opportunity_feedback, market_marks to app_radar_feedback;
  end if;
end $$;
SQL
psql "$LOCAL" -Atc "select 'reviews ' || count(*) from reviews union all select 'apps ' || count(*) from apps"
