# syntax=docker/dockerfile:1
# 构建上下文必须是仓库根（含 apps/ 与 apps/node_modules）。
# .dockerignore 随 Dockerfile 放在 apps/server/，用 --ignorefile 显式指定：
#   docker build -f apps/server/Dockerfile --ignorefile apps/server/.dockerignore \
#     -t OrangeAI .
# 镜像只提供 server；webapp 由同一进程托管，托盘壳逻辑不进容器。

FROM oven/bun:1.4.5 AS builder
WORKDIR /repo

# workspace 清单先行，命中依赖缓存
COPY apps/package.json apps/bun.lock ./
COPY apps/server/package.json ./server/
COPY apps/web/package.json ./web/
COPY apps/tsconfig.base.json ./
RUN cd /repo && bun install --frozen-lockfile

# 源码与出厂配置模板
COPY apps/ ./
RUN cd /repo && bun run webapp:build

FROM oven/bun:1.4.5-slim AS runtime
WORKDIR /app

# 运行期依赖（node_modules 为 .bun 实体 + 符号链接，整目录复制）
COPY --from=builder /repo/node_modules ./node_modules
COPY --from=builder /repo/package.json ./package.json
COPY --from=builder /repo/bun.lock ./bun.lock
COPY --from=builder /repo/server ./server
COPY --from=builder /repo/web/dist ./web/dist

# 出厂配置模板直接落到应用根的 .config/opencode（opencode 官方 ~），镜像内即齐全。
COPY --from=builder /repo/server/resources/.config/opencode /app/.config/opencode

# 所有路径由 launcher 注入；server 只认 APP_ROOT，opencode 的 ~ 映射到它。
# 默认只绑定容器内回环地址：需要端口映射时显式注入 HOST=0.0.0.0、
# ALLOW_REMOTE=true 与 EDGE_AUTH_TOKEN，否则 server 会拒绝启动。
ENV APP_ROOT=/app \
    WEB_APP=/app/web/dist \
    PORT=34096 \
    HOST=127.0.0.1 \
    NODE_ENV=production
# 不要直接把 34096 暴露到公网；对外访问应经反向代理限制路由并启用边缘令牌。

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD bun -e "const port=process.env.PORT||'34096'; const r=await fetch('http://127.0.0.1:'+port+'/health'); process.exit(r.ok?0:1)"

CMD ["bun", "server/src/index.ts"]
