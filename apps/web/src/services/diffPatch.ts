/**
 * unified diff 解析与并排配对。
 *
 * 输入是 `vcs.diff` 或工具 metadata 里的单文件 patch，输出按行号标注的
 * 增删上下文行；并排视图再把连续的删除/新增段按索引配对。
 */

export type PatchLineKind = "add" | "del" | "context" | "hunk"

export interface PatchLine {
  readonly kind: PatchLineKind
  readonly text: string
  readonly old?: number
  readonly new?: number
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/

/** 解析单文件 unified diff；文件头与元数据行忽略。 */
export const parsePatch = (patch: string): PatchLine[] => {
  const lines: PatchLine[] = []
  let oldNo = 0
  let newNo = 0
  let inHunk = false
  for (const rawLine of patch.split("\n")) {
    const raw = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine
    const hunk = HUNK.exec(raw)
    if (hunk) {
      oldNo = Number(hunk[1])
      newNo = Number(hunk[3])
      inHunk = true
      lines.push({ kind: "hunk", text: raw })
      continue
    }
    if (!inHunk) continue
    if (raw.startsWith("\\")) continue
    if (raw.startsWith("+")) {
      lines.push({ kind: "add", text: raw.slice(1), new: newNo })
      newNo += 1
      continue
    }
    if (raw.startsWith("-")) {
      lines.push({ kind: "del", text: raw.slice(1), old: oldNo })
      oldNo += 1
      continue
    }
    if (raw.startsWith(" ")) {
      lines.push({ kind: "context", text: raw.slice(1), old: oldNo, new: newNo })
      oldNo += 1
      newNo += 1
      continue
    }
    // 空行或其它元数据：hunk 结束。
    inHunk = false
  }
  return lines
}

export interface DiffSide {
  readonly no: number
  readonly text: string
}

export interface DiffPair {
  readonly kind: "context" | "change" | "hunk"
  readonly old?: DiffSide
  readonly new?: DiffSide
  /** hunk 分隔条的原文。 */
  readonly text?: string
}

/** 把解析结果配对成并排行：连续删除段与新增段按索引对齐。 */
export const pairPatchLines = (lines: readonly PatchLine[]): DiffPair[] => {
  const pairs: DiffPair[] = []
  let index = 0
  while (index < lines.length) {
    const line = lines[index]!
    if (line.kind === "hunk") {
      pairs.push({ kind: "hunk", text: line.text })
      index += 1
      continue
    }
    if (line.kind === "context") {
      pairs.push({
        kind: "context",
        old: { no: line.old ?? 0, text: line.text },
        new: { no: line.new ?? 0, text: line.text },
      })
      index += 1
      continue
    }
    const dels: PatchLine[] = []
    const adds: PatchLine[] = []
    while (index < lines.length && lines[index]!.kind === "del") {
      dels.push(lines[index]!)
      index += 1
    }
    while (index < lines.length && lines[index]!.kind === "add") {
      adds.push(lines[index]!)
      index += 1
    }
    const count = Math.max(dels.length, adds.length)
    for (let i = 0; i < count; i += 1) {
      const del = dels[i]
      const add = adds[i]
      pairs.push({
        kind: "change",
        ...(del ? { old: { no: del.old ?? 0, text: del.text } } : {}),
        ...(add ? { new: { no: add.new ?? 0, text: add.text } } : {}),
      })
    }
  }
  return pairs
}

/** patch 是否是二进制差异（没有可显示的文本行）。 */
export const isBinaryPatch = (patch: string | undefined): boolean =>
  patch === undefined || /(^|\n)(Binary files|GIT binary patch)/.test(patch)
