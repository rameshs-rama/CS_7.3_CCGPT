#!/usr/bin/env bash
# Local Phoenix stack on loopback only: PostgreSQL 16, Redis, two API processes, worker, Nginx.
#   stack.sh start [desk|demo|test]   stop | status | restart [mode] | reset [mode] | migrate [mode]
#   stack.sh backup [mode] | check-backup FILE | restore FILE [mode] | rollback [mode]
# desk = real sign-in (http://127.0.0.1:8480)   demo = approved role selector (:8481)   test = clock control (:8482)
# Each mode has its own database, Redis database, API ports and Nginx port.
set -euo pipefail
WORK="$(cd "$(dirname "$0")/.." && pwd)"; VAR="${PHOENIX_VAR_DIR:-$WORK/var}"; PY="$WORK/backend/.venv/bin/python"
PGBIN="${PGBIN:-$(ls -d /usr/lib/postgresql/16/bin 2>/dev/null || dirname "$(command -v postgres)")}"
PGPORT_LOCAL=55432; REDIS_PORT=56379
mkdir -p "$VAR"/{log,run,backup,nginx}
mode_env(){ MODE="${1:-desk}"; case "$MODE" in
  desk) DB=phoenix; RDB=0; A=8101; B=8102; WEB=8480;; demo) DB=phoenix_demo; RDB=1; A=8111; B=8112; WEB=8481;;
  test) DB=phoenix_test; RDB=2; A=8121; B=8122; WEB=8482;; *) echo "Unknown mode $MODE" >&2; exit 2;; esac
  export PHOENIX_MODE=$MODE PHOENIX_DATABASE_URL="postgresql+psycopg://phoenix_app:phoenix_app_local@127.0.0.1:$PGPORT_LOCAL/$DB" \
   PHOENIX_OWNER_URL="postgresql+psycopg://phoenix_owner:phoenix_owner_local@127.0.0.1:$PGPORT_LOCAL/$DB" PHOENIX_REDIS_URL="redis://127.0.0.1:$REDIS_PORT/$RDB" PHOENIX_VAR_DIR="$VAR"; }
pg(){ if [ "$(id -u)" = 0 ]; then (cd /; runuser -u postgres -- "$@"); else "$@"; fi; }
psql_admin(){ pg "$PGBIN/psql" -h "$VAR/run" -p $PGPORT_LOCAL -U postgres -v ON_ERROR_STOP=1 -qAt "$@"; }
# A process that was killed a moment ago can still be listed until the system clears it. It is not running.
alive(){ local id; [ -f "$VAR/run/$1.pid" ] && id="$(cat "$VAR/run/$1.pid" 2>/dev/null)" && kill -0 "$id" 2>/dev/null && [[ "$(ps -o stat= -p "$id" 2>/dev/null)" != Z* ]]; }
wait_for(){ for _ in $(seq 100); do "$@" >/dev/null 2>&1 && return 0; sleep .1; done; echo "Timed out: $*" >&2; return 1; }
# Two callers at once, such as parallel test workers, take turns. The servers do not inherit the lock.
data_up(){ exec 9>"$VAR/run/data.lock"; flock 9; data_start 9>&-; exec 9>&-; }
data_start(){
  if [ ! -s "$VAR/pg/PG_VERSION" ]; then
    mkdir -p "$VAR/pg"; [ "$(id -u)" = 0 ] && chown postgres "$VAR/pg" "$VAR/run" "$VAR/backup"
    pg "$PGBIN/initdb" -D "$VAR/pg" -U postgres --auth-local=trust --auth-host=scram-sha-256 -E UTF8 --locale=C.UTF-8 >"$VAR/log/initdb.log"
    pg tee -a "$VAR/pg/postgresql.conf" >/dev/null <<C
listen_addresses='127.0.0.1'
port=$PGPORT_LOCAL
unix_socket_directories='$VAR/run'
max_connections=120
C
  fi
  pg "$PGBIN/pg_ctl" -D "$VAR/pg" status >/dev/null 2>&1 || pg "$PGBIN/pg_ctl" -D "$VAR/pg" -w -l "$VAR/pg/server.log" start >/dev/null
  psql_admin -d postgres -c "DO \$\$ BEGIN
    IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='phoenix_owner') THEN CREATE ROLE phoenix_owner LOGIN CREATEDB PASSWORD 'phoenix_owner_local'; END IF;
    IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='phoenix_app') THEN CREATE ROLE phoenix_app LOGIN PASSWORD 'phoenix_app_local'; END IF; END \$\$"
  redis-cli -p $REDIS_PORT ping >/dev/null 2>&1 || redis-server --port $REDIS_PORT --bind 127.0.0.1 --save '' --appendonly no --maxmemory 128mb --maxmemory-policy allkeys-lru --daemonize yes --pidfile "$VAR/run/redis.pid" --logfile "$VAR/log/redis.log" >/dev/null
}
# The Python packages are installed once, into backend/.venv.
python_ready(){ [ -x "$PY" ] && return 0; echo "Installing the Python packages"; "${PYTHON:-python3.12}" -m venv "$WORK/backend/.venv" && "$PY" -m pip install -q -r "$WORK/backend/requirements.txt" || { rm -rf "$WORK/backend/.venv"; echo "The Python packages could not be installed." >&2; exit 1; }; }
database_up(){ python_ready; psql_admin -d postgres -c "SELECT 1 FROM pg_database WHERE datname='$DB'" | grep -q 1 || psql_admin -d postgres -c "CREATE DATABASE $DB OWNER phoenix_owner"
  psql_admin -d "$DB" -c "REVOKE CREATE ON SCHEMA public FROM PUBLIC; GRANT ALL ON SCHEMA public TO phoenix_owner"
  (cd "$WORK/backend" && "$PY" -m alembic upgrade head 2>>"$VAR/log/migrate.log")
  [ "$(psql_admin -d "$DB" -c 'SELECT count(*) FROM users')" != 0 ] || (cd "$WORK/backend" && "$PY" -m phoenix.seed); }
service(){ local name="$1-$MODE"; shift; alive "$name" && return 0
  (cd "$WORK/backend" && exec setsid nohup "$@" >>"$VAR/log/$name.log" 2>&1 </dev/null & echo $! >"$VAR/run/$name.pid"); }
stop_service(){ if alive "$1"; then kill "$(cat "$VAR/run/$1.pid")"; for _ in $(seq 100); do alive "$1" || break; sleep .1; done; fi; rm -f "$VAR/run/$1.pid"; }
# The interface served is always built from the current source.
built(){ local web="$WORK/frontend"
  # One build at a time, whichever stacks start together. File contents decide, not dates: copied files keep old dates.
  exec 8>"$VAR/build.lock"; flock 8
  local stamp; stamp="$(cd "$web" && find src public index.html package.json package-lock.json vite.config.* -type f 2>/dev/null | LC_ALL=C sort | xargs -d '\n' sha256sum | sha256sum)"
  if [ ! -f "$web/dist/index.html" ] || [ "$(cat "$VAR/build.stamp" 2>/dev/null)" != "$stamp" ]; then echo "Building the interface"; (cd "$web" && { [ -d node_modules ] || npm ci --no-audit --no-fund; } && npx vite build >"$VAR/log/build.log" 2>&1 8>&-) || { cat "$VAR/log/build.log" >&2; exit 1; }; echo "$stamp" >"$VAR/build.stamp"; fi
  exec 8>&-; }
web_up(){ built; local conf="$VAR/nginx/$MODE.conf"
  sed -e "s#@VAR@#$VAR#g;s#@MODE@#$MODE#g;s#@WEB@#$WEB#g;s#@A@#$A#g;s#@B@#$B#g;s#@ROOT@#$WORK/frontend/dist#g" "$WORK/infra/nginx.conf.template" >"$conf"
  if alive "nginx-$MODE"; then nginx -c "$conf" -p "$VAR/nginx" -s reload; else nginx -c "$conf" -p "$VAR/nginx"; fi; }
apps_up(){ for port in $A $B; do service "api$port" "$PY" -m uvicorn phoenix.main:app --host 127.0.0.1 --port "$port" --no-server-header --no-access-log --proxy-headers --forwarded-allow-ips 127.0.0.1; done
  service worker "$PY" -m phoenix.worker
  for port in $A $B; do wait_for curl -fsS "http://127.0.0.1:$port/v1/health"; done; web_up; wait_for curl -fsS "http://127.0.0.1:$WEB/v1/health"; }
apps_down(){ stop_service "nginx-$MODE"; stop_service "worker-$MODE"; stop_service "api$A-$MODE"; stop_service "api$B-$MODE"; }
# ---- backup, restore, rollback. Files stay in var/backup; the previous database is kept until it is removed by hand. ----
fail(){ echo "$1" >&2; exit 1; }
row_counts(){ psql_admin -d "$1" -c "SELECT format('SELECT %L||'' ''||count(*) FROM %I;',tablename,tablename) FROM pg_tables WHERE schemaname='public' ORDER BY 1" | psql_admin -d "$1"; }
backup(){ local out="$VAR/backup/$DB-$(date -u +%Y%m%dT%H%M%SZ).dump"; [ ! -e "$out" ] || fail "$out already exists."
  pg "$PGBIN/pg_dump" -h "$VAR/run" -p $PGPORT_LOCAL -U postgres -Fc -d "$DB" | pg tee "$out" >/dev/null
  (cd "$VAR/backup" && sha256sum "$(basename "$out")" >"$out.sha256"); echo "$out"; }
loaded(){ # loaded FILE NEWDB: checks the file, then restores it into an empty database
  [ -s "$1" ] || fail "No backup at $1"; [ -s "$1.sha256" ] || fail "The checksum file $1.sha256 is missing."
  (cd "$(dirname "$1")" && sha256sum --status -c "$(basename "$1").sha256") || fail "The backup does not match its checksum. Nothing was changed."
  psql_admin -d postgres -c "CREATE DATABASE $2 OWNER phoenix_owner"
  pg "$PGBIN/pg_restore" -h "$VAR/run" -p $PGPORT_LOCAL -U postgres --exit-on-error --single-transaction -d "$2" <"$1" || { psql_admin -d postgres -c "DROP DATABASE $2"; fail "The backup could not be read. Nothing was changed."; }; }
# People sign in again, and old links and files stop: someone may have lost access since the backup was made.
closed(){ psql_admin -d "$1" -c "UPDATE sessions SET revoked_at=now(),revoked_reason='Records restored' WHERE revoked_at IS NULL; UPDATE reset_tokens SET revoked_at=now() WHERE used_at IS NULL AND revoked_at IS NULL; DELETE FROM export_files"; }
swap(){ # swap NEWDB: the running database steps aside under a dated name
  OLD="${DB}_before_$(date -u +%Y%m%d%H%M%S)"; apps_down
  psql_admin -d postgres -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN('$DB','$1')" >/dev/null
  psql_admin -d postgres -c "BEGIN; ALTER DATABASE $DB RENAME TO $OLD; ALTER DATABASE $1 RENAME TO $DB; COMMIT"
  redis-cli -p $REDIS_PORT -n $RDB flushdb >/dev/null; database_up; apps_up; }
case "${1:-status}" in
 backup) mode_env "${2:-desk}"; data_up; backup;;
 check-backup) mode_env desk; data_up; t="restore_check_$$"; loaded "${2:?Name the backup file}" $t; row_counts $t; psql_admin -d postgres -c "DROP DATABASE $t"; echo "The backup is complete and can be restored.";;
 restore) mode_env "${3:-desk}"; data_up; n="${DB}_restored_$$"; loaded "${2:?Name the backup file}" $n; closed $n; swap $n; echo "Phoenix $MODE restored from $2. The records it replaced are kept as $OLD. Undo with: stack.sh rollback $MODE";;
 rollback) mode_env "${2:-desk}"; data_up; b="$(psql_admin -d postgres -c "SELECT datname FROM pg_database WHERE datname LIKE '$DB\_before\_%' ORDER BY 1 DESC LIMIT 1")"; [ -n "$b" ] || fail "There is no earlier set of $MODE records."; closed "$b"; swap "$b"; echo "Phoenix $MODE is back on $b. The records it replaced are kept as $OLD.";;
 data) data_up;;
 start) mode_env "${2:-desk}"; data_up; database_up; apps_up; echo "Phoenix $MODE is ready at http://127.0.0.1:$WEB/";;
 stop) for m in desk demo test; do mode_env $m; apps_down; done; redis-cli -p $REDIS_PORT shutdown nosave >/dev/null 2>&1 || true; pg "$PGBIN/pg_ctl" -D "$VAR/pg" -m fast stop >/dev/null 2>&1 || true; echo Stopped;;
 restart) mode_env "${2:-desk}"; apps_down; data_up; database_up; apps_up; echo "Phoenix $MODE restarted at http://127.0.0.1:$WEB/";;
 reset) mode_env "${2:-desk}"; apps_down; data_up; psql_admin -d postgres -c "DROP DATABASE IF EXISTS $DB WITH (FORCE)"; redis-cli -p $REDIS_PORT -n $RDB flushdb >/dev/null; database_up; apps_up; echo "Phoenix $MODE reset to synthetic records at http://127.0.0.1:$WEB/";;
 migrate) mode_env "${2:-desk}"; data_up; database_up;;
 status) pg "$PGBIN/pg_ctl" -D "$VAR/pg" status 2>/dev/null | head -1 || echo "PostgreSQL stopped"; for f in "$VAR"/run/*.pid; do [ -e "$f" ] || continue; n=$(basename "$f" .pid); alive "$n" && echo "$n running" || echo "$n stopped"; done;;
 *) sed -n 2,7p "$0";;
esac
