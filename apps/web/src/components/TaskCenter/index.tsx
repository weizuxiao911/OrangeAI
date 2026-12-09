import { For, Show, createEffect, createMemo, createSignal, onCleanup, onMount } from "solid-js"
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
  readonly onToast: (message: string) => void
  readonly searchQuery?: string | undefined
  readonly refreshNonce?: number | undefined
}

const ALL_PROJECTS = "__all__"

const errorText = (cause: unknown): string =>
  cause instanceof Error ? cause.message : "定时任务加载失败"

export const TaskCenter = (props: TaskCenterProps) => {
  const [tasks, setTasks] = createSignal<readonly AutomationInfo[]>([])
  const [projects, setProjects] = createSignal<readonly ProjectLabel[]>([])
  const [loading, setLoading] = createSignal(true)
  const [error, setError] = createSignal("")
  const [selectedProjectID, setSelectedProjectID] = createSignal<string>(ALL_PROJECTS)
  const [busyID, setBusyID] = createSignal<string | null>(null)
  const [confirmingID, setConfirmingID] = createSignal<string | null>(null)
  let timer: number | undefined
  let inFlight = false

  const refresh = async (): Promise<void> => {
    if (inFlight) return
    inFlight = true
    try {
      const list = await api.automations()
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
      setError(errorText(cause))
    } finally {
      inFlight = false
      setLoading(false)
    }
  }

  createEffect(() => {
    props.refreshNonce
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

  const groups = createMemo(() => {
    const map = new Map<string, { id: string; name: string; tasks: AutomationInfo[] }>()
    for (const task of tasks()) {
      const id = task.projectID || task.directory
      const group = map.get(id) ?? { id, name: projectNameOf(task), tasks: [] }
      group.tasks.push(task)
      map.set(id, group)
    }
    return [...map.values()].sort((left, right) => left.name.localeCompare(right.name))
  })

  const visibleTasks = createMemo(() => {
    const selected = selectedProjectID()
    const inProject =
      selected === ALL_PROJECTS
        ? tasks()
        : (groups().find((item) => item.id === selected)?.tasks ?? [])
    const query = props.searchQuery?.trim().toLowerCase() ?? ""
    if (query.length === 0) return inProject
    return inProject.filter((task) =>
      `${task.name} ${task.action.type === "prompt" ? task.action.prompt ?? "" : task.action.type === "shell" ? task.action.command ?? "" : task.action.code ?? ""}`
        .toLowerCase()
        .includes(query),
    )
  })

  onMount(() => {
    void api.projects().then(setProjects).catch(() => undefined)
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

  /** 终止：让任务不再生效。恢复：让任务重新生效。删除：移除任务。 */
  const changeStatus = async (task: AutomationInfo, action: "pause" | "resume" | "delete"): Promise<void> => {
    setBusyID(task.id)
    try {
      if (action === "pause") await api.pauseAutomation(task.id)
      else if (action === "resume") await api.resumeAutomation(task.id)
      else await api.deleteAutomation(task.id)
      setConfirmingID(null)
      if (action === "delete") props.onToast("定时任务已删除")
      else if (action === "pause") props.onToast("定时任务已终止")
      else props.onToast("定时任务已恢复")
      await refresh()
    } catch (cause) {
      props.onToast(errorText(cause))
    } finally {
      setBusyID(null)
    }
  }

  /** 暂停：打断当前正在运行的任务实例（独立运行会话）。 */
  const stopRun = async (task: AutomationInfo): Promise<void> => {
    const runID = `ses_${task.id}_${task.runCount}`
    setBusyID(task.id)
    try {
      await api.interrupt(runID)
      props.onToast("已暂停当前运行")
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

  const IconButton = (props: {
    readonly label: string
    readonly danger?: boolean
    readonly disabled?: boolean
    readonly onClick: () => void
    readonly children: unknown
  }) => (
    <button
      type="button"
      class="task-card__icon-btn"
      classList={{ "is-danger": props.danger === true }}
      title={props.label}
      aria-label={props.label}
      disabled={props.disabled}
      onClick={(event) => {
        event.stopPropagation()
        props.onClick()
      }}
    >
      {props.children as any}
    </button>
  )

  const renderTaskCard = (task: AutomationInfo) => (
    <article class="task-card" data-state={task.status}>
      <header class="task-card__head">
        <span class="task-card__dot" aria-hidden="true" />
        <strong class="task-card__name" title={task.name}>
          {task.name}
        </strong>
        <span class="task-card__status">{statusLabel(task.status)}</span>
      </header>
      <div class="task-card__schedule">{triggerLabel(task.trigger, task.tz)}</div>
      <div class="task-card__meta">
        <span>项目：{projectNameOf(task)}</span>
        <span>下次：{formatAutomationTime(task.nextDueAt, task.tz)}</span>
        <span>最近：{outcomeLabel(task.lastOutcome)}</span>
      </div>
      <div class="task-card__prompt">{promptOf(task) || "—"}</div>
      <div class="task-card__runs">已运行 {task.runCount} 次</div>
      <footer class="task-card__actions">
        <Show when={confirmingID() === task.id}>
          <span class="task-card__confirm-text">确认删除这个任务？</span>
          <IconButton label="确认删除" danger disabled={busyID() === task.id} onClick={() => void changeStatus(task, "delete")}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5L20 7" /></svg>
          </IconButton>
          <IconButton label="取消" onClick={() => setConfirmingID(null)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
          </IconButton>
        </Show>
        <Show when={confirmingID() !== task.id}>
          <Show when={task.status === "active" && task.runCount > 0 && task.action.to?.subagent !== undefined}>
            <IconButton label="暂停当前运行" disabled={busyID() === task.id} onClick={() => void stopRun(task)}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
            </IconButton>
          </Show>
          <Show when={task.status === "active"}>
            <IconButton label="终止任务" disabled={busyID() === task.id} onClick={() => void changeStatus(task, "pause")}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8" /><path d="M8 8l8 8" /></svg>
            </IconButton>
          </Show>
          <Show when={task.status === "paused"}>
            <IconButton label="恢复任务" disabled={busyID() === task.id} onClick={() => void changeStatus(task, "resume")}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>
            </IconButton>
          </Show>
          <IconButton label="删除任务" danger disabled={busyID() === task.id} onClick={() => setConfirmingID(task.id)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" /></svg>
          </IconButton>
        </Show>
      </footer>
    </article>
  )

  return (
    <div class="task-center">
      <Show when={!loading()} fallback={<div class="task-center__state">正在加载任务…</div>}>
        <Show when={!error()} fallback={<div class="task-center__state task-center__state--error">{error()}</div>}>
          <div class="task-center__columns">
            <nav class="task-center__projects" aria-label="项目列表">
              <button
                type="button"
                class="task-center__project"
                classList={{ "is-active": selectedProjectID() === ALL_PROJECTS }}
                onClick={() => setSelectedProjectID(ALL_PROJECTS)}
              >
                <span class="task-center__project-name">全部</span>
                <span class="task-center__project-count">{tasks().length}</span>
              </button>
              <For each={groups()}>
                {(group) => (
                  <button
                    type="button"
                    class="task-center__project"
                    classList={{ "is-active": selectedProjectID() === group.id }}
                    onClick={() => setSelectedProjectID(group.id)}
                  >
                    <span class="task-center__project-name">{group.name}</span>
                    <span class="task-center__project-count">{group.tasks.length}</span>
                  </button>
                )}
              </For>
            </nav>
            <div class="task-center__tasks">
              <Show
                when={visibleTasks().length > 0}
                fallback={
                  <div class="task-center__empty">
                    <strong>{selectedProjectID() === ALL_PROJECTS ? "还没有定时任务" : "这个项目下没有任务"}</strong>
                    <p>在左侧对「任务管理」说一句：每天 9 点检查构建结果。</p>
                  </div>
                }
              >
                <div class="task-center__grid">
                  <For each={visibleTasks()}>{(task) => renderTaskCard(task)}</For>
                </div>
              </Show>
            </div>
          </div>
        </Show>
      </Show>
    </div>
  )
}
