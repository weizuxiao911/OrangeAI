import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

/** 平台 / 架构标识（与发布 tag 一致）。 */
export const PLATFORM =
  process.platform === "darwin" ? "macos" : process.platform === "win32" ? "windows" : process.platform
export const ARCH = process.arch === "x64" ? "amd64" : process.arch

/**
 * 产品版本由 launcher 通过 APP_VERSION 注入（接受 0.3.12 或 000.003.012）。
 * server 不按自身位置推导、不读版本文件；未注入时回退到内置值，保证独立可启动。
 */
const normalizeVersion = (raw: string): string | undefined => {
  const parts = raw.trim().split(".")
  if (parts.length !== 3 || parts.some((part) => !/^\d{1,3}$/.test(part))) return undefined
  return parts.map((part) => part.padStart(3, "0")).join(".")
}

const APP_VERSION = normalizeVersion(process.env.APP_VERSION ?? "") ?? "000.004.010"

/** npm 风格显示版本（0.3.12）。 */
export const SERVICE_VERSION = APP_VERSION.split(".")
  .map((part) => String(Number.parseInt(part, 10)))
  .join(".")

/**
 * SDK 包版本，从实际安装的 @opencode/sdk/package.json 动态读取（不写死）。
 * SDK 的 app.version 有两个用途：/api/info 展示，以及推理请求的 User-Agent
 * （`opencode/<channel>/<version>/<name>`）。opencode.ai 免费层校验该 UA 的版本
 * 必须 ≥ 1.18.0，用产品版本 0.3.2 会被 426 拒绝。因此这里用 SDK 版本（2.4.3）。
 * 两种依赖布局都要兼容：bun 工作区把依赖链接到 apps/server/node_modules
 * （src 的上一级），npm 平铺布局 hoist 到 apps/node_modules（src 的上两级）；
 * 打包 payload 与开发期同构。
 */
const readSdkVersion = (): string => {
  const candidates = [
    new URL("../node_modules/@opencode/sdk/package.json", import.meta.url),
    new URL("../../node_modules/@opencode/sdk/package.json", import.meta.url),
  ]
  for (const url of candidates) {
    try {
      const parsed = JSON.parse(readFileSync(fileURLToPath(url), "utf8")) as { version?: unknown }
      if (typeof parsed.version === "string") return parsed.version
    } catch {
      // 该布局下不存在，尝试下一个候选路径
    }
  }
  return "unknown"
}

export const SDK_VERSION = readSdkVersion()

/** 传给 SDK `app` 选项：name 用于 /api/info 展示，version 用 SDK 版本以满足免费层。 */
export const APP_INFO = { name: "OrangeAI", version: SDK_VERSION } as const
