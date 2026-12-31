import { Show, createMemo, createSignal } from "solid-js"
import type { JSX } from "solid-js"
import { Mdx, type MdxBlockRange, type MdxComponents } from "../Chatbot/Mdx"
import type { DocumentBlock, DocumentBlockKind } from "../../services/documentBlocks"

export interface MdxBlocksProps {
  readonly source: string
  readonly components: MdxComponents
  readonly fallback?: JSX.Element
  readonly onError?: (cause: unknown) => void
  readonly onReorder?: ((source: string) => void | Promise<void>) | undefined
  readonly onAskBlock?: ((block: DocumentBlock) => void) | undefined
}

interface BlockLayout {
  readonly valid: boolean
  readonly prefix: string
  readonly suffix: string
  readonly trailing: boolean
  readonly blocks: readonly DocumentBlock[]
}

const DRAG_MIME = "application/x-orangeai-mdx-block"

const normalizeSource = (source: string): { readonly lines: string[]; readonly trailing: boolean } => {
  const normalized = source.replace(/\r\n/g, "\n")
  const trailing = normalized.endsWith("\n")
  const lines = normalized.split("\n")
  if (trailing && lines.length > 0 && lines[lines.length - 1] === "") lines.pop()
  return { lines, trailing }
}

const guessKind = (raw: string): DocumentBlockKind => {
  const line = raw.trimStart().split("\n")[0] ?? ""
  if (/^#{1,6}\s/.test(line)) return "heading"
  if (/^(`{3,}|~{3,})/.test(line)) return "code"
  if (/^\s*\$\$/.test(line)) return "math"
  if (line.includes("|") && raw.includes("| ---")) return "table"
  if (/^ {0,3}>\s?/.test(line)) return "quote"
  if (/^ {0,3}(?:[-*+]|\d+[.)])\s+/.test(line)) return "list"
  if (/^ {0,3}<(?:video|audio)\b/i.test(line)) return "media"
  if (/^ {0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line)) return "hr"
  return "paragraph"
}

/**
 * 可执行 MDX 的块级外壳：整体仍交给 `@mdx-js/mdx` 执行（保留 import/export、JSX 组件与表达式作用域），
 * 仅通过 rehype 插件给顶层渲染节点加源码行范围包装，从而支持拖动重排与按块发送给 AI。
 */
export const MdxBlocks = (props: MdxBlocksProps) => {
  const [ranges, setRanges] = createSignal<readonly MdxBlockRange[]>([])
  const [dragIndex, setDragIndex] = createSignal<number | null>(null)
  const [dropIndex, setDropIndex] = createSignal<number | null>(null)
  const [saving, setSaving] = createSignal(false)

  const onBlockRanges = (next: readonly MdxBlockRange[]): void => {
    if (JSON.stringify(ranges()) === JSON.stringify(next)) return
    setRanges(next)
  }

  const layout = createMemo<BlockLayout>(() => {
    const list = ranges()
    const { lines, trailing } = normalizeSource(props.source)
    if (list.length === 0) {
      return { valid: false, prefix: "", suffix: "", trailing, blocks: [] }
    }
    let valid = true
    for (let index = 1; index < list.length; index += 1) {
      const previous = list[index - 1]!
      const current = list[index]!
      const gap = lines.slice(previous.end, Math.max(previous.end, current.start - 1))
      if (gap.some((line) => line.trim().length > 0)) valid = false
    }
    const first = list[0]!
    const last = list[list.length - 1]!
    const prefix = lines.slice(0, Math.max(0, first.start - 1)).join("\n").trim()
    const suffix = lines.slice(last.end).join("\n").trim()
    const blocks: DocumentBlock[] = list.map((range, index) => {
      const raw = lines.slice(range.start - 1, range.end).join("\n")
      return {
        key: `${range.start}-${range.end}-${index}`,
        kind: guessKind(raw),
        raw,
        startLine: range.start,
        endLine: range.end,
      }
    })
    return { valid, prefix, suffix, trailing, blocks }
  })

  const reorderable = (): boolean =>
    layout().valid && typeof props.onReorder === "function" && !saving() && layout().blocks.length > 1

  const resetDrag = (): void => {
    setDragIndex(null)
    setDropIndex(null)
  }

  const callReorder = (list: readonly DocumentBlock[], from: number, to: number): void => {
    const target = to > from ? to - 1 : to
    if (target === from || !layout().valid) return
    const next = list.slice()
    const [moved] = next.splice(from, 1)
    if (!moved) return
    next.splice(Math.max(0, Math.min(target, next.length)), 0, moved)
    const parts: string[] = []
    if (layout().prefix.length > 0) parts.push(layout().prefix)
    for (const block of next) parts.push(block.raw.replace(/\s+$/, ""))
    if (layout().suffix.length > 0) parts.push(layout().suffix)
    const joined = parts.join("\n\n")
    const source = layout().trailing ? `${joined}\n` : joined
    if (source === props.source) return
    setSaving(true)
    void Promise.resolve(props.onReorder?.(source)).finally(() => setSaving(false))
  }

  const onHandleDragStart = (event: DragEvent, index: number): void => {
    if (!reorderable()) return
    event.stopPropagation()
    setDragIndex(index)
    setDropIndex(index)
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = "move"
      event.dataTransfer.setData(DRAG_MIME, String(index))
      event.dataTransfer.setData("text/plain", String(index))
    }
  }

  const onBlockDragOver = (event: DragEvent, index: number): void => {
    if (dragIndex() === null) return
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move"
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
    const next = event.clientY > rect.top + rect.height / 2 ? index + 1 : index
    if (dropIndex() !== next) setDropIndex(next)
  }

  const onTailDragOver = (event: DragEvent): void => {
    if (dragIndex() === null) return
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move"
    const total = layout().blocks.length
    if (dropIndex() !== total) setDropIndex(total)
  }

  const onDrop = (event: DragEvent): void => {
    event.preventDefault()
    const from = dragIndex()
    const to = dropIndex()
    resetDrag()
    if (from === null || to === null || !reorderable()) return
    callReorder(layout().blocks, from, to)
  }

  const onHandleKeyDown = (event: KeyboardEvent, index: number): void => {
    if (!reorderable()) return
    const target = event.key === "ArrowUp" ? index - 1 : event.key === "ArrowDown" ? index + 1 : undefined
    if (target === undefined || target < 0 || target >= layout().blocks.length) return
    event.preventDefault()
    callReorder(layout().blocks, index, target > index ? target + 1 : target)
  }

  const components = createMemo<MdxComponents>(() => ({
    ...props.components,
    "orange-block": (wrapper: {
      readonly "data-start"?: string
      readonly "data-end"?: string
      readonly children?: JSX.Element
    }) => {
      const start = Number(wrapper["data-start"])
      const end = Number(wrapper["data-end"])
      const block = () => layout().blocks.find((item) => item.startLine === start && item.endLine === end)
      const index = () => layout().blocks.findIndex((item) => item.startLine === start && item.endLine === end)
      const current = () => index()
      return (
        <div
          class="doc-block"
          data-kind={block()?.kind ?? "paragraph"}
          classList={{
            "is-dragging": dragIndex() === current(),
            "is-drop-before": dropIndex() === current(),
            "is-drop-after":
              dropIndex() === current() + 1 && current() === layout().blocks.length - 1,
          }}
          onDragOver={(event) => {
            const at = current()
            if (at >= 0) onBlockDragOver(event, at)
          }}
          onDrop={onDrop}
        >
          <div class="doc-block__tools">
            <div
              class="doc-block__handle"
              draggable={reorderable()}
              role="button"
              tabIndex={0}
              title="拖动调整内容块顺序（方向键 ↑↓ 也可移动）"
              aria-label="拖动调整内容块顺序"
              onDragStart={(event) => {
                const at = current()
                if (at >= 0) onHandleDragStart(event, at)
              }}
              onDragEnd={resetDrag}
              onKeyDown={(event) => {
                const at = current()
                if (at >= 0) onHandleKeyDown(event, at)
              }}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <circle cx="5" cy="4" r="1.2" />
                <circle cx="11" cy="4" r="1.2" />
                <circle cx="5" cy="8" r="1.2" />
                <circle cx="11" cy="8" r="1.2" />
                <circle cx="5" cy="12" r="1.2" />
                <circle cx="11" cy="12" r="1.2" />
              </svg>
            </div>
            <Show when={props.onAskBlock && block()}>
              <button
                type="button"
                class="doc-block__ask"
                title="把这个内容块作为引用发送给 AI"
                onClick={() => {
                  const item = block()
                  if (item) props.onAskBlock?.(item)
                }}
              >
                发送给AI
              </button>
            </Show>
          </div>
          <div class="doc-block__body">{wrapper.children}</div>
        </div>
      )
    },
  }))

  return (
    <div class="doc-blocks" classList={{ "is-reordering": saving() }}>
      <Mdx
        source={props.source}
        components={components()}
        fallback={props.fallback}
        {...(props.onError ? { onError: props.onError } : {})}
        wrapBlocks
        onBlockRanges={onBlockRanges}
      />
      <Show when={dragIndex() !== null}>
        <div
          class="doc-blocks__tail"
          classList={{ "is-drop-target": dropIndex() === layout().blocks.length }}
          onDragOver={onTailDragOver}
          onDrop={onDrop}
        >
          拖到这里移动到末尾
        </div>
      </Show>
    </div>
  )
}
