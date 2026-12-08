/**
 * 开发期 web 热更新：监听 apps/web/src 变化，自动重建 dist。
 * server 通过 WEB_APP 托管 dist，重建后浏览器刷新即可看到新版本。
 * 不引入额外依赖，用 mtime 签名轮询（跨平台可用）。
 */
import { spawn } from "node:child_process"
import { readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = fileURLToPath(new URL("..", import.meta.url))
const SRC = join(ROOT, "apps", "web", "src")
const APPS = join(ROOT, "apps")
const INTERVAL_MS = 1500

const collect = (dir: string, out: string[]): void => {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    const stat = statSync(path)
    if (stat.isDirectory()) collect(path, out)
    else out.push(`${path}:${stat.mtimeMs}:${stat.size}`)
  }
}

const signature = (): string => {
  try {
    const files: string[] = []
    collect(SRC, files)
    return files.sort().join("|")
  } catch {
    return ""
  }
}

let last = signature()
let building = false
console.log("[watch-web] 监听 apps/web/src，变化后自动重建 dist")

setInterval(() => {
  const current = signature()
  if (building || current === last || current === "") return
  last = current
  building = true
  console.log("[watch-web] 检测到变化，重建 webapp…")
  const child = spawn("bun", ["run", "webapp:build"], {
    cwd: APPS,
    stdio: "inherit",
    env: process.env,
  })
  child.on("exit", (code) => {
    building = false
    console.log(`[watch-web] 重建完成（exit ${code}），刷新浏览器即可看到更新`)
  })
}, INTERVAL_MS)
