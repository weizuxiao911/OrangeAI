import { For, Show, createMemo, createSignal } from "solid-js"
import { isBinaryPatch, parsePatch, type PatchLine } from "../../services/diffPatch"
import type { VcsDiffFile } from "../../services/api"
import "./FileDiffView.css"

/** 首屏渲染条目上限；超出部分点「展开全部」再渲染。 */
const RENDER_LIMIT = 2000
/** 连续未变化行超过该长度时折叠中间部分，让改动一眼可见。 */
const FOLD_THRESHOLD = 8
/** 折叠时保留在头尾的未变化行数。 */
const FOLD_KEEP = 3

const statusLabel = (status: VcsDiffFile["status"]): string =>
  status === "added" ? "新增" : status === "deleted" ? "删除" : "修改"

interface FoldItem {
  readonly kind: "fold"
  readonly key: string
  readonly lines: readonly PatchLine[]
}

type Item = { readonly kind: "line"; readonly line: PatchLine } | FoldItem

/** 长段未变化上下文折叠成一行，改动不会被淹没在大段相同内容里。 */
const foldLines = (lines: readonly PatchLine[]): Item[] => {
  const items: Item[] = []
  let index = 0
  while (index < lines.length) {
    const line = lines[index]!
    if (line.kind !== "context") {
      items.push({ kind: "line", line })
      index += 1
      continue
    }
    let end = index
    while (end < lines.length && lines[end]!.kind === "context") end += 1
    const run = lines.slice(index, end)
    if (run.length > FOLD_THRESHOLD + FOLD_KEEP * 2) {
      for (const kept of run.slice(0, FOLD_KEEP)) items.push({ kind: "line", line: kept })
      items.push({ kind: "fold", key: `fold-${index}`, lines: run.slice(FOLD_KEEP, run.length - FOLD_KEEP) })
      for (const kept of run.slice(run.length - FOLD_KEEP)) items.push({ kind: "line", line: kept })
    } else {
      for (const kept of run) items.push({ kind: "line", line: kept })
    }
    index = end
  }
  return items
}

export const FileDiffView = (props: {
  readonly file: VcsDiffFile
  /** 提供时在头部右侧显示「返回文件」按钮（文件树右键查看 Diff 时用）。 */
  readonly onBack?: (() => void) | undefined
}) => {
  const lines = createMemo(() => parsePatch(props.file.patch ?? ""))
  const items = createMemo(() => foldLines(lines()))
  const [expanded, setExpanded] = createSignal<ReadonlySet<string>>(new Set())
  const [limit, setLimit] = createSignal(RENDER_LIMIT)

  const visible = createMemo(() => items().slice(0, limit()))
  const remaining = createMemo(() => items().length - visible().length)
  const emptyLabel = (): string =>
    /(^|\n)rename (from|to) /.test(props.file.patch ?? "") ? "重命名，无内容差异" : "空文件"

  const toggleFold = (key: string): void => {
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const renderLine = (line: PatchLine) => {
    if (line.kind === "hunk") return <div class="file-diff__hunk">{line.text}</div>
    return (
      <div class="file-diff__line" data-kind={line.kind}>
        <span class="file-diff__no">{line.old ?? ""}</span>
        <span class="file-diff__no">{line.new ?? ""}</span>
        <span class="file-diff__sign" aria-hidden="true">
          {line.kind === "add" ? "+" : line.kind === "del" ? "-" : ""}
        </span>
        <span class="file-diff__code">{line.text}</span>
      </div>
    )
  }

  return (
    <div class="file-diff">
      <header class="file-diff__head">
        <strong class="file-diff__path" title={props.file.file}>{props.file.file}</strong>
        <span class="file-diff__tag" data-status={props.file.status}>{statusLabel(props.file.status)}</span>
        <span class="file-diff__stat">
          <b class="is-add">+{props.file.additions}</b>
          <b class="is-del">-{props.file.deletions}</b>
        </span>
        <Show when={props.onBack}>
          <button
            type="button"
            class="file-diff__back"
            title="关闭 Diff，返回文件预览"
            onClick={() => props.onBack?.()}
          >
            返回文件
          </button>
        </Show>
      </header>
      <Show
        when={!isBinaryPatch(props.file.patch)}
        fallback={<div class="file-diff__empty">二进制文件，无法显示差异</div>}
      >
        <Show when={lines().length > 0} fallback={<div class="file-diff__empty">{emptyLabel()}</div>}>
          <div class="file-diff__body">
            <For each={visible()}>
              {(item) =>
                item.kind === "fold" ? (
                  <Show
                    when={expanded().has(item.key)}
                    fallback={
                      <button
                        type="button"
                        class="file-diff__fold"
                        onClick={() => toggleFold(item.key)}
                      >
                        ⋯ {item.lines.length} 行未变化，点击展开
                      </button>
                    }
                  >
                    <For each={item.lines}>{renderLine}</For>
                  </Show>
                ) : (
                  renderLine(item.line)
                )
              }
            </For>
            <Show when={remaining() > 0}>
              <button
                type="button"
                class="file-diff__more"
                onClick={() => setLimit((value) => value + RENDER_LIMIT)}
              >
                展开全部（剩余 {remaining()} 项）
              </button>
            </Show>
          </div>
        </Show>
      </Show>
    </div>
  )
}
