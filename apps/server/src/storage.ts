import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import type { AppConfig } from "./config.ts"

/**
 * 保留进程 HOME 为真实用户家目录，只把 OpenCode 的运行时路径重定义到应用根
 * （launcher 注入 APP_ROOT）：
 *
 *   OPENCODE_CONFIG_DIR = <appRoot>/.config/opencode
 *   XDG_DATA_HOME       = <appRoot>/.local/share
 *   XDG_STATE_HOME      = <appRoot>/.local/state
 *   XDG_CACHE_HOME      = <appRoot>/.cache
 *   TMPDIR              = <appRoot>/tmp
 *
 * 不设 HOME、不设 XDG_CONFIG_HOME：HOME 仍是真实家目录，git / ssh / npm 等
 * 工具能读到用户配置；OpenCode 的配置由 OPENCODE_CONFIG_DIR 单独指定。
 * SDK 在模块导入时读取这些变量，故本函数必须在 host.ts / server.ts 加载前调用。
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

  process.env.OPENCODE_CONFIG_DIR = join(configHome, "opencode")
  process.env.XDG_DATA_HOME = dataHome
  process.env.XDG_STATE_HOME = stateHome
  process.env.XDG_CACHE_HOME = cacheHome
  process.env.TMPDIR = tmpHome
}
