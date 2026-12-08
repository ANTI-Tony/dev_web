#!/usr/bin/env bash
# 本地依赖：PostgreSQL 与 S3 兼容服务（MinIO），不需要 Docker。
# 用法：bash scripts/local-stack.sh start|stop|status|reset
#
# 数据都放在仓库的 .local/ 目录（已被 .gitignore 忽略），使用独立端口，
# 不会碰到本机已经在跑的 PostgreSQL。没有这两个可执行文件时改用
# infra/local/docker-compose.yml。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOCAL="${DAMOX_LOCAL_DIR:-$ROOT/.local}"
# 可选的本机覆盖项（端口、数据目录等），每行一个 NAME=value。
# MinIO 在所在磁盘剩余空间不足 1% 时会拒绝写入；遇到这种情况把 DAMOX_MINIO_DATA 指到别的卷。
if [[ -f "$LOCAL/stack.env" ]]; then set -a; source "$LOCAL/stack.env"; set +a; fi
PG_PORT="${DAMOX_PG_PORT:-54329}"
S3_PORT="${DAMOX_S3_PORT:-9100}"
PG_DATA="$LOCAL/pg"
MINIO_DATA="${DAMOX_MINIO_DATA:-$LOCAL/minio}"
S3_USER="${DAMOX_S3_ACCESS_KEY_ID:-damoxlocal}"
S3_PASS="${DAMOX_S3_SECRET_ACCESS_KEY:-damoxlocal-secret-key}"
# 允许浏览器直传分片的来源。默认值和 infra/local/docker-compose.yml（持续集成用的就是它）相同：
# 两边不一样的话，涉及跨域的测试会在本机通过、在持续集成里失败。
# 换了网页端口要相应修改，设为 * 则不限来源。改了之后要 stop 再 start 才生效。
CORS_ORIGINS="${DAMOX_CORS_ORIGINS:-http://localhost:3000,http://localhost:3210}"
DATABASES=(damox_dev damox_test damox_e2e)

find_pg_bin() {
  if [[ -n "${PG_BIN:-}" ]]; then echo "$PG_BIN"; return; fi
  local candidates=()
  if command -v pg_config >/dev/null 2>&1; then candidates+=("$(pg_config --bindir)"); fi
  for v in 18 17 16 15 14; do
    candidates+=("/opt/homebrew/opt/postgresql@$v/bin" "/usr/local/opt/postgresql@$v/bin" "/usr/lib/postgresql/$v/bin")
  done
  for dir in "${candidates[@]}"; do
    if [[ -x "$dir/initdb" && -x "$dir/pg_ctl" ]]; then echo "$dir"; return; fi
  done
  echo "找不到 PostgreSQL 可执行文件（initdb、pg_ctl）。请设置 PG_BIN，或改用 infra/local/docker-compose.yml。" >&2
  exit 1
}

pg_running() { "$PG_BIN_DIR/pg_ctl" -D "$PG_DATA" status >/dev/null 2>&1; }

minio_running() {
  [[ -f "$LOCAL/minio.pid" ]] && kill -0 "$(cat "$LOCAL/minio.pid")" 2>/dev/null
}

start_pg() {
  if [[ ! -f "$PG_DATA/PG_VERSION" ]]; then
    "$PG_BIN_DIR/initdb" -D "$PG_DATA" -U damox --auth=trust -E UTF8 --locale=en_US.UTF-8 >/dev/null
  fi
  if ! pg_running; then
    # 本地数据可以随时重建，所以关掉落盘同步换取速度；生产环境不要这样配置。
    "$PG_BIN_DIR/pg_ctl" -D "$PG_DATA" -l "$LOCAL/pg.log" -w start -o \
      "-p $PG_PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories='' -c fsync=off -c synchronous_commit=off -c full_page_writes=off -c min_wal_size=32MB -c max_wal_size=64MB -c max_connections=120" >/dev/null
  fi
  for db in "${DATABASES[@]}"; do
    if ! "$PG_BIN_DIR/psql" -h 127.0.0.1 -p "$PG_PORT" -U damox -d postgres -Atc "select 1 from pg_database where datname='$db'" | grep -q 1; then
      "$PG_BIN_DIR/createdb" -h 127.0.0.1 -p "$PG_PORT" -U damox "$db"
    fi
  done
}

start_minio() {
  if ! command -v minio >/dev/null 2>&1; then
    echo "找不到 minio。请先安装，或改用 infra/local/docker-compose.yml。" >&2
    exit 1
  fi
  mkdir -p "$MINIO_DATA"
  if ! minio_running; then
    MINIO_ROOT_USER="$S3_USER" MINIO_ROOT_PASSWORD="$S3_PASS" MINIO_BROWSER=off \
      MINIO_API_CORS_ALLOW_ORIGIN="$CORS_ORIGINS" \
      nohup minio server "$MINIO_DATA" --address "127.0.0.1:$S3_PORT" --quiet >"$LOCAL/minio.log" 2>&1 &
    echo $! >"$LOCAL/minio.pid"
  fi
  for _ in $(seq 1 50); do
    if curl -fsS "http://127.0.0.1:$S3_PORT/minio/health/live" >/dev/null 2>&1; then return; fi
    sleep 0.2
  done
  echo "MinIO 没有在预期时间内就绪，日志见 ${LOCAL}/minio.log" >&2
  exit 1
}

cmd="${1:-status}"
mkdir -p "$LOCAL"
PG_BIN_DIR="$(find_pg_bin)"

case "$cmd" in
  start)
    start_pg
    start_minio
    echo "PostgreSQL  postgres://damox@127.0.0.1:$PG_PORT/damox_dev"
    echo "S3 兼容服务 http://127.0.0.1:$S3_PORT  （访问密钥 ${S3_USER}）"
    ;;
  stop)
    if minio_running; then kill "$(cat "$LOCAL/minio.pid")" && rm -f "$LOCAL/minio.pid"; fi
    if pg_running; then "$PG_BIN_DIR/pg_ctl" -D "$PG_DATA" -m fast -w stop >/dev/null; fi
    echo "已停止"
    ;;
  status)
    if pg_running; then echo "PostgreSQL  运行中（端口 ${PG_PORT}）"; else echo "PostgreSQL  未运行"; fi
    if minio_running; then echo "S3 兼容服务 运行中（端口 ${S3_PORT}）"; else echo "S3 兼容服务 未运行"; fi
    ;;
  reset)
    "$0" stop
    rm -rf "$PG_DATA" "$MINIO_DATA" "$LOCAL/pg.log" "$LOCAL/minio.log"
    echo "本地数据已清空"
    ;;
  *)
    echo "用法：$0 start|stop|status|reset" >&2
    exit 2
    ;;
esac
