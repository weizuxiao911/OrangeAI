import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { dirname, join, relative, sep } from "node:path"
import { fileURLToPath } from "node:url"

/**
 * 出厂预设同步：包内 `.config/opencode` 是系统级基线，随版本升级；
 * 用户配置目录里的出厂文件始终被覆盖成包内版本（出厂设置总是生效），
 * 用户自己新增的文件一律不动（用户仅保留自己的）。
 *
 * 同步清单记录上次写入的出厂文件，用于删除已从包内移除的预设，
 * 避免旧版本残留继续生效。
 */

/** 出厂预设目录：开发期 apps/server/resources，打包后 <root>/server/resources。 */
export const factoryConfigDir = fileURLToPath(new URL("../resources/.config/opencode", import.meta.url))

export const manifestName = ".preset-manifest.json"

export interface PresetManifest {
  readonly version: 1
  readonly files: readonly string[]
}

export interface PresetSyncResult {
  readonly added: readonly string[]
  readonly updated: readonly string[]
  readonly removed: readonly string[]
  readonly kept: readonly string[]
}

const toPosix = (value: string): string => value.split(sep).join("/")

const walk = async (root: string, dir: string = root): Promise<string[]> => {
  const out: string[] = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name === ".DS_Store") continue
    const path = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...(await walk(root, path)))
    else if (entry.isFile()) out.push(toPosix(relative(root, path)))
  }
  return out
}

const readManifest = async (configDir: string): Promise<PresetManifest> => {
  try {
    const parsed = JSON.parse(await readFile(join(configDir, manifestName), "utf8")) as {
      version?: unknown
      files?: unknown
    }
    if (parsed.version !== 1 || !Array.isArray(parsed.files)) return { version: 1, files: [] }
    return { version: 1, files: parsed.files.filter((item): item is string => typeof item === "string") }
  } catch {
    return { version: 1, files: [] }
  }
}

const sameFile = async (left: string, right: string): Promise<boolean> => {
  try {
    const [a, b] = await Promise.all([readFile(left), readFile(right)])
    return a.equals(b)
  } catch {
    return false
  }
}

const pruneEmptyDirs = async (root: string, start: string): Promise<void> => {
  let current = start
  while (current.startsWith(root) && current !== root) {
    try {
      const entries = await readdir(current)
      if (entries.length > 0) return
      await rm(current, { recursive: false })
    } catch {
      return
    }
    current = dirname(current)
  }
}

export const syncFactoryPresets = async (options: {
  readonly configDir: string
  readonly factoryDir?: string
}): Promise<PresetSyncResult> => {
  const factoryDir = options.factoryDir ?? factoryConfigDir
  const configDir = options.configDir
  const factoryFiles = (await walk(factoryDir)).sort()
  const previous = await readManifest(configDir)
  const added: string[] = []
  const updated: string[] = []
  const removed: string[] = []
  const kept: string[] = []

  for (const file of factoryFiles) {
    const source = join(factoryDir, file)
    const target = join(configDir, file)
    const exists = await sameFile(source, target)
    if (exists) {
      kept.push(file)
      continue
    }
    let existed = true
    try {
      await readFile(target)
    } catch {
      existed = false
    }
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, await readFile(source))
    if (existed) updated.push(file)
    else added.push(file)
  }

  const current = new Set(factoryFiles)
  for (const file of previous.files) {
    if (current.has(file)) continue
    const target = join(configDir, file)
    try {
      await rm(target, { recursive: false })
      removed.push(file)
      await pruneEmptyDirs(configDir, dirname(target))
    } catch {
      // 已经被用户删掉：不记入 removed
    }
  }

  const manifest: PresetManifest = { version: 1, files: factoryFiles }
  await mkdir(configDir, { recursive: true })
  await writeFile(join(configDir, manifestName), `${JSON.stringify(manifest, null, 2)}\n`)
  return { added, updated, removed, kept }
}
