/**
 * 工作区 Markdown / MDX 文档的顶层内容块切分。
 *
 * 用块级源码切片支持「拖动内容块调整排版」：拖动后按块重新拼接源码并写回文件，
 * 不改写块内文本，避免破坏 Markdown/MDX 语法。
 */

export type DocumentBlockKind = "heading" | "paragraph" | "list" | "quote" | "code" | "math" | "table" | "media" | "hr"

export interface DocumentBlock {
  readonly key: string
  readonly kind: DocumentBlockKind
  readonly raw: string
  /** 1-based 起止行号（相对当前文档）。 */
  readonly startLine: number
  readonly endLine: number
}

export interface ParsedDocument {
  readonly blocks: readonly DocumentBlock[]
  readonly trailingNewline: boolean
}

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/
const TABLE_DELIMITER = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/
const LIST_ITEM = /^ {0,3}(?:[-*+]|\d+[.)])\s+/
const HEADING = /^ {0,3}#{1,6}\s+/
const HORIZONTAL_RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/
const BLOCKQUOTE = /^ {0,3}>\s?/
const MEDIA_HTML = /^ {0,3}<(video|audio)\b/i

const blank = (line: string): boolean => line.trim().length === 0

const isFenceClose = (line: string, marker: string): boolean => {
  const match = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)
  if (!match) return false
  const run = match[1] ?? "```"
  return run[0] === marker[0] && run.length >= marker.length
}

const isTableStart = (lines: readonly string[], index: number): boolean =>
  (lines[index] ?? "").includes("|") && TABLE_DELIMITER.test(lines[index + 1] ?? "")

const isBlockStarter = (lines: readonly string[], index: number): boolean => {
  const line = lines[index] ?? ""
  if (blank(line)) return true
  if (FENCE_OPEN.test(line)) return true
  if (HEADING.test(line)) return true
  if (HORIZONTAL_RULE.test(line)) return true
  if (BLOCKQUOTE.test(line)) return true
  if (LIST_ITEM.test(line)) return true
  if (MEDIA_HTML.test(line)) return true
  if (/^\s*\$\$/.test(line)) return true
  if (isTableStart(lines, index)) return true
  return false
}

const makeBlock = (
  lines: readonly string[],
  start: number,
  end: number,
  kind: DocumentBlockKind,
): DocumentBlock => ({
  key: `${start + 1}-${end}-${kind}-${(lines[start] ?? "").slice(0, 24)}`,
  kind,
  raw: lines.slice(start, end).join("\n").replace(/\s+$/, ""),
  startLine: start + 1,
  endLine: end,
})

/** 把文档源码切成顶层块；行号按 `\n` 计。 */
export const splitDocumentBlocks = (source: string): ParsedDocument => {
  const normalized = source.replace(/\r\n/g, "\n")
  const trailingNewline = normalized.endsWith("\n")
  const lines = normalized.split("\n")
  if (trailingNewline && lines.length > 0 && lines[lines.length - 1] === "") lines.pop()
  const blocks: DocumentBlock[] = []
  let index = 0

  while (index < lines.length) {
    if (blank(lines[index] ?? "")) {
      index += 1
      continue
    }
    const line = lines[index] ?? ""

    const fence = FENCE_OPEN.exec(line)
    if (fence) {
      const marker = fence[1] ?? "```"
      const start = index
      index += 1
      while (index < lines.length && !isFenceClose(lines[index] ?? "", marker)) index += 1
      if (index < lines.length) index += 1
      blocks.push(makeBlock(lines, start, index, "code"))
      continue
    }

    if (/^\s*\$\$/.test(line)) {
      const start = index
      const single = /^\s*\$\$(.+)\$\$\s*$/.exec(line)
      if (single) {
        index += 1
      } else {
        index += 1
        while (index < lines.length && !/^\s*\$\$\s*$/.test(lines[index] ?? "")) index += 1
        if (index < lines.length) index += 1
      }
      blocks.push(makeBlock(lines, start, index, "math"))
      continue
    }

    if (HEADING.test(line)) {
      blocks.push(makeBlock(lines, index, index + 1, "heading"))
      index += 1
      continue
    }

    if (HORIZONTAL_RULE.test(line)) {
      blocks.push(makeBlock(lines, index, index + 1, "hr"))
      index += 1
      continue
    }

    if (isTableStart(lines, index)) {
      const start = index
      index += 2
      while (index < lines.length) {
        const current = lines[index] ?? ""
        if (blank(current) || !current.includes("|")) break
        index += 1
      }
      blocks.push(makeBlock(lines, start, index, "table"))
      continue
    }

    if (MEDIA_HTML.test(line)) {
      const tag = /^ {0,3}<(video|audio)\b/i.exec(line)?.[1]?.toLowerCase() ?? "video"
      const closeRe = new RegExp(`</${tag}\\s*>`, "i")
      const start = index
      while (index < lines.length) {
        const current = lines[index] ?? ""
        index += 1
        if (closeRe.test(current) || /\/>\s*$/.test(current)) break
        if (index < lines.length && blank(lines[index] ?? "")) break
      }
      blocks.push(makeBlock(lines, start, index, "media"))
      continue
    }

    if (LIST_ITEM.test(line)) {
      const start = index
      index += 1
      while (index < lines.length) {
        const current = lines[index] ?? ""
        if (blank(current)) {
          let ahead = index + 1
          while (ahead < lines.length && blank(lines[ahead] ?? "")) ahead += 1
          if (ahead >= lines.length) break
          const next = lines[ahead] ?? ""
          if (LIST_ITEM.test(next) || /^\s{2,}\S/.test(next)) {
            index = ahead
            continue
          }
          break
        }
        if (LIST_ITEM.test(current) || /^\s+\S/.test(current)) {
          index += 1
          continue
        }
        if (!isBlockStarter(lines, index)) {
          index += 1
          continue
        }
        break
      }
      blocks.push(makeBlock(lines, start, index, "list"))
      continue
    }

    if (BLOCKQUOTE.test(line)) {
      const start = index
      index += 1
      while (index < lines.length) {
        if (BLOCKQUOTE.test(lines[index] ?? "")) {
          index += 1
          continue
        }
        if (blank(lines[index] ?? "") && BLOCKQUOTE.test(lines[index + 1] ?? "")) {
          index += 1
          continue
        }
        break
      }
      blocks.push(makeBlock(lines, start, index, "quote"))
      continue
    }

    const start = index
    index += 1
    while (index < lines.length) {
      if (blank(lines[index] ?? "")) break
      if (isBlockStarter(lines, index)) break
      index += 1
    }
    blocks.push(makeBlock(lines, start, index, "paragraph"))
  }

  return { blocks, trailingNewline }
}

/** 按给定顺序重新拼接块源码（块之间统一空一行，保留原文末尾换行习惯）。 */
export const joinDocumentBlocks = (
  blocks: readonly DocumentBlock[],
  trailingNewline = true,
): string => {
  const body = blocks.map((block) => block.raw.replace(/\s+$/, "")).join("\n\n")
  if (body.length === 0) return ""
  return trailingNewline ? `${body}\n` : body
}

/**
 * 判断一份 .mdx 是否只包含标准 Markdown 语法。
 * 一旦出现 import / export、JSX 标签或 `{}` 表达式，就交给 `@mdx-js/mdx` 整体执行，
 * 避免逐块渲染丢失组件/变量作用域；纯 Markdown 内容则走可拖拽块排版预览。
 */
export const isMarkdownOnlyMdx = (source: string): boolean => {
  const lines = source.replace(/\r\n/g, "\n").split("\n")
  const kept: string[] = []
  let fenceMarker: string | undefined
  for (const line of lines) {
    if (fenceMarker !== undefined) {
      if (isFenceClose(line, fenceMarker)) fenceMarker = undefined
      kept.push("")
      continue
    }
    const fence = FENCE_OPEN.exec(line)
    if (fence) {
      fenceMarker = fence[1] ?? "```"
      kept.push("")
      continue
    }
    kept.push(line)
  }
  // 去掉行内代码，避免把文档里展示的 `<Component />` 或 `{expr}` 误判成可执行 MDX。
  const text = kept.join("\n").replace(/`+[^`]*`+/g, "")
  if (/^\s*(import|export)\b/m.test(text)) return false
  // 允许在纯 Markdown 预览里直接使用的媒体标签，其余标签都视为 MDX/JSX。
  const stripped = text.replace(/<\/?(?:video|audio|source|track)\b[^>]*>/gi, "")
  if (/<[A-Za-z/!]/.test(stripped)) return false
  if (stripped.includes("{")) return false
  return true
}
