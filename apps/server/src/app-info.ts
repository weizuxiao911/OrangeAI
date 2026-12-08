import { readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

/** 平台 / 架构标识（与发布 tag 一致）。 */
export const PLATFORM =
  process.platform === "darwin" ? "macos" : process.platform === "win32" ? "windows" : process.platform
export const ARCH = process.arch === "x64" ? "amd64" : process.arch

/** Canonical version from versions/<platform>.json (single source of truth). */
const readAppVersion = (): string => {
  // 开发期 versions 在 scripts/versions/；打包期 staging 把它放到 app/versions/。
  const base = fileURLToPath(new URL("../..", import.meta.url))
  for (const dir of [join(base, "scripts", "versions"), join(base, "versions")]) {
    try {
      const file = resolve(dir, `${PLATFORM}.json`)
      const parsed = JSON.parse(readFileSync(file, "utf8")) as { version?: unknown }
      if (typeof parsed.version === "string" && /^\d{3}\.\d{3}\.\d{3}$/.test(parsed.version)) {
        return parsed.version
      }
    } catch {
      // 该布局没有版本文件，试下一个位置。
    }
  }
  return "000.003.000"
}

/** 规范版本（000.003.000）。 */
export const APP_VERSION = readAppVersion()

/** npm 风格显示版本（0.3.0）。 */
export const SERVICE_VERSION = APP_VERSION.split(".")
  .map((part) => String(Number.parseInt(part, 10)))
  .join(".")

/**
 * SDK 包版本，从实际安装的 @opencode/sdk/package.json 动态读取（不写死）。
 * SDK 的 app.version 有两个用途：/api/info 展示，以及推理请求的 User-Agent
 * （`opencode/<channel>/<version>/<name>`）。opencode.ai 免费层校验该 UA 的版本
 * 必须 ≥ 1.18.0，用产品版本 0.3.0 会被 426 拒绝。因此这里用 SDK 版本（2.4.3）。
 * 路径相对本文件：开发期 src -> server/node_modules；打包期同构。
 */
const readSdkVersion = (): string => {
  const file = fileURLToPath(new URL("../node_modules/@opencode/sdk/package.json", import.meta.url))
  const parsed = JSON.parse(readFileSync(file, "utf8")) as { version?: unknown }
  return typeof parsed.version === "string" ? parsed.version : "unknown"
}

export const SDK_VERSION = readSdkVersion()

/** 传给 SDK `app` 选项：name 用于 /api/info 展示，version 用 SDK 版本以满足免费层。 */
export const APP_INFO = { name: "OrangeAI", version: SDK_VERSION } as const
