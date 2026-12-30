import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import type { AppConfig } from "../config.ts"
import type { Logger } from "../logging.ts"
import { ComputerError, createComputerService, type ComputerService } from "../computer/service.ts"
import { sseCorsHeaders } from "./cors.ts"
import { sendSse } from "./sse.ts"

const numberFrom = (value: unknown): number | undefined => {
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : undefined
  }
  return undefined
}

const boolFrom = (value: unknown): boolean =>
  value === true || value === "1" || value === "true" || value === "yes"

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

const originOf = (request: FastifyRequest): string | null => {
  const origin = request.headers.origin
  if (Array.isArray(origin)) return origin[0] ?? null
  return origin ?? null
}

const handleError = (reply: FastifyReply, error: unknown): FastifyReply => {
  if (error instanceof ComputerError) {
    return reply.status(error.status).send({
      ok: false,
      error: error.code,
      message: error.message,
      ...error.extra,
    })
  }
  throw error
}

export const registerComputerRoutes = (
  app: FastifyInstance,
  options: { readonly config: AppConfig; readonly logger: Logger },
): ComputerService => {
  const service = createComputerService(options.config, options.logger)

  app.get("/api/computer/status", async (_request, reply) => {
    try {
      return await service.status()
    } catch (error) {
      return handleError(reply, error)
    }
  })

  app.post("/api/computer/request-permissions", async (request, reply) => {
    try {
      const body = asRecord(request.body)
      return await service.requestPermissions({ openSettings: body.openSettings === true })
    } catch (error) {
      return handleError(reply, error)
    }
  })

  app.get("/api/computer/windows", async (_request, reply) => {
    try {
      return await service.windows()
    } catch (error) {
      return handleError(reply, error)
    }
  })

  app.get("/api/computer/state", async () => service.state())

  app.post("/api/computer/control", async (request, reply) => {
    const body = asRecord(request.body)
    try {
      return { ok: true, state: service.setPaused(boolFrom(body.paused)) }
    } catch (error) {
      return handleError(reply, error)
    }
  })

  app.get("/api/computer/snapshot", async (request, reply) => {
    const query = asRecord(request.query)
    try {
      const pid = numberFrom(query.pid)
      const windowID = numberFrom(query.windowID)
      return await service.snapshot({
        ...(pid === undefined ? {} : { pid }),
        ...(windowID === undefined ? {} : { windowID }),
      })
    } catch (error) {
      return handleError(reply, error)
    }
  })

  app.get("/api/computer/screenshot", async (request, reply) => {
    const query = asRecord(request.query)
    try {
      const pid = numberFrom(query.pid)
      const windowID = numberFrom(query.windowID)
      const captured = await service.screenshot({
        ...(pid === undefined ? {} : { pid }),
        ...(windowID === undefined ? {} : { windowID }),
        fullScreen: boolFrom(query.fullScreen),
        maxWidth: numberFrom(query.maxWidth) ?? 1600,
      })
      reply.type(captured.contentType).header("cache-control", "private, no-store")
      return reply.send(captured.bytes)
    } catch (error) {
      return handleError(reply, error)
    }
  })

  app.post("/api/computer/screenshot", async (request, reply) => {
    const body = asRecord(request.body)
    try {
      const pid = numberFrom(body.pid)
      const windowID = numberFrom(body.windowID)
      const captured = await service.screenshot({
        ...(pid === undefined ? {} : { pid }),
        ...(windowID === undefined ? {} : { windowID }),
        fullScreen: boolFrom(body.fullScreen),
        maxWidth: numberFrom(body.maxWidth) ?? 1600,
        keep: true,
      })
      return {
        ok: true,
        path: captured.path,
        mime: captured.contentType,
        target: captured.target,
        bytes: captured.bytes.length,
      }
    } catch (error) {
      return handleError(reply, error)
    }
  })

  app.post("/api/computer/action", async (request, reply) => {
    const body = asRecord(request.body)
    try {
      return await service.action(body)
    } catch (error) {
      return handleError(reply, error)
    }
  })

  app.get("/api/computer/events", async (request, reply) => {
    const controller = new AbortController()
    const onClose = (): void => controller.abort()
    reply.raw.once("close", onClose)
    try {
      await sendSse(reply, service.subscribe(controller.signal), {
        signal: controller.signal,
        headers: sseCorsHeaders(options.config, originOf(request)),
        logger: options.logger,
      })
      return reply
    } finally {
      reply.raw.off("close", onClose)
    }
  })

  return service
}
