/**
 * 工作目录变更订阅：`GET /api/fs/changes?directory=…&since=…`（短轮询）。
 *
 * 服务端递归监听目录并把变更合并为相对路径批次；客户端每秒轮询一次增量。
 * 刻意不用 SSE：`/api/event` 已经占一条长连接，每个工作区页签再挂一条 SSE
 * 会占满浏览器同源 HTTP/1.1 的 6 连接上限，多页签时刷新会一直转圈。
 */
export interface FsWatchHandlers {
  /** 相对被监听目录的一批变更路径。 */
  readonly onPaths: (paths: readonly string[]) => void
}

const POLL_INTERVAL_MS = 1200
const MAX_BACKOFF_MS = 5000

const wait = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal.aborted) {
      resolve()
      return
    }
    let timer: number | undefined
    const onAbort = (): void => {
      if (timer !== undefined) window.clearTimeout(timer)
      resolve()
    }
    timer = window.setTimeout(() => {
      signal.removeEventListener("abort", onAbort)
      resolve()
    }, ms)
    signal.addEventListener("abort", onAbort, { once: true })
  })

export const watchWorkspace = async (
  directory: string,
  handlers: FsWatchHandlers,
  signal: AbortSignal,
): Promise<void> => {
  let cursor: number | undefined
  let retry = 0
  while (!signal.aborted) {
    const params = new URLSearchParams({ directory })
    if (cursor !== undefined) params.set("since", String(cursor))
    try {
      const response = await fetch(`/api/fs/changes?${params.toString()}`, {
        headers: { accept: "application/json" },
        signal,
      })
      if (!response.ok) throw new Error(`${response.status} ${response.statusText}`)
      const payload = (await response.json()) as { cursor?: unknown; paths?: unknown }
      if (typeof payload.cursor === "number" && Number.isFinite(payload.cursor)) {
        cursor = payload.cursor
      }
      retry = 0
      if (Array.isArray(payload.paths)) {
        const paths = payload.paths.filter((item): item is string => typeof item === "string")
        if (paths.length > 0) handlers.onPaths(paths)
      }
      await wait(POLL_INTERVAL_MS, signal)
    } catch {
      if (signal.aborted) break
      retry += 1
      await wait(Math.min(1000 * retry, MAX_BACKOFF_MS), signal)
    }
  }
}
