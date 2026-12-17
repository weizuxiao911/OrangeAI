import { loadConfig } from "./config.ts"
import { createLogger } from "./logging.ts"
import { installProcessGuards } from "./runtime.ts"
import { applyOpenCodeEnvironment } from "./storage.ts"
import { syncFactoryPresets } from "./presets.ts"

const main = async (): Promise<void> => {
  const config = await loadConfig()
  await applyOpenCodeEnvironment(config)
  const [{ createEmbeddedHost }, { createServer }] = await Promise.all([
    import("./host.ts"),
    import("./server.ts"),
  ])
  const logger = createLogger(config.logLevel, { service: "OrangeAI" })
  const uninstallGuards = installProcessGuards(logger)
  logger.info("starting OrangeAI", {
    hostname: config.hostname,
    port: config.port,
    workspace: config.appRoot,
    webappDir: config.webappDir,
  })
  if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(config.hostname)) {
    logger.warn("edge auth is disabled while binding a non-loopback address", {
      hostname: config.hostname,
    })
  }

  // 出厂预设是系统级基线：随包升级并覆盖同名出厂文件，用户自己的文件不动。
  const synced = await syncFactoryPresets({ configDir: config.configDir })
  logger.info("factory presets synced", {
    added: synced.added.length,
    updated: synced.updated.length,
    removed: synced.removed.length,
    kept: synced.kept.length,
  })

  const host = await createEmbeddedHost(config, logger)
  const server = await createServer({ host, config, logger })
  const address = await server.listen()

  logger.info("service listening", {
    address,
    openapi: "/openapi.json",
    events: "/api/event",
  })

  let closing = false
  const shutdown = async (signal: string): Promise<void> => {
    if (closing) return
    closing = true
    logger.info("shutting down", { signal })
    try {
      await server.close()
    } catch (error) {
      logger.error("http server close failed", { error })
    }
    try {
      await host.close()
    } catch (error) {
      logger.error("embedded host close failed", { error })
    } finally {
      uninstallGuards()
      process.exit(0)
    }
  }

  process.on("SIGINT", () => void shutdown("SIGINT"))
  process.on("SIGTERM", () => void shutdown("SIGTERM"))
}

main().catch((error) => {
  const logger = createLogger("error", { service: "OrangeAI" })
  logger.error("failed to start", { error })
  process.exit(1)
})
