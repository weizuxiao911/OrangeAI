import type { Logger } from "./logging.ts"

/**
 * Keeps the service alive when an isolated promise or callback misbehaves.
 * Requests are still isolated by Fastify's error handler; these guards only
 * catch failures that escaped every request boundary.
 */
export const installProcessGuards = (logger: Logger): (() => void) => {
  let exceptions = 0
  let windowStarted = Date.now()

  const onRejection = (reason: unknown): void => {
    logger.error("unhandled promise rejection", { error: reason })
  }

  const onException = (error: unknown): void => {
    const now = Date.now()
    if (now - windowStarted > 60_000) {
      exceptions = 0
      windowStarted = now
    }
    exceptions += 1
    logger.error("uncaught exception", {
      error,
      exceptionsInWindow: exceptions,
      ...(exceptions > 10 ? { degraded: true } : {}),
    })
  }

  const onWarning = (warning: Error): void => {
    logger.warn("process warning", { error: warning })
  }

  process.on("unhandledRejection", onRejection)
  process.on("uncaughtException", onException)
  process.on("warning", onWarning)

  return () => {
    process.off("unhandledRejection", onRejection)
    process.off("uncaughtException", onException)
    process.off("warning", onWarning)
  }
}
