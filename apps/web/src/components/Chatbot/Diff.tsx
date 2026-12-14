import { For, Show, createMemo } from "solid-js"
import { parsePatch } from "../../services/diffPatch"
import "./Diff.css"

export interface DiffFileInfo {
  readonly file: string
  readonly patch?: string
  readonly status?: string
  readonly additions?: number
  readonly deletions?: number
}

const statusLabel = (status: string | undefined): string => {
  switch (status) {
    case "added":
      return "新增"
    case "deleted":
      return "删除"
    case "modified":
      return "修改"
    default:
      return ""
  }
}

/**
 * 工具返回的统一 diff：`edit` / `write` / `apply_patch` 的 metadata.files[].patch。
 * 单文件默认展开，多文件默认折叠，展开后带行号与 +/- 配色。
 */
export const DiffView = (props: { readonly files: readonly DiffFileInfo[] }) => (
  <div class="diff">
    <For each={props.files}>
      {(file) => {
        const lines = createMemo(() => parsePatch(file.patch ?? ""))
        const additions = () =>
          file.additions ?? lines().filter((line) => line.kind === "add").length
        const deletions = () =>
          file.deletions ?? lines().filter((line) => line.kind === "del").length
        return (
          <details class="diff__file" open={props.files.length === 1}>
            <summary class="diff__head">
              <span class="diff__path" title={file.file}>
                {file.file}
              </span>
              <Show when={statusLabel(file.status)}>
                {(label) => <span class="diff__tag">{label()}</span>}
              </Show>
              <span class="diff__stat">
                <b class="is-add">+{additions()}</b>
                <b class="is-del">-{deletions()}</b>
              </span>
              <svg class="diff__chevron" viewBox="0 0 24 24" aria-hidden="true">
                <path d="m9 6 6 6-6 6" />
              </svg>
            </summary>
            <div class="diff__body">
              <For each={lines()}>
                {(line) => (
                  <div class="diff__line" data-kind={line.kind}>
                    <span class="diff__no">{line.old ?? ""}</span>
                    <span class="diff__no">{line.new ?? ""}</span>
                    <span class="diff__sign" aria-hidden="true">
                      {line.kind === "add" ? "+" : line.kind === "del" ? "-" : ""}
                    </span>
                    <span class="diff__code">{line.text}</span>
                  </div>
                )}
              </For>
              <Show when={lines().length === 0}>
                <div class="diff__empty">没有可显示的补丁内容</div>
              </Show>
            </div>
          </details>
        )
      }}
    </For>
  </div>
)
