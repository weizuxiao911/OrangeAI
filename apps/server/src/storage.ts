import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import type { AppConfig } from "./config.ts"

/**
 * 把进程 HOME 重定义为应用根（launcher 注入的 APP_ROOT = <用户家目录>/OrangeAI）：
 * 之后 OpenCode 的 `~` 就是这个应用根，所有子目录按官方 XDG 布局派生。
 *
 *   HOME/.config/opencode     配置（OPENCODE_CONFIG_DIR）
 *   HOME/.local/share/opencode 数据、log、repos（XDG_DATA_HOME）
 *   HOME/.local/state/opencode 状态（XDG_STATE_HOME）
 *   HOME/.cache/opencode       缓存、bin（XDG_CACHE_HOME）
 *   HOME/tmp/opencode          临时（TMPDIR）
 *
 * 同时显式重定义 5 个 XDG_* / TMPDIR 指向 HOME 下的官方路径，确保不依赖
 * os.homedir() 的读取时机。SDK 在模块导入时读取这些变量，故本函数必须在
 * host.ts / server.ts 加载前调用。
 *
 * 副作用：进程内 HOME 不再是真实家目录，git 配置、依赖家目录的工具会读
 * <应用根>/.gitconfig 等——这是把 HOME 重定义为应用根的固有结果。
 */
export const applyOpenCodeEnvironment = async (config: AppConfig): Promise<void> => {
  const home = config.appRoot
  const configHome = join(home, ".config")
  const dataHome = join(home, ".local", "share")
  const stateHome = join(home, ".local", "state")
  const cacheHome = join(home, ".cache")
  const tmpHome = join(home, "tmp")

  for (const directory of [
    join(configHome, "opencode"),
    dataHome,
    stateHome,
    cacheHome,
    tmpHome,
  ]) {
    await mkdir(directory, { recursive: true })
  }

  process.env.HOME = home
  process.env.XDG_CONFIG_HOME = configHome
  process.env.OPENCODE_CONFIG_DIR = join(configHome, "opencode")
  process.env.XDG_DATA_HOME = dataHome
  process.env.XDG_STATE_HOME = stateHome
  process.env.XDG_CACHE_HOME = cacheHome
  process.env.TMPDIR = tmpHome
}
