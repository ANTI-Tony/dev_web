#!/bin/sh
# 把本目录的跨域规则（cors.json）与生命周期规则（lifecycle.json）应用到一个 R2 桶。
#
# 经 R2 的 S3 兼容端点、用 aws 命令行执行。所有参数都从环境变量读取：
#
#   R2_ENDPOINT                 S3 端点：https://<账号 ID>.r2.cloudflarestorage.com（没有设置时取 S3_ENDPOINT）
#   R2_BUCKET                   桶名（没有设置时取 S3_BUCKET）
#   SITE_ORIGINS                允许浏览器直传的站点来源，逗号分隔。例如 https://damox.dev
#   R2_ADMIN_ACCESS_KEY_ID      能修改桶配置的令牌（权限 Admin Read & Write）。
#   R2_ADMIN_SECRET_ACCESS_KEY  这不是应用运行时用的那个令牌，用完就吊销，见本目录的 README.md。
#   UPLOAD_MAX_LIFETIME_SECONDS 可选。应用里改过这个值时带上，用来核对 lifecycle.json 的天数够不够。
#
# 用法：
#   sh infra/r2/apply.sh             应用两项规则，然后读回来显示
#   sh infra/r2/apply.sh --dry-run   只显示将要应用的内容，不访问网络，不需要 aws 和令牌
#   sh infra/r2/apply.sh --show      只读取并显示桶上现有的规则
#
# 两项规则都是整体覆盖：桶上原有的跨域规则和生命周期规则（包括 R2 默认的那条）会被替换成这里的内容。
set -eu

HERE=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)

say() { printf '%s\n' "$*"; }
die() {
  printf '%s\n' "$*" >&2
  exit 1
}

MODE=apply
case "${1:-}" in
  '') ;;
  --dry-run) MODE=dry-run ;;
  --show) MODE=show ;;
  -h | --help)
    sed -n '2,18p' "$0" | sed 's/^# \{0,1\}//'
    exit 0
    ;;
  *) die "不认识的参数：$1（可用：--dry-run、--show）" ;;
esac
[ "$#" -le 1 ] || die "只接受一个参数。"

ENDPOINT="${R2_ENDPOINT:-${S3_ENDPOINT:-}}"
ENDPOINT="${ENDPOINT%/}"
BUCKET="${R2_BUCKET:-${S3_BUCKET:-}}"

# ---- 跨域规则：把 cors.json 里的 AllowedOrigins 换成 SITE_ORIGINS -------------
check_origin() {
  case "$1" in
    https://*) ;;
    http://*) say "注意：$1 不是 HTTPS 来源，只应出现在预发布桶的本地调试里。" >&2 ;;
    *) die "来源必须以 https:// 开头：$1" ;;
  esac
  host="${1#*://}"
  case "$host" in
    '' | *[!A-Za-z0-9.:-]*)
      die "来源只能是 scheme://主机[:端口]，不带路径、结尾斜杠和通配符：$1"
      ;;
  esac
}

render_cors() {
  [ -n "${SITE_ORIGINS:-}" ] || die "需要设置 SITE_ORIGINS（站点来源，逗号分隔）。域名还没有买时填 Vercel 分配的地址。"
  list=''
  rest="$SITE_ORIGINS"
  while [ -n "$rest" ]; do
    case "$rest" in
      *,*)
        origin="${rest%%,*}"
        rest="${rest#*,}"
        ;;
      *)
        origin="$rest"
        rest=''
        ;;
    esac
    origin=$(printf '%s' "$origin" | sed 's/^[[:space:]]*//; s/[[:space:]]*$//')
    [ -n "$origin" ] || continue
    check_origin "$origin"
    list="${list:+$list, }\"$origin\""
  done
  [ -n "$list" ] || die "SITE_ORIGINS 里没有来源。"
  rendered=$(sed "s#\"AllowedOrigins\": \[[^]]*\]#\"AllowedOrigins\": [$list]#" "$HERE/cors.json")
  case "$rendered" in
    *"\"AllowedOrigins\": [$list]"*) ;;
    *) die "cors.json 里没有找到写在同一行的 \"AllowedOrigins\": [...]，无法替换来源。" ;;
  esac
  printf '%s\n' "$rendered"
}

# ---- 生命周期：天数要晚于应用自己的清理 ---------------------------------------
# 应用在会话最长期限（UPLOAD_MAX_LIFETIME_SECONDS，默认 7 天）到期后中止分片上传；
# 每日对账再中止「数据库里没有记录、且超过最长期限 24 小时」的分片上传。桶上的规则排在这两者之后兜底。
check_lifecycle() {
  days=$(sed -n 's/.*"DaysAfterInitiation":[[:space:]]*\([0-9][0-9]*\).*/\1/p' "$HERE/lifecycle.json" | head -n 1)
  [ -n "$days" ] || die "lifecycle.json 里没有找到 DaysAfterInitiation。"
  lifetime="${UPLOAD_MAX_LIFETIME_SECONDS:-604800}"
  case "$lifetime" in
    '' | *[!0-9]*) die "UPLOAD_MAX_LIFETIME_SECONDS 应为非负整数：$lifetime" ;;
  esac
  needed=$(((lifetime + 86399) / 86400 + 2))
  if [ "$days" -lt "$needed" ]; then
    die "lifecycle.json 的 DaysAfterInitiation 是 $days 天，但上传会话最长 $lifetime 秒，至少要 $needed 天。请先调大 lifecycle.json。"
  fi
}

show() {
  say "—— 桶 $BUCKET 上的跨域规则 ——"
  r2 get-bucket-cors || say "（没有设置，或者读取失败）"
  say "—— 桶 $BUCKET 上的生命周期规则 ——"
  r2 get-bucket-lifecycle-configuration || say "（没有设置，或者读取失败）"
}

if [ "$MODE" = dry-run ]; then
  check_lifecycle
  cors=$(render_cors)
  say "目标：${ENDPOINT:-（未设置 R2_ENDPOINT）} 的桶 ${BUCKET:-（未设置 R2_BUCKET）}"
  say "—— 将要应用的跨域规则 ——"
  say "$cors"
  say "—— 将要应用的生命周期规则 ——"
  cat "$HERE/lifecycle.json"
  exit 0
fi

[ -n "$ENDPOINT" ] || die "需要设置 R2_ENDPOINT（或 S3_ENDPOINT）。"
[ -n "$BUCKET" ] || die "需要设置 R2_BUCKET（或 S3_BUCKET）。"
case "$ENDPOINT" in
  https://*) ;;
  *) die "R2_ENDPOINT 必须是 https:// 地址：$ENDPOINT" ;;
esac
[ -n "${R2_ADMIN_ACCESS_KEY_ID:-}" ] && [ -n "${R2_ADMIN_SECRET_ACCESS_KEY:-}" ] ||
  die "需要设置 R2_ADMIN_ACCESS_KEY_ID 与 R2_ADMIN_SECRET_ACCESS_KEY（能修改桶配置的令牌）。"
command -v aws >/dev/null 2>&1 || die "找不到 aws 命令行。安装办法见 https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html"

# 只用上面这对令牌：不读取本机 aws 配置里的其他身份。
unset AWS_PROFILE AWS_SESSION_TOKEN
export AWS_ACCESS_KEY_ID="$R2_ADMIN_ACCESS_KEY_ID"
export AWS_SECRET_ACCESS_KEY="$R2_ADMIN_SECRET_ACCESS_KEY"
export AWS_DEFAULT_REGION=auto
export AWS_EC2_METADATA_DISABLED=true
export AWS_PAGER=''

r2() {
  operation="$1"
  shift
  aws s3api "$operation" --endpoint-url "$ENDPOINT" --bucket "$BUCKET" --output json "$@"
}

if [ "$MODE" = show ]; then
  show
  exit 0
fi

check_lifecycle
TMP=$(mktemp "${TMPDIR:-/tmp}/damox-r2-cors.XXXXXX")
trap 'rm -f "$TMP"' EXIT
render_cors >"$TMP"

say "应用跨域规则到桶 $BUCKET ……"
r2 put-bucket-cors --cors-configuration "file://$TMP"
say "应用生命周期规则到桶 $BUCKET ……"
r2 put-bucket-lifecycle-configuration --lifecycle-configuration "file://$HERE/lifecycle.json"
say "已应用。读回来核对："
show
