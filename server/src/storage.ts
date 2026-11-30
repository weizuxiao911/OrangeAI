import { mkdirSync } from "node:fs"
import { join } from "node:path"
import type { AppConfig } from "./config.ts"

/**
 * Point OpenCode's global paths at the application data root.
 *
 * `global-roots` reads these variables when the SDK is first imported, so this
 * must run before `./host.ts` or `./server.ts` is loaded. Never set HOME or
 * XDG_CONFIG_HOME here: HOME would move user projects and git config, while
 * XDG_CONFIG_HOME is read by unrelated tools such as git.
 */
export const applyOpenCodeEnvironment = (config: AppConfig): void => {
  const dataHome = join(config.dataRoot, ".local", "share")
  const stateHome = join(config.dataRoot, ".local", "state")
  const cacheHome = join(config.dataRoot, ".cache")

  for (const directory of [config.configDir, dataHome, stateHome, cacheHome]) {
    mkdirSync(directory, { recursive: true })
  }

  process.env.OPENCODE_CONFIG_DIR = config.configDir
  process.env.XDG_DATA_HOME = dataHome
  process.env.XDG_STATE_HOME = stateHome
  process.env.XDG_CACHE_HOME = cacheHome
}
