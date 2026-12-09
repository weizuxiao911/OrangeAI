/**
 * 空消息面板的 MDX 预设，按 URL 从 web 静态资源读取。
 *
 * dashboard / tasks / video 共用同一套交互，只是进入时的默认专家不同；
 * 各自的空态文案放在 `public/presets/<key>.mdx`，由路径名映射：
 *   /dashboard* -> dashboard.mdx
 *   /tasks*     -> tasks.mdx
 *   /video*     -> video.mdx
 */
export type PresetKey = "dashboard" | "tasks" | "video"

const FILES: Readonly<Record<PresetKey, string>> = {
  dashboard: "dashboard.mdx",
  tasks: "tasks.mdx",
  video: "video.mdx",
}

export const presetKeyForPath = (pathname: string): PresetKey => {
  if (pathname.startsWith("/tasks")) return "tasks"
  if (pathname.startsWith("/video")) return "video"
  return "dashboard"
}

/** 文件缺失或为空是正常的，返回 null 让 UI 静默降级。 */
export const loadPresetDoc = async (key: PresetKey): Promise<string | null> => {
  const response = await fetch(`/presets/${FILES[key]}`, { cache: "no-store" })
  if (!response.ok) return null
  const source = await response.text()
  return source.trim().length > 0 ? source : null
}
