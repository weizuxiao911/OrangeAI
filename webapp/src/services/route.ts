/**
 * Session-scoped client routing.
 *
 * The server's SPA fallback already serves index.html for any extensionless
 * path (server/src/server.ts setNotFoundHandler), so `/ses_xxx` works without
 * touching the 178-operation contract. This module owns the small surface that
 * maps a session id to the browser URL and back.
 */

const SESSION_PATH = /^\/(ses_[^/]+)\/?$/
const CONFIG_PATH = /^\/config\/?$/
const WORKBENCH_HASH = "#workbench"

export interface WorkbenchLocation {
  readonly open: boolean
  readonly file?: string
  readonly dir?: string
}

/** Read the workbench state (open + current directory/file) from the URL hash. */
export const workbenchLocationFromURL = (): WorkbenchLocation => {
  const hash = window.location.hash
  if (!hash.startsWith(WORKBENCH_HASH)) return { open: false }
  const query = hash.slice(WORKBENCH_HASH.length).replace(/^\?/, "")
  const params = new URLSearchParams(query)
  const file = params.get("file") ?? undefined
  const dir = params.get("dir") ?? undefined
  return {
    open: true,
    ...(file ? { file } : {}),
    ...(dir ? { dir } : {}),
  }
}

/** Whether the workbench (right-side file area) is open, per URL hash. */
export const workbenchFromLocation = (): boolean => workbenchLocationFromURL().open

/** Persist the workbench directory and selected file in the URL hash. */
export const writeWorkbenchState = (state: {
  readonly open?: boolean
  readonly file?: string | undefined
  readonly dir?: string | undefined
}): void => {
  if (state.open === false) {
    writeWorkbenchHash(false)
    return
  }
  const params = new URLSearchParams()
  if (state.dir) params.set("dir", state.dir)
  if (state.file) params.set("file", state.file)
  const hash = `${WORKBENCH_HASH}${params.toString().length > 0 ? `?${params.toString()}` : ""}`
  if (window.location.hash === hash) return
  window.history.replaceState(
    window.history.state,
    "",
    `${window.location.pathname}${hash}`,
  )
}

/** Open/close the workbench via URL hash so refresh restores the layout. */
export const writeWorkbenchHash = (open: boolean): void => {
  const hash = open ? WORKBENCH_HASH : ""
  if (window.location.hash === hash) return
  window.history.replaceState(window.history.state, "", `${window.location.pathname}${hash}`)
}

/** Whether the current URL is the config workspace route. */
export const isConfigRoute = (): boolean => CONFIG_PATH.test(window.location.pathname)

/** Read the session id encoded in the current pathname, if any. */
export const sessionFromLocation = (): string | undefined => {
  const match = SESSION_PATH.exec(window.location.pathname)
  return match?.[1]
}

/** Navigate to the config workspace route. */
export const writeConfigURL = (): void => {
  if (window.location.pathname === "/config") return
  window.history.pushState({ chengziConfig: true }, "", "/config")
}

/** Replace the address with the canonical URL for a session (or root for none). */
export const writeSessionURL = (sessionID: string | undefined, mode: "push" | "replace" = "push"): void => {
  const path = sessionID === undefined ? "/" : `/${encodeURIComponent(sessionID)}`
  const target = `${path}${window.location.hash}`
  if (window.location.pathname === path) return
  const state = { chengziSession: sessionID ?? null }
  if (mode === "replace") window.history.replaceState(state, "", target)
  else window.history.pushState(state, "", target)
}

/** Subscribe to back/forward navigation. Returns an unsubscribe function. */
export const onSessionURLChange = (listener: (sessionID: string | undefined) => void): (() => void) => {
  const handler = (): void => listener(sessionFromLocation())
  window.addEventListener("popstate", handler)
  return () => window.removeEventListener("popstate", handler)
}
