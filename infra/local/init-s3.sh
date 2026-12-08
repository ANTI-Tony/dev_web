#!/bin/sh
# 本地对象存储（MinIO）的一次性初始化：等服务就绪 → 建桶（已存在就跳过）→ 核对浏览器直传需要的跨域设置。
#
# 由 infra/local/docker-compose.yml 的 init 容器执行。也可以直接在本机对 scripts/local-stack.sh 起的 MinIO 执行：
#
#   S3_ENDPOINT=http://127.0.0.1:9100 S3_ACCESS_KEY_ID=damoxlocal S3_SECRET_ACCESS_KEY=damoxlocal-secret-key \
#     CORS_ORIGINS='*' sh infra/local/init-s3.sh
#
# MinIO 的跨域设置是服务端的全局配置（环境变量 MINIO_API_CORS_ALLOW_ORIGIN，默认放行所有来源），
# 不是按桶设置的，所以这里只核对、不修改。线上的 R2 按桶设置，见 infra/r2/。
#
# 只依赖 curl（7.75 及以上，用到 --aws-sigv4）和 grep、sed、tr。
set -eu

ENDPOINT="${S3_ENDPOINT:?需要设置 S3_ENDPOINT}"
ENDPOINT="${ENDPOINT%/}"
KEY="${S3_ACCESS_KEY_ID:?需要设置 S3_ACCESS_KEY_ID}"
SECRET="${S3_SECRET_ACCESS_KEY:?需要设置 S3_SECRET_ACCESS_KEY}"
REGION="${S3_REGION:-us-east-1}"
# 空格分隔。三个桶分别给 npm run dev、npm test、npm run test:e2e 用。
BUCKETS="${S3_BUCKETS:-damox-dev damox-test damox-e2e}"
# 允许浏览器直传的来源，逗号分隔，不带空格；* 表示服务端不限制来源。
ORIGINS="${CORS_ORIGINS:-*}"
WAIT_SECONDS="${S3_WAIT_SECONDS:-60}"

say() { printf '%s\n' "$*"; }
die() {
  printf '初始化失败：%s\n' "$*" >&2
  exit 1
}

# 发一个带 SigV4 签名的请求，只输出状态码。
signed_status() {
  curl -sS -o /dev/null -w '%{http_code}' --max-time 20 \
    --aws-sigv4 "aws:amz:${REGION}:s3" --user "${KEY}:${SECRET}" "$@"
}

# 从一段响应头里取某个头的值（头名不区分大小写）。$1 = 全部响应头，$2 = 头名。
header_value() {
  printf '%s\n' "$1" | tr -d '\r' | grep -i "^$2:" | head -n 1 | sed 's/^[^:]*:[[:space:]]*//'
}

lower() { printf '%s' "$1" | tr 'ABCDEFGHIJKLMNOPQRSTUVWXYZ' 'abcdefghijklmnopqrstuvwxyz'; }

# ---- 1. 等服务就绪 ----------------------------------------------------------
waited=0
until [ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 "${ENDPOINT}/minio/health/live" || true)" = "200" ]; do
  waited=$((waited + 1))
  [ "$waited" -lt "$WAIT_SECONDS" ] || die "对象存储在 ${WAIT_SECONDS} 秒内没有就绪：${ENDPOINT}"
  sleep 1
done

# ---- 2. 建桶 ----------------------------------------------------------------
first_bucket=''
for bucket in $BUCKETS; do
  [ -n "$first_bucket" ] || first_bucket="$bucket"
  code=$(signed_status -I "${ENDPOINT}/${bucket}") || die "连不上对象存储：${ENDPOINT}"
  case "$code" in
    200)
      say "桶 ${bucket}：已存在"
      ;;
    404)
      code=$(signed_status -X PUT "${ENDPOINT}/${bucket}") || die "连不上对象存储：${ENDPOINT}"
      case "$code" in
        200 | 409) say "桶 ${bucket}：已创建" ;;
        *) die "创建桶 ${bucket} 失败（HTTP ${code}）" ;;
      esac
      ;;
    403)
      die "访问密钥被拒绝（HTTP 403）：检查 S3_ACCESS_KEY_ID、S3_SECRET_ACCESS_KEY 与 S3_REGION"
      ;;
    *)
      die "查看桶 ${bucket} 时返回了 HTTP ${code}"
      ;;
  esac
done
[ -n "$first_bucket" ] || die "S3_BUCKETS 是空的"

# ---- 3. 核对跨域设置 --------------------------------------------------------
# 浏览器直传分片是一个跨源的 PUT：先发预检（OPTIONS），通过后才发 PUT；上传完读取响应里的 ETag。
first_origin="${ORIGINS%%,*}"
if [ "$first_origin" = "*" ]; then probe_origin='http://localhost:3000'; else probe_origin="$first_origin"; fi

headers=$(curl -sS -o /dev/null -D - --max-time 20 -X OPTIONS \
  -H "Origin: ${probe_origin}" -H 'Access-Control-Request-Method: PUT' \
  "${ENDPOINT}/${first_bucket}/cors-probe") || die "预检请求没有发出去：${ENDPOINT}"
allow_origin=$(header_value "$headers" 'access-control-allow-origin')
allow_methods=$(lower "$(header_value "$headers" 'access-control-allow-methods')")
if [ "$allow_origin" != "$probe_origin" ] && [ "$allow_origin" != "*" ]; then
  die "来源 ${probe_origin} 的预检没有被放行（Access-Control-Allow-Origin 是「${allow_origin}」）。检查 MINIO_API_CORS_ALLOW_ORIGIN。"
fi
case "$allow_methods" in
  *put* | *\**) ;;
  *) die "预检的响应没有放行 PUT（Access-Control-Allow-Methods 是「${allow_methods}」）" ;;
esac
say "跨域预检：来源 ${probe_origin} 可以直传（PUT）"

headers=$(curl -sS -o /dev/null -D - --max-time 20 \
  --aws-sigv4 "aws:amz:${REGION}:s3" --user "${KEY}:${SECRET}" \
  -H "Origin: ${probe_origin}" \
  "${ENDPOINT}/${first_bucket}?list-type=2&max-keys=0") || die "带来源的请求没有发出去：${ENDPOINT}"
expose=$(lower "$(header_value "$headers" 'access-control-expose-headers')")
case "$expose" in
  *etag* | *\**) say "跨域响应：浏览器可以读到 ETag" ;;
  *) die "响应没有向浏览器暴露 ETag（Access-Control-Expose-Headers 是「${expose}」）" ;;
esac

if [ "$first_origin" != "*" ]; then
  headers=$(curl -sS -o /dev/null -D - --max-time 20 -X OPTIONS \
    -H 'Origin: http://cors-probe.invalid' -H 'Access-Control-Request-Method: PUT' \
    "${ENDPOINT}/${first_bucket}/cors-probe") || die "预检请求没有发出去：${ENDPOINT}"
  other=$(header_value "$headers" 'access-control-allow-origin')
  if [ -n "$other" ]; then
    say "注意：没有列出的来源也被放行了（服务端没有按 ${ORIGINS} 限制来源）。本地开发不受影响，但比线上宽松。"
  else
    say "跨域预检：没有列出的来源被拒绝"
  fi
fi

say "对象存储初始化完成：${ENDPOINT}"
