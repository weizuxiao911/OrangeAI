import { For, Show } from "solid-js"
import type { VcsDiffFile } from "../../services/api"
import "./ChangesList.css"

/** 多仓库变更列表里唯一标识一个文件：仓库根 + 相对仓库根路径。 */
export const changeSelectionKey = (root: string, file: string): string => `${root}\u0000${file}`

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

export interface ChangesGroup {
  readonly root: string
  readonly label: string
  readonly branch?: string | undefined
  readonly changes: readonly VcsDiffFile[]
  readonly error?: string | undefined
}

export interface ChangesListProps {
  readonly groups: readonly ChangesGroup[]
  /** 本次识别到的仓库总数（即使全部没有未提交变更）。 */
  readonly repoCount: number
  /** 正在发现 Git 仓库（扫描嵌套仓库）。 */
  readonly scanning: boolean
  readonly loading: boolean
  readonly selectedKey: string | undefined
  readonly onSelect: (group: ChangesGroup, file: VcsDiffFile) => void
  readonly onRefresh: () => void
  readonly onInit?: (() => void) | undefined
  readonly initializing?: boolean | undefined
  readonly initError?: string | undefined
}

const BranchIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="6" cy="6" r="2" />
    <circle cx="18" cy="6" r="2" />
    <circle cx="12" cy="18" r="2" />
    <path d="M6 8v3a3 3 0 0 0 3 3h6a3 3 0 0 0 3-3V8M12 14v2" />
  </svg>
)

export const ChangesList = (props: ChangesListProps) => {
  const total = (): number => props.groups.reduce((sum, group) => sum + group.changes.length, 0)
  return (
    <div class="changes-list">
      <div class="changes-list__head">
        <span class="changes-list__title">源代码管理</span>
        <Show when={props.loading && props.groups.length > 0}>
          <span class="changes-list__loading">刷新中…</span>
        </Show>
        <Show when={total() > 0}>
          <span class="changes-list__count">{total()}</span>
        </Show>
      </div>
      <Show
        when={!props.scanning}
        fallback={<div class="changes-list__state">正在查找 Git 仓库…</div>}
      >
        <Show
          when={props.repoCount > 0}
          fallback={
            <div class="changes-list__state">
              <span>当前目录不是 Git 仓库</span>
              <small class="changes-list__hint">可初始化 Git 仓库，或打开包含 .git 的目录</small>
              <Show when={props.onInit}>
                <button
                  type="button"
                  class="changes-list__init"
                  disabled={props.initializing === true}
                  onClick={() => props.onInit?.()}
                >
                  {props.initializing === true ? "正在初始化…" : "初始化 Git 仓库"}
                </button>
              </Show>
              <Show when={props.initError}>
                {(message) => <small class="changes-list__error">{message()}</small>}
              </Show>
            </div>
          }
        >
          <Show
            when={props.loading || props.groups.length > 0}
            fallback={
              <div class="changes-list__state">
                <span>没有未提交的变更</span>
                <small class="changes-list__hint">
                  {props.repoCount > 1 ? `已扫描 ${props.repoCount} 个 Git 仓库` : "当前仓库工作区干净"}
                </small>
              </div>
            }
          >
            <Show
              when={props.groups.length > 0}
              fallback={<div class="changes-list__state">正在读取变更…</div>}
            >
              <div class="changes-list__groups">
                <For each={props.groups}>
                  {(group) => (
                    <section class="changes-list__group" data-root={group.root}>
                      <div class="changes-list__group-head" title={group.root}>
                        <span class="changes-list__repo">{group.label}</span>
                        <Show when={group.branch}>
                          {(branch) => (
                            <span class="changes-list__branch" title={`当前分支 ${branch()}`}>
                              <BranchIcon />
                              {branch()}
                            </span>
                          )}
                        </Show>
                        <span class="changes-list__count">{group.changes.length}</span>
                      </div>
                      <Show
                        when={!(group.error && group.error.length > 0)}
                        fallback={
                          <div class="changes-list__state changes-list__state--error">
                            <span>{group.error}</span>
                            <button type="button" class="changes-list__retry" onClick={props.onRefresh}>
                              重试
                            </button>
                          </div>
                        }
                      >
                        <div class="changes-list__entries">
                          <For each={group.changes}>
                            {(file) => (
                              <button
                                type="button"
                                class="changes-list__row"
                                classList={{
                                  "is-active":
                                    props.selectedKey === changeSelectionKey(group.root, file.file),
                                }}
                                title={file.file}
                                onClick={() => props.onSelect(group, file)}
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
                                      <span class="changes-list__path-text">
                                        {splitPath(file.file).dir}
                                      </span>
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
                    </section>
                  )}
                </For>
              </div>
            </Show>
          </Show>
        </Show>
      </Show>
    </div>
  )
}
