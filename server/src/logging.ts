export type LogLevel = "debug" | "info" | "warn" | "error"

export interface Logger {
  readonly level: LogLevel
  debug(message: string, fields?: Readonly<Record<string, unknown>>): void
  info(message: string, fields?: Readonly<Record<string, unknown>>): void
  warn(message: string, fields?: Readonly<Record<string, unknown>>): void
  error(message: string, fields?: Readonly<Record<string, unknown>>): void
  child(fields: Readonly<Record<string, unknown>>): Logger
}

const ORDER: Readonly<Record<LogLevel, number>> = { debug: 10, info: 20, warn: 30, error: 40 }

const replacer = (_key: string, value: unknown): unknown => {
  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
      stack: value.stack,
      ...(value.cause ? { cause: value.cause } : {}),
    }
  }
  if (typeof value === "bigint") return value.toString()
  return value
}

export const createLogger = (level: LogLevel, fields: Readonly<Record<string, unknown>> = {}): Logger => {
  const write = (
    messageLevel: LogLevel,
    message: string,
    extra?: Readonly<Record<string, unknown>>,
  ): void => {
    if (ORDER[messageLevel] < ORDER[level]) return
    const record: Record<string, unknown> = {
      time: new Date().toISOString(),
      level: messageLevel,
      msg: message,
      ...fields,
      ...extra,
    }
    try {
      process.stderr.write(`${JSON.stringify(record, replacer)}\n`)
    } catch {
      process.stderr.write(
        `${JSON.stringify({ time: new Date().toISOString(), level: messageLevel, msg: message })}\n`,
      )
    }
  }

  return {
    level,
    debug: (message, extra) => write("debug", message, extra),
    info: (message, extra) => write("info", message, extra),
    warn: (message, extra) => write("warn", message, extra),
    error: (message, extra) => write("error", message, extra),
    child: (extra) => createLogger(level, { ...fields, ...extra }),
  }
}
