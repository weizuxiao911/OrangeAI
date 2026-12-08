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
ENV APP_ROOT=/app \
    WEB_APP=/app/web/dist \
    PORT=34096 \
    HOST=0.0.0.0 \
    NODE_ENV=production
# 容器内绑 0.0.0.0 是 docker 端口映射必需（项目源码默认仍只绑 127.0.0.1）。
# 无边缘鉴权：对外暴露前须在容器外自行加反向代理鉴权，不要直接公开 34096。

EXPOSE 34096

CMD ["bun", "server/src/index.ts"]
