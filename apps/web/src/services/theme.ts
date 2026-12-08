import { createSignal, onCleanup } from "solid-js"

export type ThemeMode = "system" | "light" | "dark"

const STORAGE_KEY = "theme"
const LIGHT_META = "#f7f2ea"
const DARK_META = "#1a1714"

const systemDark = (): MediaQueryList => window.matchMedia("(prefers-color-scheme: dark)")

const readMode = (): ThemeMode => {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY)
    return value === "light" || value === "dark" ? value : "system"
  } catch {
    return "system"
  }
}

const [themeMode, setThemeModeSignal] = createSignal<ThemeMode>(readMode())

/** 当前主题模式（跟随系统 / 浅色 / 深色），供设置面板展示与切换。 */
export const themeModeSignal = themeMode

/** 解析当前实际生效的深浅色。 */
export const isDark = (): boolean => {
  const mode = themeMode()
  return mode === "dark" || (mode === "system" && systemDark().matches)
}

/** 主题变化事件名，供终端等非 CSS 组件订阅更新自身主题。 */
export const THEME_CHANGE_EVENT = "OrangeAI:theme-change"

/** 把当前主题应用到 <html>（data-theme + colorScheme + theme-color meta）。 */
const applyTheme = (): void => {
  const dark = isDark()
  const root = document.documentElement
  root.dataset.theme = dark ? "dark" : "light"
  root.style.colorScheme = dark ? "dark" : "light"
  document.querySelector('meta[name="theme-color"]')?.setAttribute(
    "content",
    dark ? DARK_META : LIGHT_META,
  )
  window.dispatchEvent(new CustomEvent(THEME_CHANGE_EVENT, { detail: { dark } }))
}

/** 读取当前是否为暗色，供非 CSS 组件初始化时取主题。 */
export const currentIsDark = isDark

/** 切换主题模式；system 会清除存储值以便跟随系统。 */
export const setThemeMode = (mode: ThemeMode): void => {
  setThemeModeSignal(mode)
  try {
    if (mode === "system") window.localStorage.removeItem(STORAGE_KEY)
    else window.localStorage.setItem(STORAGE_KEY, mode)
  } catch {
    // 存储不可用时仍可在本次会话内切换
  }
  applyTheme()
}

/** 在应用挂载时调用：应用初始主题并监听系统偏好变化（仅跟随系统模式响应）。 */
export const initTheme = (): void => {
  applyTheme()
  const media = systemDark()
  const onChange = (): void => {
    if (themeMode() === "system") applyTheme()
  }
  media.addEventListener("change", onChange)
  onCleanup(() => media.removeEventListener("change", onChange))
}
