# damox.dev 后台任务（worker）镜像。
#
# 构建上下文是仓库根目录：
#   docker build -f services/jobs/Dockerfile -t damox-jobs .
# 运行时需要的环境变量见 .env.example（DATABASE_URL、S3_*、ALERT_WEBHOOK_URL 等）。
FROM node:26-slim AS deps
WORKDIR /app
# 只复制清单文件，依赖层可以被缓存。工作区里用不到的包也要有清单，npm 才认这份锁文件。
COPY package.json package-lock.json ./
COPY packages/contracts/package.json packages/contracts/
COPY services/api/package.json services/api/
COPY services/jobs/package.json services/jobs/
COPY apps/web/package.json apps/web/
COPY tests/e2e/package.json tests/e2e/
RUN npm ci --omit=dev --workspace @damox/jobs --workspace @damox/api --workspace @damox/contracts \
  && npm cache clean --force

FROM node:26-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json tsconfig.base.json ./
COPY packages/contracts ./packages/contracts
COPY services/api ./services/api
COPY services/jobs ./services/jobs
# 不以 root 身份运行。
USER node
WORKDIR /app/services/jobs
# 设置 PORT 后提供 /healthz，给容器平台做健康检查。
ENV PORT=8080
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# 直接用 node 启动（不经过 npm），进程才能收到 SIGTERM 并把手头的任务放回队列。
CMD ["node", "--import", "tsx", "src/worker.ts"]
