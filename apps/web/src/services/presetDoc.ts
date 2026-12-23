/**
 * 空消息面板的 MDX 预设，按 URL 从 web 静态资源读取。
 *
 * session / task / video / coding 共用同一套交互，只是进入时的默认专家不同；
 * 各自的空态文案放在 `public/presets/<key>.mdx`，由路径名映射：
 *   /session*  -> session.mdx
 *   /task*     -> task.mdx
 *   /video*    -> video.mdx
 *   /coding*   -> coding.mdx
 *   /creative* -> creative.mdx
 */
export type PresetKey = "session" | "task" | "video" | "coding" | "game" | "creative" | "testing" | "agents"

const FILES: Readonly<Record<PresetKey, string>> = {
  session: "session.mdx",
  task: "task.mdx",
  video: "video.mdx",
  coding: "coding.mdx",
  game: "game.mdx",
  creative: "creative.mdx",
  testing: "testing.mdx",
  agents: "agents.mdx",
}

export const presetKeyForPath = (pathname: string): PresetKey => {
  if (pathname.startsWith("/task")) return "task"
  if (pathname.startsWith("/video")) return "video"
  if (pathname.startsWith("/coding")) return "coding"
  if (pathname.startsWith("/game")) return "game"
  if (pathname.startsWith("/creative")) return "creative"
  if (pathname.startsWith("/testing")) return "testing"
  if (/^\/(agents|skills|plugins|mcps)/.test(pathname)) return "agents"
  return "session"
}

/** 文件缺失或为空是正常的，返回 null 让 UI 静默降级。 */
export const loadPresetDoc = async (key: PresetKey): Promise<string | null> => {
  const response = await fetch(`/presets/${FILES[key]}`, { cache: "no-store" })
  if (!response.ok) return null
  const source = await response.text()
  return source.trim().length > 0 ? source : null
}
