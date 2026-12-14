import { For, Show, createMemo, createSignal, onCleanup, onMount } from "solid-js"
import { isBinaryPatch, pairPatchLines, parsePatch, type DiffPair } from "../../services/diffPatch"
import type { VcsDiffFile } from "../../services/api"
import "./FileDiffView.css"

/** 首屏渲染行数上限；超出部分点「展开全部」再渲染。 */
const RENDER_LIMIT = 2000
/** 容器窄于此宽度时回退为统一 diff。 */
const NARROW_WIDTH = 720

const statusLabel = (status: VcsDiffFile["status"]): string =>
  status === "added" ? "新增" : status === "deleted" ? "删除" : "修改"

interface UnifiedLine {
  readonly kind: "add" | "del" | "context"
  readonly no: number
  readonly text: string
}

const unifiedLines = (pair: DiffPair): UnifiedLine[] => {
  if (pair.kind === "hunk") return []
  if (pair.kind === "context") {
    return pair.old ? [{ kind: "context", no: pair.old.no, text: pair.old.text }] : []
  }
  const lines: UnifiedLine[] = []
  if (pair.old) lines.push({ kind: "del", no: pair.old.no, text: pair.old.text })
  if (pair.new) lines.push({ kind: "add", no: pair.new.no, text: pair.new.text })
  return lines
}

export const FileDiffView = (props: { readonly file: VcsDiffFile }) => {
  const lines = createMemo(() => parsePatch(props.file.patch ?? ""))
  const pairs = createMemo(() => pairPatchLines(lines()))
  const [limit, setLimit] = createSignal(RENDER_LIMIT)
  const [narrow, setNarrow] = createSignal(false)
  let host: HTMLDivElement | undefined

  onMount(() => {
    if (!host) return
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0
      if (width > 0) setNarrow(width < NARROW_WIDTH)
    })
    observer.observe(host)
    onCleanup(() => observer.disconnect())
  })

  const visible = createMemo(() => pairs().slice(0, limit()))
  const remaining = createMemo(() => pairs().length - visible().length)
  const emptyLabel = (): string =>
    /(^|\n)rename (from|to) /.test(props.file.patch ?? "") ? "重命名，无内容差异" : "空文件"

  return (
    <div class="file-diff" ref={host}>
      <header class="file-diff__head">
        <strong class="file-diff__path" title={props.file.file}>{props.file.file}</strong>
        <span class="file-diff__tag" data-status={props.file.status}>{statusLabel(props.file.status)}</span>
        <span class="file-diff__stat">
          <b class="is-add">+{props.file.additions}</b>
          <b class="is-del">-{props.file.deletions}</b>
        </span>
      </header>
      <Show
        when={!isBinaryPatch(props.file.patch)}
        fallback={<div class="file-diff__empty">二进制文件，无法显示差异</div>}
      >
        <Show when={pairs().length > 0} fallback={<div class="file-diff__empty">{emptyLabel()}</div>}>
          <div class="file-diff__body" classList={{ "is-narrow": narrow() }}>
            <For each={visible()}>
              {(pair) =>
                pair.kind === "hunk" ? (
                  <div class="file-diff__hunk">{pair.text}</div>
                ) : narrow() ? (
                  <For each={unifiedLines(pair)}>
                    {(line) => (
                      <div class="file-diff__line" data-kind={line.kind}>
                        <span class="file-diff__no">{line.no}</span>
                        <span class="file-diff__sign" aria-hidden="true">
                          {line.kind === "add" ? "+" : line.kind === "del" ? "-" : ""}
                        </span>
                        <span class="file-diff__code">{line.text}</span>
                      </div>
                    )}
                  </For>
                ) : (
                  <div class="file-diff__row">
                    <span class="file-diff__no">{pair.old?.no ?? ""}</span>
                    <span class="file-diff__sign" aria-hidden="true">
                      {pair.old ? (pair.new ? "" : "-") : ""}
                    </span>
                    <span
                      class="file-diff__code"
                      data-kind={pair.old ? (pair.new ? "context" : "del") : undefined}
                    >
                      {pair.old?.text ?? ""}
                    </span>
                    <span class="file-diff__no">{pair.new?.no ?? ""}</span>
                    <span class="file-diff__sign" aria-hidden="true">
                      {pair.new ? (pair.old ? "" : "+") : ""}
                    </span>
                    <span
                      class="file-diff__code"
                      data-kind={pair.new ? (pair.old ? "context" : "add") : undefined}
                    >
                      {pair.new?.text ?? ""}
                    </span>
                  </div>
                )
              }
            </For>
            <Show when={remaining() > 0}>
              <button
                type="button"
                class="file-diff__more"
                onClick={() => setLimit((value) => value + RENDER_LIMIT)}
              >
                展开全部（剩余 {remaining()} 行）
              </button>
            </Show>
          </div>
        </Show>
      </Show>
    </div>
  )
}
