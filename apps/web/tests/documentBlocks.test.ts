import { describe, expect, test } from "bun:test"
import {
  isMarkdownOnlyMdx,
  joinDocumentBlocks,
  splitDocumentBlocks,
} from "../src/services/documentBlocks.ts"

describe("document block layout", () => {
  test("splits headings, tables, math, code, media and lists into top-level blocks", () => {
    const source = [
      "# 标题",
      "",
      "> 引用",
      "",
      "| 章 | 标题 |",
      "| --- | --- |",
      "| 1 | 开始 |",
      "",
      "$$",
      "E=mc^2",
      "$$",
      "",
      "```mermaid",
      "graph TD; A-->B;",
      "```",
      "",
      "<video src=\"assets/demo.mp4\" controls></video>",
      "",
      "- 一",
      "- 二",
    ].join("\n")
    const parsed = splitDocumentBlocks(source)
    expect(parsed.blocks.map((block) => block.kind)).toEqual([
      "heading",
      "quote",
      "table",
      "math",
      "code",
      "media",
      "list",
    ])
    expect(parsed.blocks[2]?.raw).toContain("| 1 | 开始 |")
    expect(parsed.blocks[3]?.raw).toBe("$$\nE=mc^2\n$$")
  })

  test("joins reordered blocks back to source and preserves block content", () => {
    const source = "# 一\n\n段落 A\n\n段落 B\n"
    const parsed = splitDocumentBlocks(source)
    const reordered = [parsed.blocks[2], parsed.blocks[0], parsed.blocks[1]]
    const next = joinDocumentBlocks(reordered as never, parsed.trailingNewline)
    expect(next).toBe("段落 B\n\n# 一\n\n段落 A\n")
    expect(splitDocumentBlocks(next).blocks.map((block) => block.raw)).toEqual([
      "段落 B",
      "# 一",
      "段落 A",
    ])
  })

  test("keeps content-block lines and line ranges for send-to-AI citations", () => {
    const source = "# 标题\n\n第一段\n\n第二段\n"
    const blocks = splitDocumentBlocks(source).blocks
    expect(blocks[1]).toMatchObject({ startLine: 3, endLine: 3, raw: "第一段" })
    expect(blocks[2]).toMatchObject({ startLine: 5, endLine: 5, raw: "第二段" })
  })
})

describe("MDX block mode detection", () => {
  test("treats pure Markdown MDX content as block-reorderable", () => {
    expect(isMarkdownOnlyMdx("# 标题\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n")).toBe(true)
    expect(isMarkdownOnlyMdx("展示 `<Component />` 与 `{expr}` 的写法\n")).toBe(true)
    expect(isMarkdownOnlyMdx("<video src=\"demo.mp4\" controls></video>\n")).toBe(true)
  })

  test("routes MDX with imports, JSX or expressions to full MDX execution", () => {
    expect(isMarkdownOnlyMdx("import X from \"./x\"\n\n# 标题\n")).toBe(false)
    expect(isMarkdownOnlyMdx("<Callout>内容</Callout>\n")).toBe(false)
    expect(isMarkdownOnlyMdx("结果：{1 + 1}\n")).toBe(false)
  })
})
