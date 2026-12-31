import { For, Show, createMemo, createSignal } from "solid-js"
import { Markdown, type CodeExecution, type MarkdownRenderer } from "../Markdown"
import {
  joinDocumentBlocks,
  splitDocumentBlocks,
  type DocumentBlock,
} from "../../services/documentBlocks"

export interface DocumentBlocksProps {
  readonly source: string
  readonly baseDirectory?: string | undefined
  readonly renderers?: Readonly<Record<string, MarkdownRenderer>> | undefined
  readonly execution?: CodeExecution | undefined
  readonly onOpenFile?: ((absolutePath: string) => void) | undefined
  readonly onOpenImage?: ((src: string, name: string) => void) | undefined
  /** 拖动内容块后按新顺序写回源码。 */
  readonly onReorder?: ((source: string) => void | Promise<void>) | undefined
  /** 把某个内容块作为引用发送给 AI。 */
  readonly onAskBlock?: ((block: DocumentBlock) => void) | undefined
}

const DRAG_MIME = "application/x-orangeai-doc-block"

/**
 * 工作区 Markdown / 纯 Markdown MDX 的块级预览：
 * 每个顶层内容块独立渲染并带拖动把手，拖动后重新拼接源码写回文件；
 * 块内仍复用完整 Markdown 渲染器（表格 / Mermaid / 公式 / 图片 / 代码运行）。
 */
export const DocumentBlocks = (props: DocumentBlocksProps) => {
  const parsed = createMemo(() => splitDocumentBlocks(props.source))
  const blocks = createMemo(() => parsed().blocks)
  const [dragIndex, setDragIndex] = createSignal<number | null>(null)
  const [dropIndex, setDropIndex] = createSignal<number | null>(null)
  const [saving, setSaving] = createSignal(false)
  const reorderable = (): boolean => typeof props.onReorder === "function" && !saving()

  const resetDrag = (): void => {
    setDragIndex(null)
    setDropIndex(null)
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
    const after = event.clientY > rect.top + rect.height / 2
    const next = after ? index + 1 : index
    if (dropIndex() !== next) setDropIndex(next)
  }

  const onTailDragOver = (event: DragEvent): void => {
    if (dragIndex() === null) return
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move"
    if (dropIndex() !== blocks().length) setDropIndex(blocks().length)
  }

  const onDrop = (event: DragEvent): void => {
    event.preventDefault()
    const from = dragIndex()
    const to = dropIndex()
    resetDrag()
    if (from === null || to === null || !reorderable()) return
    const list = blocks().slice()
    if (from < 0 || from >= list.length) return
    const [moved] = list.splice(from, 1)
    if (!moved) return
    const target = to > from ? to - 1 : to
    if (target === from) return
    list.splice(Math.max(0, Math.min(target, list.length)), 0, moved)
    const nextSource = joinDocumentBlocks(list, parsed().trailingNewline)
    if (nextSource === props.source) return
    setSaving(true)
    void Promise.resolve(props.onReorder?.(nextSource)).finally(() => setSaving(false))
  }

  const onHandleKeyDown = (event: KeyboardEvent, index: number): void => {
    if (!reorderable()) return
    const list = blocks().slice()
    const target = event.key === "ArrowUp" ? index - 1 : event.key === "ArrowDown" ? index + 1 : undefined
    if (target === undefined || target < 0 || target >= list.length) return
    event.preventDefault()
    const [moved] = list.splice(index, 1)
    if (!moved) return
    list.splice(target, 0, moved)
    setSaving(true)
    void Promise.resolve(props.onReorder?.(joinDocumentBlocks(list, parsed().trailingNewline))).finally(() =>
      setSaving(false),
    )
  }

  return (
    <div class="doc-blocks" classList={{ "is-reordering": saving() }}>
      <For each={blocks()}>
        {(block, index) => (
          <div
            class="doc-block"
            data-kind={block.kind}
            classList={{
              "is-dragging": dragIndex() === index(),
              "is-drop-before": dropIndex() === index(),
              "is-drop-after": dropIndex() === index() + 1 && index() === blocks().length - 1,
            }}
            onDragOver={(event) => onBlockDragOver(event, index())}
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
                onDragStart={(event) => onHandleDragStart(event, index())}
                onDragEnd={resetDrag}
                onKeyDown={(event) => onHandleKeyDown(event, index())}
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
              <Show when={props.onAskBlock}>
                <button
                  type="button"
                  class="doc-block__ask"
                  title="把这个内容块作为引用发送给 AI"
                  onClick={() => props.onAskBlock?.(block)}
                >
                  发送给AI
                </button>
              </Show>
            </div>
            <div class="doc-block__body">
              <Markdown
                text={block.raw}
                renderers={props.renderers}
                instant
                softBreaks={true}
                baseDirectory={props.baseDirectory}
                onOpenFile={props.onOpenFile}
                onOpenImage={props.onOpenImage}
                execution={props.execution}
              />
            </div>
          </div>
        )}
      </For>
      <Show when={dragIndex() !== null}>
        <div
          class="doc-blocks__tail"
          classList={{ "is-drop-target": dropIndex() === blocks().length }}
          onDragOver={onTailDragOver}
          onDrop={onDrop}
        >
          拖到这里移动到末尾
        </div>
      </Show>
    </div>
  )
}
