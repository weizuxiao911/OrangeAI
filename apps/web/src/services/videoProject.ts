/**
 * 视频项目落盘保障：选中/创建项目后，确保工作区根目录有符合契约的
 * manifest.json 与六个约定目录。纯前端兜底，幂等，不覆盖已有内容。
 *
 * 契约见运行时配置根 AGENTS.md「视频创作项目结构」。
 */
import { readVideoManifest } from "./videoManifest"

export const VIDEO_DIRS = ["素材", "文档", "分镜", "工单", "流水线", "产物"] as const

const encodePath = (path: string): string =>
  path.split("/").map((part) => encodeURIComponent(part)).join("/")

const readText = async (directory: string, path: string): Promise<string | null> => {
  const query = new URLSearchParams({ "location[directory]": directory })
  const response = await fetch(`/api/fs/read/${encodePath(path)}?${query.toString()}`, {
    cache: "no-store",
  })
  return response.ok ? response.text() : null
}

const writeText = async (directory: string, path: string, content: string): Promise<void> => {
  const query = new URLSearchParams({ path, "location[directory]": directory })
  const response = await fetch(`/api/experimental/fs/write?${query.toString()}`, {
    method: "POST",
    headers: { "content-type": "application/octet-stream" },
    body: content,
  })
  if (!response.ok) throw new Error(`写入 ${path} 失败（HTTP ${response.status}）`)
}

const mkdir = async (path: string): Promise<void> => {
  const response = await fetch(`/api/fs/mkdir?path=${encodeURIComponent(path)}`, {
    method: "POST",
  })
  if (!response.ok) throw new Error(`创建目录失败（HTTP ${response.status}）`)
}

const defaultManifest = {
  type: "video",
  title: "未命名视频",
  duration: 0,
  coverImage: "",
  dist: "产物/dist.mp4",
  assets: "素材/",
  docs: "文档/",
  clips: "分镜/",
  tasks: "工单/",
  scripts: "流水线/",
  output: "产物/",
} as const

/**
 * 确保目录是合法视频工程：缺失或无效 manifest 才写默认清单，六个目录幂等创建。
 * 已有内容一律保留，不覆盖。
 */
export const ensureVideoProject = async (directory: string): Promise<void> => {
  const root = directory.replace(/\/+$/, "")
  if (!root) return
  const manifest = await readVideoManifest(readText, root)
  if (!manifest.isVideo) {
    await writeText(root, "manifest.json", `${JSON.stringify(defaultManifest, null, 2)}\n`)
  }
  for (const dir of VIDEO_DIRS) {
    await mkdir(`${root}/${dir}`)
  }
}
