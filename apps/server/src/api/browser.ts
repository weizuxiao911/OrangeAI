import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import type { AppConfig } from "../config.ts"
import type { Logger } from "../logging.ts"
import { BrowserError, createBrowserService, type BrowserService } from "../browser/service.ts"

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

const stringOf = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined

const numberOf = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined

const handleError = (reply: FastifyReply, error: unknown): FastifyReply => {
  if (error instanceof BrowserError) {
    return reply.status(error.status).send({ ok: false, error: error.code, message: error.message })
  }
  if (error && typeof error === "object" && "code" in error) {
    const candidate = error as { code?: unknown; message?: unknown }
    if (candidate.code === "browser_not_found" || candidate.code === "browser_launch_failed") {
      return reply.status(503).send({
        ok: false,
        error: String(candidate.code),
        message: String(candidate.message ?? "浏览器不可用"),
      })
    }
  }
  throw error
}

const buttonOf = (value: unknown): "left" | "middle" | "right" | undefined => {
  if (value === "left" || value === "middle" || value === "right") return value
  return undefined
}

type BrowserActor = "agent" | "human"

const actorOf = (request: FastifyRequest): BrowserActor =>
  request.headers["x-orangeai-actor"] === "human" ? "human" : "agent"

/** 人工操作会自动接管；AI 工具调用在人工接管期间返回 409 human_control。 */
const prepareAction = (request: FastifyRequest, service: BrowserService): void => {
  if (actorOf(request) === "human") service.noteHumanInput()
  else service.assertAgentControl()
}

const registerScopeRoutes = (
  app: FastifyInstance,
  prefix: string,
  resolve: (request: FastifyRequest) => BrowserService,
): void => {
  const path = (suffix: string): string => `${prefix}${suffix}`

  app.get(path("/status"), async (request, reply) => {
    try {
      return await resolve(request).status()
    } catch (error) {
      return handleError(reply, error)
    }
  })

  app.get(path("/state"), async (request, reply) => {
    try {
      return await resolve(request).state()
    } catch (error) {
      return handleError(reply, error)
    }
  })

  app.post(path("/open"), async (request, reply) => {
    const url = stringOf(asRecord(request.body).url)
    try {
      if (!url) throw new BrowserError("invalid_url", "url is required", 400)
      const service = resolve(request)
      prepareAction(request, service)
      return await service.open(url)
    } catch (error) {
      return handleError(reply, error)
    }
  })

  app.post(path("/navigate"), async (request, reply) => {
    const url = stringOf(asRecord(request.body).url)
    try {
      if (!url) throw new BrowserError("invalid_url", "url is required", 400)
      const service = resolve(request)
      prepareAction(request, service)
      return await service.navigate(url)
    } catch (error) {
      return handleError(reply, error)
    }
  })

  app.post(path("/reload"), async (request, reply) => {
    try {
      const service = resolve(request)
      prepareAction(request, service)
      return await service.reload()
    } catch (error) {
      return handleError(reply, error)
    }
  })

  app.post(path("/back"), async (request, reply) => {
    try {
      const service = resolve(request)
      prepareAction(request, service)
      return await service.back()
    } catch (error) {
      return handleError(reply, error)
    }
  })

  app.post(path("/forward"), async (request, reply) => {
    try {
      const service = resolve(request)
      prepareAction(request, service)
      return await service.forward()
    } catch (error) {
      return handleError(reply, error)
    }
  })

  app.post(path("/control"), async (request, reply) => {
    const mode = asRecord(request.body).mode
    if (mode !== "agent" && mode !== "human") {
      return handleError(reply, new BrowserError("invalid_args", "mode must be agent or human", 400))
    }
    try {
      return resolve(request).setControl(mode)
    } catch (error) {
      return handleError(reply, error)
    }
  })

  app.get(path("/snapshot"), async (request, reply) => {
    try {
      return await resolve(request).snapshot()
    } catch (error) {
      return handleError(reply, error)
    }
  })

  app.post(path("/click"), async (request, reply) => {
    const body = asRecord(request.body)
    const ref = stringOf(body.ref)
    const x = numberOf(body.x)
    const y = numberOf(body.y)
    try {
      const service = resolve(request)
      prepareAction(request, service)
      return await service.click({
        ...(ref === undefined ? {} : { ref }),
        ...(x === undefined ? {} : { x }),
        ...(y === undefined ? {} : { y }),
      })
    } catch (error) {
      return handleError(reply, error)
    }
  })

  app.post(path("/resize"), async (request, reply) => {
    const body = asRecord(request.body)
    const width = numberOf(body.width)
    const height = numberOf(body.height)
    try {
      if (width === undefined || height === undefined) {
        throw new BrowserError("invalid_args", "width and height are required", 400)
      }
      return await resolve(request).resize(width, height)
    } catch (error) {
      return handleError(reply, error)
    }
  })

  app.post(path("/mouse"), async (request, reply) => {
    const body = asRecord(request.body)
    const action = stringOf(body.action)
    const x = numberOf(body.x)
    const y = numberOf(body.y)
    const button = buttonOf(body.button)
    const clickCount = numberOf(body.clickCount)
    const deltaX = numberOf(body.deltaX)
    const deltaY = numberOf(body.deltaY)
    const modifiers = numberOf(body.modifiers)
    const buttons = numberOf(body.buttons)
    try {
      if (action !== "move" && action !== "down" && action !== "up" && action !== "wheel") {
        throw new BrowserError("invalid_args", "action must be move, down, up or wheel", 400)
      }
      if (x === undefined || y === undefined) {
        throw new BrowserError("invalid_args", "x and y are required", 400)
      }
      const service = resolve(request)
      // 悬停移动不会触发接管；按下/松开/滚轮等真实操作才切换人工接管。
      if (action !== "move") prepareAction(request, service)
      return await service.pointer({
        action,
        x,
        y,
        ...(button === undefined ? {} : { button }),
        ...(clickCount === undefined ? {} : { clickCount }),
        ...(deltaX === undefined ? {} : { deltaX }),
        ...(deltaY === undefined ? {} : { deltaY }),
        ...(modifiers === undefined ? {} : { modifiers }),
        ...(buttons === undefined ? {} : { buttons }),
      })
    } catch (error) {
      return handleError(reply, error)
    }
  })

  app.post(path("/fill"), async (request, reply) => {
    const body = asRecord(request.body)
    const ref = stringOf(body.ref)
    const text = stringOf(body.text) ?? ""
    try {
      if (!ref) throw new BrowserError("invalid_args", "ref is required", 400)
      const service = resolve(request)
      prepareAction(request, service)
      return await service.fill(ref, text)
    } catch (error) {
      return handleError(reply, error)
    }
  })

  app.post(path("/type"), async (request, reply) => {
    const text = stringOf(asRecord(request.body).text) ?? ""
    try {
      const service = resolve(request)
      prepareAction(request, service)
      return await service.type(text)
    } catch (error) {
      return handleError(reply, error)
    }
  })

  app.post(path("/press"), async (request, reply) => {
    const body = asRecord(request.body)
    const key = stringOf(body.key)
    const code = stringOf(body.code)
    const modifiers = numberOf(body.modifiers)
    try {
      if (!key) throw new BrowserError("invalid_args", "key is required", 400)
      const service = resolve(request)
      prepareAction(request, service)
      return await service.press(key, {
        ...(code === undefined ? {} : { code }),
        ...(modifiers === undefined ? {} : { modifiers }),
      })
    } catch (error) {
      return handleError(reply, error)
    }
  })

  app.post(path("/evaluate"), async (request, reply) => {
    const expression = stringOf(asRecord(request.body).expression)
    try {
      if (!expression) throw new BrowserError("invalid_args", "expression is required", 400)
      const service = resolve(request)
      prepareAction(request, service)
      return await service.evaluate(expression)
    } catch (error) {
      return handleError(reply, error)
    }
  })

  app.post(path("/wait"), async (request, reply) => {
    const body = asRecord(request.body)
    const selector = stringOf(body.selector)
    const text = stringOf(body.text)
    const url = stringOf(body.url)
    const timeoutMs = numberOf(body.timeoutMs)
    try {
      return await resolve(request).waitFor({
        ...(selector === undefined ? {} : { selector }),
        ...(text === undefined ? {} : { text }),
        ...(url === undefined ? {} : { url }),
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
      })
    } catch (error) {
      return handleError(reply, error)
    }
  })

  app.get(path("/screenshot"), async (request, reply) => {
    const query = asRecord(request.query)
    const fullPage = query.fullPage === "1" || query.fullPage === "true"
    try {
      const captured = await resolve(request).screenshot({ fullPage, keep: false })
      reply.type(captured.contentType).header("cache-control", "private, no-store")
      return reply.send(captured.bytes)
    } catch (error) {
      return handleError(reply, error)
    }
  })

  app.post(path("/screenshot"), async (request, reply) => {
    const body = asRecord(request.body)
    try {
      const captured = await resolve(request).screenshot({ fullPage: body.fullPage === true, keep: true })
      return {
        ok: true,
        path: captured.path,
        mime: captured.contentType,
        bytes: captured.bytes.length,
      }
    } catch (error) {
      return handleError(reply, error)
    }
  })

  app.get(path("/logs"), async (request, reply) => {
    try {
      return await resolve(request).logsList()
    } catch (error) {
      return handleError(reply, error)
    }
  })

  app.post(path("/close"), async (request, reply) => {
    try {
      await resolve(request).close()
      return { ok: true }
    } catch (error) {
      return handleError(reply, error)
    }
  })
}

export interface BrowserRouteServices {
  /** AI 自动化浏览器（插件 web.* 使用）：/api/browser/* */
  readonly agent: BrowserService
  /** 用户浏览器的独立页面：/api/browser/user/*，与 AI 浏览器隔离 */
  readonly user: BrowserService
}

export const registerBrowserRoutes = (
  app: FastifyInstance,
  options: { readonly config: AppConfig; readonly logger: Logger },
): BrowserRouteServices => {
  const agent = createBrowserService(options.config, options.logger, "agent", "default")
  const user = createBrowserService(options.config, options.logger, "user")
  const sessions = new Map<string, BrowserService>()
  const sessionService = (raw: string): BrowserService => {
    const id = raw.trim()
    if (id.length === 0 || id === "default") return agent
    let service = sessions.get(id)
    if (!service) {
      service = createBrowserService(options.config, options.logger, "agent", id)
      sessions.set(id, service)
    }
    return service
  }
  registerScopeRoutes(app, "/api/browser", () => agent)
  registerScopeRoutes(app, "/api/browser/s/:sessionID", (request) => {
    const params = request.params as { readonly sessionID?: unknown }
    return sessionService(typeof params.sessionID === "string" ? params.sessionID : "default")
  })
  registerScopeRoutes(app, "/api/browser/user", () => user)
  app.addHook("onClose", async () => {
    const all = [agent, ...sessions.values(), user]
    await Promise.all(all.map((service) => service.dispose().catch(() => undefined)))
  })
  return { agent, user }
}
