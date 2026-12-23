/**
 * 工作区文件结构索引：按项目根的文件结构描述，把"打开的是哪类项目"识别出来。
 *
 * 设计目标（与伯牙 AI 的信息/资源双页签同构）：
 *   - 结构描述是声明式的：入口文件、编辑器名称、资源管理名称、角色路径映射；
 *   - 索引以项目根为键：给定一个目录，读出 manifest 并建立 角色 → 相对路径 的数据映射；
 *   - UI 只消费索引，不直接认识某种项目格式。
 *
 * 目前只有视频工程一种结构；新增结构（例如创意 APP 工程）时在这里加一条描述即可。
 */
import { readVideoManifest } from "./videoManifest"

export type WorkspaceStructureID = "video"

export type WorkspaceIndex = {
  readonly id: WorkspaceStructureID
  /** 项目根目录（绝对路径）。 */
  readonly root: string
  readonly title: string
  /** 内容区页签名称，例如「视频工作台」。 */
  readonly editorLabel: string
  /** 资源区页签名称，例如「资源管理」。 */
  readonly resourcesLabel: string
  /** 角色 → 相对项目根的路径：AI 与 UI 通过角色拿路径，不写死目录名。 */
  readonly roles: Readonly<Record<string, string>>
}

/** 读取文本文件的统一签名（由调用方提供，避免本模块依赖 DOM 或 fetch）。 */
export type ReadText = (directory: string, path: string) => Promise<string | null>

const indexVideo = async (root: string, readText: ReadText): Promise<WorkspaceIndex | undefined> => {
  const manifest = await readVideoManifest(readText, root)
  if (!manifest.isVideo) return undefined
  return {
    id: "video",
    root,
    title: manifest.title,
    editorLabel: "视频工作台",
    resourcesLabel: "资源管理",
    roles: {
      manifest: "manifest.json",
      script: `${manifest.paths.scripts}/script.json`,
      timeline: `${manifest.paths.scripts}/build/timeline.json`,
      edit: "剪辑/edit.json",
      edits: "剪辑/edits.jsonl",
      output: manifest.paths.output,
      assets: manifest.paths.assets,
      clips: manifest.paths.clips,
      tasks: manifest.paths.tasks,
      docs: manifest.paths.docs,
      ...(manifest.dist ? { dist: manifest.dist } : {}),
    },
  }
}

/** 按项目根建立索引；不认识的结构返回 undefined。 */
export const indexWorkspace = async (
  directory: string | undefined,
  readText: ReadText,
): Promise<WorkspaceIndex | undefined> => {
  if (!directory) return undefined
  return indexVideo(directory.replace(/[\\/]+$/, ""), readText)
}
