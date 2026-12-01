import { readdir, readFile, stat, unlink } from "node:fs/promises"
import { join } from "node:path"

/**
 * `vite.config.ts` keeps `emptyOutDir: false` so a page that is already open can
 * still resolve its hashed dynamic chunks during a rebuild. Without a bound,
 * every rebuild leaves a full generation behind: this repository reached 108
 * generations / ~600MB of stale `assets/*.js`, which then got copied into the
 * desktop runtime and inflated the dmg.
 *
 * Keep the newest N generations (default 3) and drop older JS/CSS. A kept
 * generation is discovered through `index-*.js` mtimes; files emitted in the
 * same build are newer than the cutoff. References from kept bundles are
 * followed so shared chunks/fonts are never deleted.
 */
const KEEP = Math.max(1, Number.parseInt(process.env.CHENGZI_WEBAPP_KEEP_BUILDS ?? "3", 10) || 3)
const DIST = join(import.meta.dir, "..", "dist")
const ASSETS = join(DIST, "assets")
const REFERENCE =
  /[A-Za-z0-9_@.+-]+\.(?:js|css|woff2|woff|ttf|svg|png|jpe?g|webp|gif|mp4|webm)/g

const prune = async (): Promise<void> => {
  const entries = await readdir(ASSETS).catch(() => null)
  if (entries === null) {
    console.log("[prune-dist] dist/assets not found; skip")
    return
  }

  const indexes = await Promise.all(
    entries
      .filter((name) => /^index-.*\.js$/.test(name))
      .map(async (name) => ({ name, mtime: (await stat(join(ASSETS, name))).mtimeMs })),
  )
  indexes.sort((left, right) => right.mtime - left.mtime)
  if (indexes.length <= KEEP) {
    console.log(`[prune-dist] ${indexes.length} generation(s), keep ${KEEP}; nothing to do`)
    return
  }

  const cutoff = indexes[KEEP - 1]?.mtime ?? Date.now()
  const assetSet = new Set(entries)
  const protectedFiles = new Set<string>()
  const sizes = new Map<string, number>()
  for (const name of entries) {
    const info = await stat(join(ASSETS, name)).catch(() => null)
    if (info === null) continue
    sizes.set(name, info.size)
    if (info.mtimeMs >= cutoff) protectedFiles.add(name)
  }

  // Follow references from every kept JS bundle (BFS) so unchanged chunks or
  // fonts emitted in older builds but still imported are preserved.
  const queue = [...protectedFiles].filter(
    (name) => name.endsWith(".js") || name.endsWith(".css"),
  )
  while (queue.length > 0) {
    const name = queue.pop()
    if (name === undefined) continue
    const text = await readFile(join(ASSETS, name), "utf8").catch(() => null)
    if (text === null) continue
    for (const [reference] of text.matchAll(REFERENCE)) {
      if (!assetSet.has(reference) || protectedFiles.has(reference)) continue
      protectedFiles.add(reference)
      if (reference.endsWith(".js") || reference.endsWith(".css")) queue.push(reference)
    }
  }

  let removedFiles = 0
  let removedBytes = 0
  for (const name of entries) {
    if (!name.endsWith(".js") && !name.endsWith(".css")) continue
    if (protectedFiles.has(name)) continue
    const info = await stat(join(ASSETS, name)).catch(() => null)
    if (info === null || info.mtimeMs >= cutoff) continue
    const deleted = await unlink(join(ASSETS, name)).then(
      () => true,
      () => false,
    )
    if (!deleted) continue
    removedFiles += 1
    removedBytes += info.size
  }

  const keptBytes = [...protectedFiles].reduce((total, name) => total + (sizes.get(name) ?? 0), 0)
  const mb = (bytes: number): string => `${(bytes / 1024 / 1024).toFixed(1)}MB`
  console.log(
    `[prune-dist] kept ${KEEP} generation(s) (${mb(keptBytes)}), removed ${removedFiles} stale file(s) (${mb(removedBytes)})`,
  )
}

await prune()
