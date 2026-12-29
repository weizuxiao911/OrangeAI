/**
 * AI 操作画面独立窗口的存活登记：独立窗口每 2s 刷新 localStorage 心跳；
 * 工作区/对话面板据此判断「这个会话已有独立操作窗口」，避免同时挂两份画面争抢 viewport，
 * 也避免 AI 动作时重复打开/抢占工作区。
 */
const KEY_PREFIX = "OrangeAI.agentBrowser.window."
const HEARTBEAT_MS = 2_000
const ALIVE_MS = 5_500

const keyOf = (sessionID: string): string => `${KEY_PREFIX}${sessionID}`

export const agentBrowserWindowRoute = (sessionID: string): string =>
  `/agent-browser/${encodeURIComponent(sessionID)}`

/** 打开/聚焦该会话的独立 AI 操作窗口（用户点击触发；不自动弹窗抢焦点）。 */
export const openAgentBrowserWindow = (sessionID: string): boolean => {
  const opened = window.open(
    agentBrowserWindowRoute(sessionID),
    `orangeai-agent-browser-${sessionID}`,
    "popup=yes,width=1280,height=860",
  )
  return opened !== null
}

export const markAgentBrowserWindowAlive = (sessionID: string): void => {
  try {
    window.localStorage.setItem(keyOf(sessionID), String(Date.now()))
  } catch {
    // localStorage 被禁用时只影响跨窗口协调，不影响独立窗口本身。
  }
}

export const clearAgentBrowserWindowAlive = (sessionID: string): void => {
  try {
    window.localStorage.removeItem(keyOf(sessionID))
  } catch {
    // ignore
  }
}

export const isAgentBrowserWindowAlive = (sessionID: string): boolean => {
  try {
    const raw = window.localStorage.getItem(keyOf(sessionID))
    if (!raw) return false
    const at = Number(raw)
    return Number.isFinite(at) && Date.now() - at < ALIVE_MS
  } catch {
    return false
  }
}

/** 独立窗口挂载期间维持心跳；返回清理函数。 */
export const keepAgentBrowserWindowAlive = (sessionID: string): (() => void) => {
  const beat = (): void => markAgentBrowserWindowAlive(sessionID)
  beat()
  const timer = window.setInterval(beat, HEARTBEAT_MS)
  const onPageHide = (): void => clearAgentBrowserWindowAlive(sessionID)
  window.addEventListener("pagehide", onPageHide)
  window.addEventListener("beforeunload", onPageHide)
  return () => {
    window.clearInterval(timer)
    window.removeEventListener("pagehide", onPageHide)
    window.removeEventListener("beforeunload", onPageHide)
    clearAgentBrowserWindowAlive(sessionID)
  }
}
