import type { IncomingMessage } from "node:http"
import type { FastifyInstance } from "fastify"
import { Effect } from "effect"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { Pty } from "@opencode/core/pty"
import { PtyProtocol } from "@opencode/core/pty/protocol"
import { WebSocketServer, WebSocket } from "ws"
import type { EmbeddedHost } from "../host.ts"
import type { AppConfig } from "../config.ts"
import { hasValidEdgeToken, isRequestAllowedByOrigin } from "../edge-guard.ts"
import type { Logger } from "../logging.ts"
import { resolveAllowedPath, workspaceRootsForHost } from "../workspace-access.ts"

const PTY_CONNECT_PATH = /^\/api\/pty\/([^/]+)\/connect\/?$/
const CONTROL_PREFIX = "\u0000"
const MAX_FRAME_BYTES = 1_024 * 1024

export interface PtySocketOptions {
  readonly host: EmbeddedHost
  readonly config: AppConfig
  readonly logger: Logger
}

const control = (payload: Readonly<Record<string, unknown>>): string =>
  `${CONTROL_PREFIX}${JSON.stringify(payload)}`

const directoryOf = (url: URL, config: AppConfig): string => {
  const explicit =
    url.searchParams.get("location[directory]") ??
    url.searchParams.get("directory") ??
    url.searchParams.get("location")
  if (explicit !== null && explicit.trim().length > 0) return explicit
  return config.workspaceRoots[0] ?? config.appRoot
}

const rejectUpgrade = (
  socket: import("node:stream").Duplex,
  status: number,
  reason: string,
): void => {
  try {
    socket.write(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
  } catch {
    // Socket may already be gone.
  }
  socket.destroy()
}

const cursorOf = (url: URL): number | undefined => {
  const raw = url.searchParams.get("cursor")
  if (raw === null) return undefined
  const value = Number(raw)
  return Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

/**
 * Official `pty.connect` is a raw WebSocket route. The in-memory SDK fetch
 * cannot upgrade, so the Fastify edge performs the upgrade itself and bridges
 * the socket to the host's location-scoped Pty service. HTTP `pty.create` and
 * `pty.update` still go through the normal 200-operation contract.
 */
export const registerPtyWebSocket = (
  app: FastifyInstance,
  options: PtySocketOptions,
): (() => void) => {
  const server = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME_BYTES })
  const clients = new Set<WebSocket>()

  const run = (socket: WebSocket, ptyID: string, directory: string, cursor: number | undefined): void => {
    let attachment: Pty.Attachment | undefined
    let closeRequested = false
    const pending: string[] = []
    let finish: () => void = () => undefined
    const done = new Promise<void>((resolve) => {
      finish = resolve
    })

    const send = (payload: string): void => {
      if (socket.readyState === WebSocket.OPEN) socket.send(payload)
    }

    const stop = (): void => {
      if (closeRequested) return
      closeRequested = true
      finish()
      attachment?.detach()
    }

    socket.on("message", (data, isBinary) => {
      const input = PtyProtocol.decodeInput(
        isBinary ? (data as Uint8Array) : data.toString(),
      )
      if (input === undefined) return
      if (attachment !== undefined) attachment.write(input)
      else pending.push(input)
    })
    socket.on("close", stop)
    socket.on("error", stop)

    void options.host.runtime
      .runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const locations = yield* LocationServiceMap.Service
            const ref = LocationServiceMap.canonical({
              directory: directory as Parameters<typeof LocationServiceMap.canonical>[0]["directory"],
            })
            yield* Effect.gen(function* () {
              const pty = yield* Pty.Service
              const open = yield* pty.attach(ptyID as Pty.ID, {
                ...(cursor === undefined ? {} : { cursor }),
                onData: (chunk) => send(chunk),
                onEnd: (event) =>
                  send(control({ type: "exit", exitCode: event.exitCode ?? null })),
              })
              attachment = open
              for (const chunk of PtyProtocol.chunks(open.replay)) send(chunk)
              send(control({ type: "ready", cursor: open.cursor }))
              open.activate()
              for (const input of pending.splice(0)) open.write(input)
              // Keep the location layer alive while the socket is attached.
              yield* Effect.promise(() => done)
            }).pipe(Effect.provide(locations.get(ref)))
          }),
        ),
      )
      .catch((error: unknown) => {
        if (closeRequested) return
        const message = error instanceof Error ? error.message : "终端连接失败"
        options.logger.warn("pty websocket failed", { ptyID, directory, error })
        send(control({ type: "error", message }))
        try {
          socket.close(1011, "terminal failed")
        } catch {
          // Socket may already be gone.
        }
        stop()
      })
  }

  const onUpgrade = (request: IncomingMessage, socket: import("node:stream").Duplex, head: Buffer): void => {
    let url: URL
    try {
      url = new URL(request.url ?? "/", "http://localhost")
    } catch {
      socket.destroy()
      return
    }
    const match = PTY_CONNECT_PATH.exec(url.pathname)
    if (!match) {
      // No other WebSocket routes exist on this edge.
      socket.destroy()
      return
    }
    // Apply the same Host/Origin guard as HTTP. Browser handshakes always
    // carry Origin; non-browser clients are still bound by the Host check and
    // (when configured) the edge token.
    if (!isRequestAllowedByOrigin(request, options.config)) {
      options.logger.warn("pty websocket rejected by origin guard", {
        host: request.headers.host,
        origin: request.headers.origin,
      })
      rejectUpgrade(socket, 403, "Forbidden")
      return
    }
    if (!hasValidEdgeToken(request, options.config)) {
      options.logger.warn("pty websocket rejected by edge token")
      rejectUpgrade(socket, 401, "Unauthorized")
      return
    }
    let ptyID: string
    try {
      ptyID = decodeURIComponent(match[1] ?? "")
    } catch {
      rejectUpgrade(socket, 400, "Bad Request")
      return
    }
    const directory = directoryOf(url, options.config)
    const cursor = cursorOf(url)
    void workspaceRootsForHost(options.host, options.config.workspaceRoots)
      .then(async (roots) => await resolveAllowedPath(directory, roots, roots[0]))
      .then((allowedDirectory) => {
        if (socket.destroyed) return
        server.handleUpgrade(request, socket, head, (client) => {
          clients.add(client)
          client.on("close", () => clients.delete(client))
          options.logger.debug("pty websocket connected", { ptyID, directory: allowedDirectory })
          run(client, ptyID, allowedDirectory, cursor)
        })
      })
      .catch(() => {
        options.logger.warn("pty websocket rejected by workspace guard", { directory })
        rejectUpgrade(socket, 403, "Forbidden")
      })
  }

  app.server.on("upgrade", onUpgrade)

  return () => {
    app.server.off("upgrade", onUpgrade)
    for (const client of clients) {
      try {
        client.terminate()
      } catch {
        // Ignore sockets already closing.
      }
    }
    clients.clear()
    try {
      server.close()
    } catch {
      // The server may already be closed.
    }
  }
}
