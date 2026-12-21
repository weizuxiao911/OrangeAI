/**
 * DOM 选区 / 片段 → Markdown。
 *
 * 工作区预览的「发送给AI」和对话输入框的富文本粘贴共用这一份转换：
 * 标题、有序 / 无序列表（含嵌套与序号）、加粗、斜体、行内代码、链接都保留。
 * 实现只用 nodeType 判断，跨 realm（iframe 里的克隆片段）同样可用。
 */

export interface ListContext {
  readonly ordered: boolean
  readonly start: number
}

const oneLine = (value: string): string =>
  value.replace(/\s*\n\s*/g, " ").replace(/\s+/g, " ").trim()

/** 一个列表项：标记 + 首行，子内容按标记宽度缩进。 */
const listRow = (element: Element, ordered: boolean, index: number): string => {
  const marker = ordered ? `${index}. ` : "- "
  const body = markdownFromHtml(element).trim()
  const [first = "", ...rest] = body.split("\n")
  const pad = " ".repeat(marker.length)
  const tail = rest
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => `${pad}${line}`)
  return [`${marker}${first.trim()}`, ...tail].join("\n")
}

/** 选区若落在列表里，按原列表类型与起始序号补回外层上下文。 */
export const listContextOf = (range: Range): ListContext | undefined => {
  const startNode = range.startContainer
  const startElement =
    startNode.nodeType === 1 ? (startNode as Element) : startNode.parentElement
  const list = startElement?.closest("ol, ul") ?? null
  if (!list) return undefined
  const item = startElement?.closest("li") ?? null
  return {
    ordered: list.tagName === "OL",
    start:
      list.tagName === "OL"
        ? Number(list.getAttribute("start") ?? "1") +
          Math.max(0, item ? [...list.children].indexOf(item) : 0)
        : 1,
  }
}

/** 把 DOM 片段 / 元素 / 文档转成 Markdown。 */
export const markdownFromHtml = (node: Node, listContext?: ListContext): string => {
  if (node.nodeType === 3) return node.textContent ?? ""
  if (node.nodeType === 11) {
    const children = [...node.childNodes]
    // 选区常从列表项中间开始：克隆片段丢了外层 <ol>/<ul>，用原始选区上下文补回序号。
    const first = children[0]
    if (listContext && first && first.nodeType === 1 && (first as Element).tagName === "LI") {
      const rows = children.map((child, index) =>
        child.nodeType === 1
          ? listRow(child as Element, listContext.ordered, listContext.start + index)
          : markdownFromHtml(child),
      )
      return `\n${rows.join("\n")}\n`
    }
    return children.map((child) => markdownFromHtml(child)).join("")
  }
  if (node.nodeType !== 1) return ""
  const element = node as Element
  const inner = (): string => [...element.childNodes].map((child) => markdownFromHtml(child)).join("")
  const tag = element.tagName
  switch (tag) {
    case "STRONG":
    case "B": {
      const trimmed = inner().trim()
      return trimmed.length === 0 ? inner() : `**${trimmed}**`
    }
    case "EM":
    case "I": {
      const trimmed = inner().trim()
      return trimmed.length === 0 ? inner() : `*${trimmed}*`
    }
    case "CODE":
      return `\`${element.textContent ?? ""}\``
    case "A": {
      const label = inner().trim()
      const href = element.getAttribute("href") ?? ""
      return label.length > 0 && href.length > 0 ? `[${label}](${href})` : label
    }
    case "BR":
      return "\n"
    case "H1":
    case "H2":
    case "H3":
    case "H4":
    case "H5":
    case "H6":
      return `\n${"#".repeat(Number(tag[1]))} ${inner().trim()}\n`
    case "P":
      return `\n${inner().trim()}\n`
    case "UL":
    case "OL": {
      // 列表项保留层级：子列表按标记宽度缩进，仍然是合法的 Markdown。
      const ordered = tag === "OL"
      const start = ordered ? Number(element.getAttribute("start") ?? "1") : 1
      return `\n${[...element.children].map((child, index) => listRow(child, ordered, start + index)).join("\n")}\n`
    }
    case "PRE":
      return `\n\`\`\`\n${(element.textContent ?? "").replace(/\n+$/, "")}\n\`\`\`\n`
    default:
      return inner()
  }
}

/** 收敛空白后的 Markdown 文本：多段内容之间最多空一行。 */
export const tidyMarkdown = (value: string): string =>
  value
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()

export { oneLine }
