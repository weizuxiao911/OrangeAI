/**
 * Version contract v1 — the single source of truth lives in scripts/versions/<platform>.json.
 *
 * Canonical form: MAJOR.MINOR.PATCH, each segment exactly 3 digits, left padded
 * (000.001.000). Display / release-tag form drops leading zeros (v0.1.0).
 * Versions are monotonic per platform and never reused or backfilled.
 * Exception: a version not yet published to GitHub Releases may be rebuilt
 * locally under the same number (see AGENTS.md).
 *
 * Run `bun run scripts/version.ts --help` for the CLI.
 */

import { fileURLToPath } from "node:url"

const VERSION_PATTERN = /^\d{3}\.\d{3}\.\d{3}$/
const TAG_PATTERN = /^([a-z]+)-([a-z0-9]+)-v(\d{1,3}\.\d{1,3}\.\d{1,3})$/i
const ROOT = fileURLToPath(new URL("..", import.meta.url))

export type Part = "major" | "minor" | "patch"

export interface ParsedTag {
  readonly platform: string
  readonly arch: string
  readonly version: string
}

export const isValid = (version: string): boolean => VERSION_PATTERN.test(version)

export const normalize = (value: string): string => {
  const clean = value.trim().replace(/^v/i, "")
  const parts = clean.split(".")
  if (parts.length !== 3) throw new Error(`版本号必须有三段：${value}`)
  const normalized = parts.map((part) => {
    if (!/^\d{1,3}$/.test(part)) throw new Error(`版本号段必须是 0-999 的整数：${value}`)
    const parsed = Number.parseInt(part, 10)
    if (parsed > 999) throw new Error(`版本号段超出 999：${value}`)
    return String(parsed).padStart(3, "0")
  })
  const result = normalized.join(".")
  if (!isValid(result)) throw new Error(`版本号格式非法：${value}`)
  return result
}

export const display = (version: string): string =>
  normalize(version)
    .split(".")
    .map((part) => String(Number.parseInt(part, 10)))
    .join(".")

/** Compare canonical versions; returns > 0 when left is newer. */
export const compare = (left: string, right: string): number => {
  const a = normalize(left).split(".").map((part) => Number.parseInt(part, 10))
  const b = normalize(right).split(".").map((part) => Number.parseInt(part, 10))
  for (let index = 0; index < 3; index += 1) {
    const diff = a[index]! - b[index]!
    if (diff !== 0) return diff
  }
  return 0
}

export const bump = (version: string, part: Part): string => {
  const segments = normalize(version).split(".").map((item) => Number.parseInt(item, 10))
  const index = part === "major" ? 0 : part === "minor" ? 1 : 2
  for (let cursor = index; cursor >= 0; cursor -= 1) {
    segments[cursor] = segments[cursor]! + 1
    if (segments[cursor]! <= 999) break
    segments[cursor] = 0
    if (cursor === 0) throw new Error("版本号已到 999.999.999，无法继续递增")
  }
  return segments.map((item) => String(item).padStart(3, "0")).join(".")
}

export const parseTag = (tag: string): ParsedTag => {
  const match = TAG_PATTERN.exec(tag)
  if (!match) throw new Error(`tag 格式非法（应为 <platform>-<arch>-v<version>）：${tag}`)
  return {
    platform: match[1]!.toLowerCase(),
    arch: match[2]!.toLowerCase(),
    version: normalize(match[3]!),
  }
}

export const formatTag = (platform: string, arch: string, version: string): string =>
  `${platform.toLowerCase()}-${arch.toLowerCase()}-v${display(version)}`

const readVersionFile = async (platform: string): Promise<string> => {
  const file = new URL(`./versions/${platform}.json`, import.meta.url)
  const raw = await Bun.file(file).text()
  const parsed = JSON.parse(raw) as { version?: unknown }
  if (typeof parsed.version !== "string") throw new Error(`scripts/versions/${platform}.json 缺少 version`)
  return normalize(parsed.version)
}

/** Local platform whose version file is authoritative for this checkout. */
export const localPlatform = (): string =>
  process.platform === "darwin" ? "macos" : process.platform === "win32" ? "windows" : process.platform

const requireArg = (value: string | undefined, name: string): string => {
  if (value === undefined || value.length === 0) throw new Error(`缺少参数：${name}`)
  return value
}

const run = async (): Promise<void> => {
  const [command, ...args] = process.argv.slice(2)
  if (!command || command === "--help" || command === "-h") {
    console.log(
      [
        "用法: bun run scripts/version.ts <command> [args]",
        "  validate <version>                 校验规范版本（000.001.000）",
        "  normalize <version>                规范化（v0.1.0 → 000.001.000）",
        "  display <version>                  去前导零（000.001.000 → 0.1.0）",
        "  compare <left> <right>             比较版本，返回 -1/0/1",
        "  bump <version> <major|minor|patch> 递增（含进位）",
        "  parse-tag <tag>                    解析 <platform>-<arch>-v<version>",
        "  format-tag <platform> <arch> <v>   生成 tag",
        "  check [platform]                   校验版本文件与 package.json / tauri.conf.json",
        "  check-tag <tag>                    CI：校验 tag 与版本文件一致且版本只升不降",
      ].join("\n"),
    )
    return
  }

  switch (command) {
    case "validate": {
      const version = requireArg(args[0], "version")
      console.log(isValid(version) ? "ok" : "invalid")
      if (!isValid(version)) process.exitCode = 1
      return
    }
    case "normalize":
      console.log(normalize(requireArg(args[0], "version")))
      return
    case "display":
      console.log(display(requireArg(args[0], "version")))
      return
    case "compare": {
      const left = normalize(requireArg(args[0], "left"))
      const right = normalize(requireArg(args[1], "right"))
      const result = compare(left, right)
      console.log(result > 0 ? "1" : result < 0 ? "-1" : "0")
      return
    }
    case "bump": {
      const version = normalize(requireArg(args[0], "version"))
      const part = requireArg(args[1], "part") as Part
      if (!["major", "minor", "patch"].includes(part)) throw new Error(`未知段：${part}`)
      console.log(bump(version, part))
      return
    }
    case "parse-tag": {
      const parsed = parseTag(requireArg(args[0], "tag"))
      console.log(JSON.stringify(parsed))
      return
    }
    case "format-tag":
      console.log(
        formatTag(
          requireArg(args[0], "platform"),
          requireArg(args[1], "arch"),
          normalize(requireArg(args[2], "version")),
        ),
      )
      return
    case "check": {
      const expected = await readVersionFile(args[0] ?? localPlatform())
      const semver = display(expected)
      const pkg = JSON.parse(await Bun.file(new URL("../apps/package.json", import.meta.url)).text()) as {
        version?: unknown
      }
      const tauri = JSON.parse(
        await Bun.file(new URL("../apps/desktop/src-tauri/tauri.conf.json", import.meta.url)).text(),
      ) as { version?: unknown }
      if (pkg.version !== semver) throw new Error(`package.json version=${pkg.version}，应为 ${semver}`)
      const serverPkg = JSON.parse(
        await Bun.file(new URL("../apps/server/package.json", import.meta.url)).text(),
      ) as { version?: unknown }
      if (serverPkg.version !== semver) {
        throw new Error(`apps/server/package.json version=${serverPkg.version}，应为 ${semver}`)
      }
      const webPkg = JSON.parse(
        await Bun.file(new URL("../apps/web/package.json", import.meta.url)).text(),
      ) as { version?: unknown }
      if (webPkg.version !== semver) {
        throw new Error(`apps/web/package.json version=${webPkg.version}，应为 ${semver}`)
      }
      const appInfoText = await Bun.file(
        new URL("../apps/server/src/app-info.ts", import.meta.url),
      ).text()
      const fallback = /const APP_VERSION = normalizeVersion\(.*?\) \?\? "(\d{3}\.\d{3}\.\d{3})"/.exec(
        appInfoText,
      )?.[1]
      if (fallback !== expected) {
        throw new Error(`app-info.ts APP_VERSION fallback=${fallback}，应为 ${expected}`)
      }
      if (tauri.version !== semver) throw new Error(`tauri.conf.json version=${tauri.version}，应为 ${semver}`)
      const cargoText = await Bun.file(new URL("../apps/desktop/src-tauri/Cargo.toml", import.meta.url)).text()
      const cargoVersion = /^\[package\][\s\S]*?^version\s*=\s*"([^"]+)"/m.exec(cargoText)?.[1]
      if (cargoVersion !== semver) throw new Error(`Cargo.toml version=${cargoVersion}，应为 ${semver}`)
      console.log(`ok ${expected} (${semver})`)
      return
    }
    case "check-tag": {
      const tag = requireArg(args[0], "tag")
      const parsed = parseTag(tag)
      const expected = await readVersionFile(parsed.platform)
      if (compare(parsed.version, expected) !== 0) {
        throw new Error(`tag 版本 ${display(parsed.version)} 与 versions/${parsed.platform}.json 的 ${display(expected)} 不一致`)
      }
      const proc = Bun.spawn(["git", "tag", "-l", `${parsed.platform}-${parsed.arch}-v*`], {
        cwd: ROOT,
        stdout: "pipe",
      })
      const output = await new Response(proc.stdout).text()
      const previous = output
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 0 && line !== tag)
        .map(parseTag)
        .filter((item) => item.platform === parsed.platform && item.arch === parsed.arch)
      const max = previous.reduce<string | null>(
        (current, item) => (current === null || compare(item.version, current) > 0 ? item.version : current),
        null,
      )
      if (max !== null && compare(parsed.version, max) <= 0) {
        throw new Error(`版本回退或重用：${display(parsed.version)} 不高于已有 ${display(max)}`)
      }
      console.log(`ok ${tag}`)
      return
    }
    default:
      throw new Error(`未知命令：${command}`)
  }
}

if (import.meta.main) {
  await run().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}
