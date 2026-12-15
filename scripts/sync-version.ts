/**
 * Generate SemVer fields from the version contract's single source of truth.
 *
 * npm and Tauri require valid SemVer, so `000.001.000` is written as `0.1.0`
 * into package.json / tauri.conf.json. The canonical form stays in scripts/versions/.
 *
 *   bun run scripts/sync-version.ts            # uses the local platform
 *   bun run scripts/sync-version.ts macos      # explicit platform
 */

import { display, localPlatform, normalize } from "./version.ts"

const argv = process.argv.slice(2)
const platform = argv[0] && !argv[0].startsWith("--") ? argv[0] : localPlatform()

const versionFile = new URL(`./versions/${platform}.json`, import.meta.url)
const raw = await Bun.file(versionFile).text()
const parsed = JSON.parse(raw) as { version?: unknown }
if (typeof parsed.version !== "string") {
  throw new Error(`scripts/versions/${platform}.json 缺少 version`)
}
const semver = display(normalize(parsed.version))

const patch = async (url: URL): Promise<void> => {
  const text = await Bun.file(url).text()
  const json = JSON.parse(text) as Record<string, unknown>
  if (typeof json.version !== "string") throw new Error(`${url.pathname} 缺少 version`)
  const pattern = new RegExp(
    `("version"\\s*:\\s*")${json.version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(")`,
  )
  if (!pattern.test(text)) throw new Error(`${url.pathname} 未找到可替换的 version`)
  const next = text.replace(pattern, (_match: string, prefix: string, suffix: string) =>
    `${prefix}${semver}${suffix}`,
  )
  await Bun.write(url, next)
}

await patch(new URL("../apps/package.json", import.meta.url))
await patch(new URL("../apps/desktop/src-tauri/tauri.conf.json", import.meta.url))

// 托盘壳的显示版本来自 env!("CARGO_PKG_VERSION")，必须同步 Cargo.toml。
const patchCargo = async (url: URL): Promise<void> => {
  const text = await Bun.file(url).text()
  const pattern = /(^\[package\][\s\S]*?^version\s*=\s*")[^"]+(")/m
  if (!pattern.test(text)) throw new Error(`${url.pathname} 未找到可替换的 version`)
  await Bun.write(url, text.replace(pattern, (_match, prefix: string, suffix: string) => `${prefix}${semver}${suffix}`))
}
await patchCargo(new URL("../apps/desktop/src-tauri/Cargo.toml", import.meta.url))
console.log(`synced ${platform} ${semver}`)
