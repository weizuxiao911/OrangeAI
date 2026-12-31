import { Show, createEffect, createSignal, type Component, type JSX } from "solid-js"
import { Dynamic } from "solid-js/web"

/** Controlled components are provided by the host; MDX never imports app code. */
export type MdxComponents = Record<string, unknown>

export interface MdxBlockRange {
  readonly start: number
  readonly end: number
}

export interface MdxProps {
  readonly source: string
  readonly components?: MdxComponents
  readonly fallback?: JSX.Element
  readonly onError?: (cause: unknown) => void
  /** 把顶层内容节点包进 `<orange-block data-start data-end>`，供工作区做块拖动排版。 */
  readonly wrapBlocks?: boolean
  /** 编译后回传顶层内容块的源码行范围（1-based）。 */
  readonly onBlockRanges?: (ranges: readonly MdxBlockRange[]) => void
}

type MdxContent = Component<{ components?: MdxComponents }>

interface HastNode {
  readonly type?: string
  readonly value?: unknown
  readonly position?: {
    readonly start?: { readonly line?: number }
    readonly end?: { readonly line?: number }
  }
}

interface HastRoot {
  children?: unknown[]
}

interface HastElementNode extends HastNode {
  readonly tagName?: string
  properties?: Record<string, unknown>
  readonly children?: unknown[]
}

/** 给没有语言标注的围栏代码块补 `language-text`，让工作区代码块统一走带复制/运行的卡片。 */
const normalizeFencedCode = (): ((tree: HastRoot) => HastRoot) => {
  return (tree: HastRoot) => {
    const visit = (node: unknown): void => {
      if (typeof node !== "object" || node === null) return
      const element = node as HastElementNode
      if (element.tagName === "pre" && Array.isArray(element.children)) {
        for (const child of element.children) {
          if (typeof child !== "object" || child === null) continue
          const code = child as HastElementNode
          if (code.tagName !== "code") continue
          const properties = code.properties ?? {}
          const className = properties.className
          const hasLanguage =
            (typeof className === "string" && className.includes("language-")) ||
            (Array.isArray(className) && className.some((item) => String(item).includes("language-")))
          if (!hasLanguage) code.properties = { ...properties, className: "language-text" }
        }
      }
      if (Array.isArray(element.children)) for (const child of element.children) visit(child)
    }
    for (const child of tree.children ?? []) visit(child)
    return tree
  }
}

/** rehype 插件：按 HAST 源码位置给 MDX 顶层内容加一层可识别的块包装。 */
const wrapMdxBlocks = (
  onBlockRanges?: (ranges: readonly MdxBlockRange[]) => void,
): (() => (tree: HastRoot) => HastRoot) => {
  return () => (tree: HastRoot) => {
    const input = Array.isArray(tree.children) ? tree.children : []
    const output: unknown[] = []
    const ranges: MdxBlockRange[] = []
    for (const raw of input) {
      const node = (typeof raw === "object" && raw !== null ? raw : {}) as HastNode
      if (node.type === "text" && !(typeof node.value === "string" ? node.value : "").trim()) {
        output.push(raw)
        continue
      }
      if (node.type === "mdxjsEsm") {
        output.push(raw)
        continue
      }
      const start = node.position?.start?.line
      const end = node.position?.end?.line
      if (typeof start === "number" && typeof end === "number" && node.type !== "text") {
        ranges.push({ start, end })
        output.push({
          type: "element",
          tagName: "orange-block",
          properties: {
            "data-start": String(start),
            "data-end": String(end),
          },
          children: [raw],
        })
        continue
      }
      output.push(raw)
    }
    tree.children = output
    onBlockRanges?.(ranges)
    return tree
  }
}

export const Mdx = (props: MdxProps) => {
  const [Content, setContent] = createSignal<MdxContent | null>(null)
  let version = 0

  createEffect(() => {
    const source = props.source
    const wrapBlocks = props.wrapBlocks === true
    const onBlockRanges = props.onBlockRanges
    const current = ++version
    setContent(null)
    if (source.trim().length === 0) return

    void (async () => {
      try {
        const [{ evaluate }, runtime, remarkGfm, remarkMath, rehypeKatex] = await Promise.all([
          import("@mdx-js/mdx"),
          import("solid-js/h/jsx-runtime"),
          import("remark-gfm"),
          import("remark-math"),
          import("rehype-katex"),
        ])
        const rehypePlugins: unknown[] = [normalizeFencedCode]
        if (wrapBlocks) rehypePlugins.push(wrapMdxBlocks(onBlockRanges))
        rehypePlugins.push(rehypeKatex.default)
        const mod = await evaluate(source, {
          ...runtime,
          remarkPlugins: [remarkGfm.default, remarkMath.default],
          rehypePlugins,
          baseUrl: window.location.href,
        } as never)
        if (current !== version) return
        setContent(() => mod.default as unknown as MdxContent)
      } catch (error) {
        if (current !== version) return
        console.warn("[mdx] content render failed", error)
        props.onError?.(error)
      }
    })()
  })

  return (
    <Show when={Content()} fallback={props.fallback}>
      {(content) => <Dynamic component={content()} components={props.components ?? {}} />}
    </Show>
  )
}
