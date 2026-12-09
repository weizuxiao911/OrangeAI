import { For, Show, createEffect, createSignal, onCleanup, onMount } from "solid-js"
import { api } from "../../services/api"
import {
  formatAutomationTime,
  outcomeLabel,
  statusLabel,
  triggerLabel,
  type AutomationInfo,
} from "../../services/automation"
import "./TaskCenter.css"

interface ProjectLabel {
  readonly id: string
  readonly canonical: string
  readonly name?: string | undefined
}

export interface TaskCenterProps {
  /** 限定到某个项目目录；不传时列出所有项目的定时任务。 */
  readonly directory?: string | undefined
  readonly onToast: (message: string) => void
  readonly onOpenRun: (task: AutomationInfo) => void
  readonly onOpenTask?: ((task: AutomationInfo) => void) | undefined
}

const errorText = (cause: unknown): string =>
  cause instanceof Error ? cause.message : "定时任务加载失败"

export const TaskCenter = (props: TaskCenterProps) => {
  const [tasks, setTasks] = createSignal<readonly AutomationInfo[]>([])
  const [projects, setProjects] = createSignal<readonly ProjectLabel[]>([])
  const [loading, setLoading] = createSignal(true)
  const [error, setError] = createSignal("")
  const [selected, setSelected] = createSignal<AutomationInfo | null>(null)
  const [busyID, setBusyID] = createSignal<string | null>(null)
  const [confirmingID, setConfirmingID] = createSignal<string | null>(null)
  let timer: number | undefined
  let inFlightDirectory: string | undefined

  const directoryKey = (directory: string | undefined): string => directory ?? "__all__"

  const refresh = async (): Promise<void> => {
    const directory = props.directory
    if (inFlightDirectory === directoryKey(directory)) return
    inFlightDirectory = directoryKey(directory)
    try {
      const list = await api.automations(directory === undefined ? undefined : { directory })
      if (props.directory !== directory) return
      setTasks(
        [...list].sort((left, right) => {
          if (left.status !== right.status) {
            const order = { active: 0, paused: 1, done: 2 }
            return order[left.status] - order[right.status]
          }
          return (left.nextDueAt ?? Number.MAX_SAFE_INTEGER) - (right.nextDueAt ?? Number.MAX_SAFE_INTEGER)
        }),
      )
      setError("")
    } catch (cause) {
      if (props.directory === directory) setError(errorText(cause))
    } finally {
      if (inFlightDirectory === directoryKey(directory)) inFlightDirectory = undefined
      setLoading(false)
    }
  }

  createEffect(() => {
    props.directory
    setLoading(true)
    setSelected(null)
    void refresh()
  })

  const projectNameOf = (task: AutomationInfo): string => {
    const byID = projects().find((item) => item.id === task.projectID)
    const byDirectory = projects().find((item) => item.canonical === task.directory)
    const project = byID ?? byDirectory
    if (project?.name) return project.name
    const segments = task.directory.split(/[\\/]/).filter(Boolean)
    return project?.canonical.split(/[\\/]/).filter(Boolean).pop() ?? segments.pop() ?? "其他项目"
  }

  onMount(() => {
    void api.projects().then(setProjects).catch(() => undefined)
    // Task state changes are minute-level; polling four times a second while
    // the tab is hidden only burns battery.
    timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh()
    }, 8000)
    const onVisible = (): void => {
      if (document.visibilityState === "visible") void refresh()
    }
    document.addEventListener("visibilitychange", onVisible)
    onCleanup(() => {
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", onVisible)
    })
  })

  const runAction = async (
    task: AutomationInfo,
    action: "pause" | "resume" | "delete",
  ): Promise<void> => {
    setBusyID(task.id)
    try {
      if (action === "pause") await api.pauseAutomation(task.id)
      else if (action === "resume") await api.resumeAutomation(task.id)
      else await api.deleteAutomation(task.id)
      setConfirmingID(null)
      if (action === "delete" && selected()?.id === task.id) setSelected(null)
      if (action === "delete") props.onToast("定时任务已删除")
      else if (action === "pause") props.onToast("定时任务已暂停")
      else props.onToast("定时任务已恢复")
      await refresh()
    } catch (cause) {
      props.onToast(errorText(cause))
    } finally {
      setBusyID(null)
    }
  }

  const promptOf = (task: AutomationInfo): string =>
    task.action.type === "prompt"
      ? (task.action.prompt ?? "")
      : task.action.type === "shell"
        ? (task.action.command ?? "")
        : (task.action.code ?? "")

  const renderTaskCard = (task: AutomationInfo) => (
    <article
      class="task-card"
      data-state={task.status}
      onClick={() => setSelected(task)}
    >
      <header class="task-card__head">
        <span class="task-card__dot" aria-hidden="true" />
        <strong class="task-card__name" title={task.name}>
          {task.name}
        </strong>
        <span class="task-card__status">{statusLabel(task.status)}</span>
      </header>
      <div class="task-card__schedule">{triggerLabel(task.trigger, task.tz)}</div>
      <div class="task-card__meta">
        <span class="task-card__project" title={task.directory}>
          {projectNameOf(task)}
        </span>
        <span>下次：{formatAutomationTime(task.nextDueAt, task.tz)}</span>
        <span>最近：{outcomeLabel(task.lastOutcome)}</span>
      </div>
      <div class="task-card__prompt">{promptOf(task) || "—"}</div>
      <footer class="task-card__actions" onClick={(event) => event.stopPropagation()}>
        <Show
          when={task.status === "active"}
          fallback={
            <Show when={task.status === "paused"}>
              <button
                type="button"
                class="task-card__action"
                disabled={busyID() === task.id}
                onClick={() => void runAction(task, "resume")}
              >
                恢复
              </button>
            </Show>
          }
        >
          <button
            type="button"
            class="task-card__action"
            disabled={busyID() === task.id}
            onClick={() => void runAction(task, "pause")}
          >
            暂停
          </button>
        </Show>
        <Show
          when={confirmingID() === task.id}
          fallback={
            <button
              type="button"
              class="task-card__action task-card__action--danger"
              disabled={busyID() === task.id}
              onClick={() => setConfirmingID(task.id)}
            >
              删除
            </button>
          }
        >
          <button
            type="button"
            class="task-card__action task-card__action--danger"
            disabled={busyID() === task.id}
            onClick={() => void runAction(task, "delete")}
          >
            确认删除
          </button>
          <button
            type="button"
            class="task-card__action"
            onClick={() => setConfirmingID(null)}
          >
            取消
          </button>
        </Show>
        <Show when={task.runCount > 0 && task.action.to?.subagent !== undefined}>
          <button
            type="button"
            class="task-card__action"
            onClick={() => props.onOpenRun(task)}
          >
            运行结果
          </button>
        </Show>
        <Show when={props.onOpenTask !== undefined && task.sessionID !== undefined}>
          <button
            type="button"
            class="task-card__action"
            onClick={() => props.onOpenTask?.(task)}
          >
            打开任务
          </button>
        </Show>
        <span class="task-card__spacer" />
        <span class="task-card__runs">{task.runCount} 次</span>
      </footer>
    </article>
  )

  return (
    <div class="task-center">
      <Show
        when={selected()}
        fallback={
          <>
            <header class="task-center__bar">
              <div class="task-center__bar-title">
                <span>已有任务</span>
                <span class="task-center__count">{tasks().length}</span>
              </div>
              <button
                type="button"
                class="task-center__refresh"
                title="刷新定时任务"
                onClick={() => void refresh()}
              >
                刷新
              </button>
            </header>
            <p class="task-center__hint">
              这里列出所有项目的定时任务，运行结果回到各自的项目会话。
            </p>

              <Show when={!loading()} fallback={<div class="task-center__state">正在加载任务…</div>}>
                <Show when={!error()} fallback={<div class="task-center__state task-center__state--error">{error()}</div>}>
                  <Show
                    when={tasks().length > 0}
                    fallback={
                      <div class="task-center__empty">
                        <strong>还没有定时任务</strong>
                        <p>在左侧对「任务管理」说一句：每天 9 点检查构建结果。</p>
                        <small>任务会出现在这里，运行历史从任务会话查看。</small>
                      </div>
                    }
                  >
                    <div class="task-center__grid">
                      <For each={tasks()}>{(task) => renderTaskCard(task)}</For>
                    </div>
                  </Show>
                </Show>
              </Show>
          </>
        }
      >
        {(task) => (
          <div class="task-detail">
            <button
              type="button"
              class="task-detail__back"
              onClick={() => setSelected(null)}
            >
              ← 全部任务
            </button>
            <div class="task-detail__head">
              <span class="task-card__dot" data-state={task().status} aria-hidden="true" />
              <div>
                <h2>{task().name}</h2>
                <p>{triggerLabel(task().trigger, task().tz)} · {statusLabel(task().status)}</p>
              </div>
            </div>
            <div class="task-detail__stats">
              <span class="task-card__project" title={task().directory}>
                项目：{projectNameOf(task())}
              </span>
              <span>下次：{formatAutomationTime(task().nextDueAt, task().tz)}</span>
              <span>最近：{outcomeLabel(task().lastOutcome)}</span>
              <span>已运行：{task().runCount} 次</span>
            </div>
            <div class="task-detail__block">
              <span class="task-detail__label">任务内容</span>
              <pre>{promptOf(task()) || "—"}</pre>
            </div>
            <div class="task-detail__block">
              <span class="task-detail__label">最近输出</span>
              <pre>{task().action.to?.subagent && task().lastOutput?.startsWith("Started subagent")
                ? "已在独立子会话中执行，任务管理对话不受影响。"
                : task().lastOutput?.trim() || "还没有运行输出"}</pre>
            </div>
            <div class="task-detail__actions">
              <Show when={props.onOpenTask !== undefined && task().sessionID !== undefined}>
                <button
                  type="button"
                  class="task-detail__action"
                  onClick={() => props.onOpenTask?.(task())}
                >
                  打开任务会话
                </button>
              </Show>
              <Show when={task().runCount > 0 && task().action.to?.subagent !== undefined}>
                <button
                  type="button"
                  class="task-detail__action"
                  onClick={() => props.onOpenRun(task())}
                >
                  查看最近运行
                </button>
              </Show>
              <Show
                when={task().status === "active"}
                fallback={
                  <Show when={task().status === "paused"}>
                    <button
                      type="button"
                      class="task-detail__action"
                      disabled={busyID() === task().id}
                      onClick={() => void runAction(task(), "resume")}
                    >
                      恢复任务
                    </button>
                  </Show>
                }
              >
                <button
                  type="button"
                  class="task-detail__action"
                  disabled={busyID() === task().id}
                  onClick={() => void runAction(task(), "pause")}
                >
                  暂停任务
                </button>
              </Show>
              <Show
                when={confirmingID() === task().id}
                fallback={
                  <button
                    type="button"
                    class="task-detail__action task-detail__action--danger"
                    disabled={busyID() === task().id}
                    onClick={() => setConfirmingID(task().id)}
                  >
                    删除任务
                  </button>
                }
              >
                <button
                  type="button"
                  class="task-detail__action task-detail__action--danger"
                  disabled={busyID() === task().id}
                  onClick={() => void runAction(task(), "delete")}
                >
                  确认删除
                </button>
                <button
                  type="button"
                  class="task-detail__action"
                  onClick={() => setConfirmingID(null)}
                >
                  取消
                </button>
              </Show>
            </div>
          </div>
        )}
      </Show>
    </div>
  )
}
