import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import type { AppConfig } from "../config.ts"
import type { Logger } from "../logging.ts"
import {
  UpdateError,
  createUpdateService,
  type UpdateService,
  type UpdateServiceOptions,
} from "../update/service.ts"

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

const handleError = (reply: FastifyReply, error: unknown): FastifyReply => {
  if (error instanceof UpdateError) {
    return reply.status(error.status).send({
      ok: false,
      error: error.code,
      message: error.message,
    })
  }
  throw error
}

export interface RegisterUpdateRoutesOptions {
  readonly config: AppConfig
  readonly logger: Logger
  /** 测试注入（默认取进程环境与平台）。 */
  readonly serviceOptions?: Partial<Omit<UpdateServiceOptions, "appRoot" | "logger">>
}

/**
 * 应用内更新原子接口（桌面壳模式）：
 * - GET  /api/update/capability  当前运行方式是否支持应用内安装
 * - GET  /api/update/status      指定版本的下载 / 暂存 / 安装状态（进度轮询）
 * - POST /api/update/download    开始下载并校验，暂存更新包
 * - POST /api/update/cancel      取消正在进行的下载
 * - POST /api/update/install     应用已暂存的更新包并重启
 */
export const registerUpdateRoutes = (
  app: FastifyInstance,
  options: RegisterUpdateRoutesOptions,
): UpdateService => {
  const service = createUpdateService({
    appRoot: options.config.appRoot,
    logger: options.logger,
    ...options.serviceOptions,
  })

  app.get("/api/update/capability", async () => await service.capability())

  app.get("/api/update/status", async (request: FastifyRequest) => {
    const query = asRecord(request.query)
    const version = typeof query.version === "string" && query.version.trim() ? query.version.trim() : undefined
    return await service.status(version)
  })

  app.post("/api/update/download", async (request, reply) => {
    try {
      return await service.startDownload(request.body)
    } catch (error) {
      return handleError(reply, error)
    }
  })

  app.post("/api/update/cancel", async () => await service.cancel())

  app.post("/api/update/install", async (request, reply) => {
    const body = asRecord(request.body)
    try {
      return await service.install(body.version)
    } catch (error) {
      return handleError(reply, error)
    }
  })

  return service
}
