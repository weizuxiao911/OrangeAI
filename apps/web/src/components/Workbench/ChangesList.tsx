import { For, Show } from "solid-js"
import type { VcsDiffFile } from "../../services/api"
import "./ChangesList.css"

const splitPath = (value: string): { readonly name: string; readonly dir: string } => {
  const index = value.lastIndexOf("/")
  if (index < 0) return { name: value, dir: "" }
  return { name: value.slice(index + 1), dir: value.slice(0, index) }
}

const statusLetter = (status: VcsDiffFile["status"]): string =>
  status === "added" ? "A" : status === "deleted" ? "D" : "M"

/** 路径超宽时悬停横向滚动，与文件目录列表同一交互。 */
const startPathMarquee = (path: HTMLSpanElement): void => {
  const text = path.querySelector<HTMLElement>(".changes-list__path-text")
  if (!text) return
  const overflow = text.scrollWidth - path.clientWidth
  if (overflow <= 1) {
    path.classList.remove("is-marquee")
    return
  }
  path.style.setProperty("--marquee-shift", `-${overflow + 8}px`)
  path.style.setProperty("--marquee-duration", `${Math.min(7, Math.max(1.5, (overflow + 8) / 35))}s`)
  path.classList.add("is-marquee")
}

const stopPathMarquee = (path: HTMLSpanElement): void => {
  path.classList.remove("is-marquee")
  path.style.removeProperty("--marquee-shift")
  path.style.removeProperty("--marquee-duration")
}

export interface ChangesListProps {
  readonly branch?: string | undefined
  readonly changes: readonly VcsDiffFile[] | undefined
  readonly loading: boolean
  readonly error: string
  readonly selected: string | undefined
  readonly onSelect: (file: VcsDiffFile) => void
  readonly onRefresh: () => void
}

export const ChangesList = (props: ChangesListProps) => (
  <div class="changes-list">
    <div class="changes-list__head">
      <span class="changes-list__title">变更</span>
      <Show when={props.branch}>
        {(branch) => (
          <span class="changes-list__branch" title={`当前分支 ${branch()}`}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="6" cy="6" r="2" />
              <circle cx="18" cy="6" r="2" />
              <circle cx="12" cy="18" r="2" />
              <path d="M6 8v3a3 3 0 0 0 3 3h6a3 3 0 0 0 3-3V8M12 14v2" />
            </svg>
            {branch()}
          </span>
        )}
      </Show>
      <span class="changes-list__count">{props.changes?.length ?? 0}</span>
    </div>
    <Show
      when={!props.loading}
      fallback={<div class="changes-list__state">正在读取变更…</div>}
    >
      <Show when={props.error.length === 0} fallback={
        <div class="changes-list__state changes-list__state--error">
          <span>{props.error}</span>
          <button type="button" class="changes-list__retry" onClick={props.onRefresh}>重试</button>
        </div>
      }>
        <Show
          when={(props.changes?.length ?? 0) > 0}
          fallback={<div class="changes-list__state">没有未提交的变更</div>}
        >
          <div class="changes-list__entries">
            <For each={props.changes}>
              {(file) => (
                <button
                  type="button"
                  class="changes-list__row"
                  classList={{ "is-active": props.selected === file.file }}
                  title={file.file}
                  onClick={() => props.onSelect(file)}
                >
                  <span class="changes-list__status" data-status={file.status}>
                    {statusLetter(file.status)}
                  </span>
                  <span class="changes-list__file">
                    <span class="changes-list__name" title={file.file}>
                      {splitPath(file.file).name}
                    </span>
                    <Show when={splitPath(file.file).dir.length > 0}>
                      <span
                        class="changes-list__path"
                        title={splitPath(file.file).dir}
                        onPointerEnter={(event) => startPathMarquee(event.currentTarget)}
                        onPointerLeave={(event) => stopPathMarquee(event.currentTarget)}
                      >
                        <span class="changes-list__path-text">{splitPath(file.file).dir}</span>
                      </span>
                    </Show>
                  </span>
                  <span class="changes-list__stat">
                    <b class="is-add">+{file.additions}</b>
                    <b class="is-del">-{file.deletions}</b>
                  </span>
                </button>
              )}
            </For>
          </div>
        </Show>
      </Show>
    </Show>
  </div>
)
