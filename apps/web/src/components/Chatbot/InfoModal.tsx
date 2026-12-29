import { For, Show, createMemo, createSignal, onCleanup, onMount } from "solid-js"
import type { SessionInfo } from "@opencode/client"
import { api, type BackgroundJobInfo, type SessionAssetCounts, type SessionAssetInfo, type SessionStatsInfo } from "../../services/api"
import "./InfoModal.css"

export type InfoMode = "usage" | "status" | "stats" | "assets"

export interface InfoContext {
  readonly sessionID: string
  readonly title: string
  readonly agent: string
  readonly model: string
  readonly running: boolean
  readonly elapsed: string
  readonly messages: number
  readonly tokens?: {
    readonly input: number
    readonly output: number
    readonly reasoning: number
  }
  readonly cost?: number
}

interface StatProps {
  readonly label: string
  readonly value: string
  readonly hint?: string | undefined
}

interface InfoModalProps {
  readonly mode: InfoMode
  readonly context: InfoContext
  /** Working directory of the current workspace; shown as the usage scope. */
  readonly directory?: string | undefined
  /** OpenCode project of the current session; usage defaults to this scope. */
  readonly projectID?: string | undefined
  readonly onClose: () => void
  readonly onToast: (message: string) => void
  /** 打开会话产物对应的本地文件（在资源管理工作区预览）。 */
  readonly onOpenFile?: ((path: string) => void) | undefined
}

interface UsageTotals {
  readonly input: number
  readonly output: number
  readonly reasoning: number
  readonly cacheRead: number
}

interface UsageOverview {
  readonly total: number
  readonly input: number
  readonly output: number
  readonly reasoning: number
  readonly cacheRead: number
  readonly sessions: number
  readonly subagents: number
  readonly activeDays: number
  readonly cost: number
  readonly prompts?: number | undefined
  readonly steps?: number | undefined
  readonly tools?: {
    readonly calls: number
    readonly succeeded: number
    readonly failed: number
    readonly unfinished: number
  } | undefined
}

const compact = (value: number): string => {
  if (!Number.isFinite(value)) return "—"
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(2)}B`
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`
  return String(value)
}

const exact = (value: number): string =>
  Number.isFinite(value) ? value.toLocaleString("zh-CN") : "—"

const money = (value: number): string =>
  Number.isFinite(value) && value > 0 ? `$${value.toFixed(4)}` : "$0"

const closeIcon = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="m6.5 6.5 11 11m0-11-11 11" />
  </svg>
)

const Stat = (props: StatProps) => (
  <div class="info-stat">
    <span class="info-stat__label">{props.label}</span>
    <strong class="info-stat__value">{props.value}</strong>
    <Show when={props.hint}><span class="info-stat__hint">{props.hint}</span></Show>
  </div>
)

type UsageScope = "project" | "global"

const dayKey = (value: number): string => {
  const date = new Date(value)
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`
}

const sessionTotal = (session: SessionInfo): number =>
  (session.tokens?.input ?? 0) + (session.tokens?.output ?? 0) + (session.tokens?.reasoning ?? 0)

const sessionWhen = (value: number): string => {
  const date = new Date(value)
  const sameDay = dayKey(value) === dayKey(Date.now())
  if (sameDay) return date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })
  return `${date.getMonth() + 1}月${date.getDate()}日`
}

/** Segment width for the token breakdown bar; keeps tiny parts visible. */
const share = (part: number, total: number): number => {
  if (total <= 0) return 0
  return Math.max((part / total) * 100, part > 0 ? 2 : 0)
}

const jobKindLabel = (kind: string): string => {
  switch (kind) {
    case "shell":
      return "命令"
    case "subagent":
      return "子代理"
    case "image":
      return "生图"
    case "video":
      return "视频"
    case "codemode":
      return "CodeMode"
    default:
      return kind
  }
}

const jobStatusLabel = (status: string): string => {
  switch (status) {
    case "running":
      return "运行中"
    case "completed":
      return "已完成"
    case "error":
      return "失败"
    case "cancelled":
      return "已取消"
    default:
      return status
  }
}

const jobTitle = (job: BackgroundJobInfo): string =>
  job.title ?? job.description ?? job.command ?? job.path ?? job.agent ?? job.id

const jobProgressLabel = (job: BackgroundJobInfo): string => {
  const progress = job.progress
  if (!progress) return ""
  if (typeof progress.progress === "number") {
    const total = typeof progress.total === "number" && progress.total > 0 ? progress.total : undefined
    const pct = total !== undefined ? Math.round((progress.progress / total) * 100) : Math.round(progress.progress * 100)
    return `${progress.message ?? progress.phase ?? "进度"} ${Math.min(100, Math.max(0, pct))}%`
  }
  return progress.message ?? progress.phase ?? ""
}

const assetTypeLabel = (type: string): string => {
  switch (type) {
    case "image":
      return "图片"
    case "video":
      return "视频"
    case "audio":
      return "音频"
    case "document":
      return "文档"
    default:
      return type
  }
}

const formatBytes = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B"
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${bytes} B`
}

const assetCountFor = (counts: SessionAssetCounts | null, type: string): number => {
  if (counts === null) return 0
  switch (type) {
    case "image":
      return counts.image
    case "video":
      return counts.video
    case "audio":
      return counts.audio
    case "document":
      return counts.document
    default:
      return 0
  }
}

const assetDisplayName = (asset: SessionAssetInfo): string => {
  const name = asset.name?.trim()
  if (name) return name
  const path = asset.path?.trim()
  if (path) return path.split(/[\\/]/).filter(Boolean).pop() ?? path
  return asset.text?.trim().slice(0, 60) || asset.mime || asset.id
}

export const InfoModal = (props: InfoModalProps) => {
  const [stats, setStats] = createSignal<SessionStatsInfo | null>(null)
  const [sessions, setSessions] = createSignal<readonly SessionInfo[]>([])
  const [loading, setLoading] = createSignal(false)
  const [scope, setScope] = createSignal<UsageScope>(props.projectID ? "project" : "global")
  const [jobs, setJobs] = createSignal<readonly BackgroundJobInfo[]>([])
  const [jobsLoading, setJobsLoading] = createSignal(false)
  const [jobBusy, setJobBusy] = createSignal<string | null>(null)
  const [assets, setAssets] = createSignal<readonly SessionAssetInfo[]>([])
  const [assetCounts, setAssetCounts] = createSignal<SessionAssetCounts | null>(null)
  const [assetsLoading, setAssetsLoading] = createSignal(false)
  const [assetsError, setAssetsError] = createSignal("")
  const [assetFilter, setAssetFilter] = createSignal<"all" | "image" | "video" | "audio" | "document">("all")

  const hasSession = (): boolean => props.context.sessionID !== "—"

  const loadJobs = async (): Promise<void> => {
    if (!hasSession()) return
    setJobsLoading(true)
    try {
      setJobs(await api.jobs({ sessionID: props.context.sessionID, descendants: true }))
    } catch (error) {
      props.onToast(error instanceof Error ? error.message : "加载后台任务失败")
    } finally {
      setJobsLoading(false)
    }
  }

  const cancelJob = async (job: BackgroundJobInfo): Promise<void> => {
    if (jobBusy() !== null) return
    setJobBusy(job.id)
    try {
      await api.cancelJob(job.id)
      props.onToast("已取消后台任务")
      await loadJobs()
    } catch (error) {
      props.onToast(error instanceof Error ? error.message : "取消后台任务失败")
    } finally {
      setJobBusy(null)
    }
  }

  const loadAssets = async (filter = assetFilter()): Promise<void> => {
    if (!hasSession()) return
    setAssetsLoading(true)
    setAssetsError("")
    try {
      const result = await api.sessionAssets(props.context.sessionID, {
        ...(filter === "all" ? {} : { type: filter }),
        limit: 100,
        counts: true,
      })
      setAssets(Array.isArray(result.data) ? result.data : [])
      setAssetCounts(result.counts ?? null)
    } catch (error) {
      setAssets([])
      setAssetCounts(null)
      setAssetsError(error instanceof Error ? error.message : "加载会话产物失败")
    } finally {
      setAssetsLoading(false)
    }
  }

  const switchAssetFilter = (next: "all" | "image" | "video" | "audio" | "document"): void => {
    if (assetFilter() === next) return
    setAssetFilter(next)
    void loadAssets(next)
  }

  /** 本弹窗的一次加载：按范围取官方统计，两个 tab 都要会话明细。 */
  const loadUsage = async () => {
    setLoading(true)
    try {
      const project = props.projectID
      const [list, summary] = await Promise.all([
        api.sessions({ order: "desc", limit: 1000 }).catch(() => [] as readonly SessionInfo[]),
        scope() === "global"
          ? api.sessionStats({ tools: "summary" }).catch(() => null)
          : project === undefined
            ? Promise.resolve(null)
            : api.sessionStats({ tools: "summary", project }).catch(() => null),
      ])
      setSessions(list)
      setStats(summary)
    } catch (error) {
      props.onToast(error instanceof Error ? error.message : "加载用量失败")
    } finally {
      setLoading(false)
    }
  }
  const loadStats = async () => {
    if (props.mode === "usage") return loadUsage()
    setLoading(true)
    try {
      setStats(await api.sessionStats({ tools: "summary" }))
    } catch (error) {
      props.onToast(error instanceof Error ? error.message : "加载用量失败")
    } finally {
      setLoading(false)
    }
  }

  const switchScope = (next: UsageScope): void => {
    if (scope() === next) return
    setScope(next)
    void loadUsage()
  }

  onMount(() => {
    if (props.mode === "usage" || props.mode === "stats") void loadStats()
    if (props.mode === "status") void loadJobs()
    if (props.mode === "assets") void loadAssets("all")
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") props.onClose()
    }
    window.addEventListener("keydown", onKey)
    onCleanup(() => window.removeEventListener("keydown", onKey))
  })

  const title = () =>
    props.mode === "usage"
      ? "用量概览"
      : props.mode === "status"
        ? "当前状态"
        : props.mode === "assets"
          ? "会话产物"
          : "本会话统计"

  /** 当前 tab 覆盖的会话：项目按 projectID 汇总，全局不筛。 */
  const scoped = createMemo<readonly SessionInfo[]>(() => {
    const list = sessions()
    const project = props.projectID
    if (scope() === "global" || project === undefined) return list
    return list.filter((session) => session.projectID === project)
  })

  /** 项目根目录：取范围内会话目录的公共前缀，避免只显示当前会话目录。 */
  const scopeRoot = createMemo<string | undefined>(() => {
    const dirs = scoped()
      .map((session) => session.location?.directory)
      .filter((directory): directory is string => typeof directory === "string" && directory.length > 0)
    if (dirs.length === 0) return props.directory
    const first = dirs[0]
    if (first === undefined) return props.directory
    const parts = first.split("/")
    for (const directory of dirs.slice(1)) {
      const other = directory.split("/")
      let index = 0
      while (index < parts.length && index < other.length && parts[index] === other[index]) index += 1
      parts.length = index
    }
    const root = parts.join("/")
    return root.length > 0 ? root : "/"
  })

  const usage = createMemo(() => {
    const list = scoped()
    let input = 0
    let output = 0
    let reasoning = 0
    let cacheRead = 0
    let cost = 0
    let roots = 0
    let subagents = 0
    const days = new Set<string>()
    for (const session of list) {
      input += session.tokens?.input ?? 0
      output += session.tokens?.output ?? 0
      reasoning += session.tokens?.reasoning ?? 0
      cacheRead += session.tokens?.cache?.read ?? 0
      cost += typeof session.cost === "number" ? session.cost : 0
      if (session.parentID === undefined) roots += 1
      else subagents += 1
      days.add(dayKey(session.time.updated ?? session.time.created))
    }
    return { input, output, reasoning, cacheRead, cost, roots, subagents, activeDays: days.size }
  })

  const sessionRows = createMemo(() =>
    [...scoped()].sort((left, right) => sessionTotal(right) - sessionTotal(left)),
  )

  /** Unified overview so both tabs render the same hero/grid. */
  const overview = createMemo<UsageOverview>(() => {
    const summary = stats()
    if (summary !== null) {
      return {
        total:
          summary.tokens.input + summary.tokens.output + summary.tokens.reasoning,
        input: summary.tokens.input,
        output: summary.tokens.output,
        reasoning: summary.tokens.reasoning,
        cacheRead: summary.tokens.cache.read,
        sessions: summary.sessions,
        subagents: summary.subagents,
        activeDays: summary.activeDays,
        cost: summary.cost,
        prompts: summary.prompts,
        steps: summary.steps,
        tools: summary.tools.totals,
      }
    }
    const totals = usage()
    return {
      total: totals.input + totals.output + totals.reasoning,
      input: totals.input,
      output: totals.output,
      reasoning: totals.reasoning,
      cacheRead: totals.cacheRead,
      sessions: totals.roots,
      subagents: totals.subagents,
      activeDays: totals.activeDays,
      cost: totals.cost,
    }
  })

  return (
    <div class="modal-layer" role="presentation" onPointerDown={props.onClose}>
      <section
        class="model-modal info-modal"
        classList={{ "info-modal--wide": props.mode === "usage" }}
        role="dialog"
        aria-modal="true"
        aria-label={title()}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <header class="model-modal__head">
          <strong>{title()}</strong>
          <span class="grow" />
          <Show when={props.mode === "usage" || props.mode === "stats" || props.mode === "assets"}>
            <button
              class="info-refresh info-refresh--head"
              onClick={() => {
                if (props.mode === "assets") void loadAssets()
                else void loadStats()
              }}
              disabled={loading() || (props.mode === "assets" && assetsLoading())}
            >
              {props.mode === "assets"
                ? assetsLoading()
                  ? "刷新中…"
                  : "刷新产物"
                : loading()
                  ? "刷新中…"
                  : props.mode === "usage"
                    ? "刷新用量"
                    : "刷新统计"}
            </button>
          </Show>
          <button class="icon-button" aria-label="关闭" onClick={props.onClose}>
            {closeIcon}
          </button>
        </header>

        <div class="model-modal__body info-modal__body">
          <Show when={props.mode === "status"}>
            <div class="info-section">
              <div class="info-kv info-kv--id">
                <span>会话</span>
                <code>{props.context.sessionID}</code>
                <button
                  type="button"
                  class="info-copy"
                  title="复制会话 ID"
                  aria-label="复制会话 ID"
                  onClick={() => {
                    void navigator.clipboard
                      .writeText(props.context.sessionID)
                      .then(() => props.onToast("已复制会话 ID"))
                      .catch(() => props.onToast("复制失败"))
                  }}
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <rect x="9" y="9" width="10" height="10" rx="2" />
                    <path d="M15 9V7a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2" />
                  </svg>
                </button>
              </div>
              <div class="info-kv"><span>标题</span><b>{props.context.title}</b></div>
              <div class="info-kv"><span>专家</span><b>{props.context.agent}</b></div>
              <div class="info-kv"><span>模型</span><b>{props.context.model}</b></div>
              <div class="info-kv">
                <span>状态</span>
                <b classList={{ "info-running": props.context.running }}>
                  {props.context.running ? "运行中" : "空闲"}
                  <Show when={props.context.running}>
                    <span class="info-elapsed"> · {props.context.elapsed}</span>
                  </Show>
                </b>
              </div>
              <Show when={hasSession()}>
                <div class="info-section">
                  <div class="info-section__head">
                    <span class="info-section__title">后台任务</span>
                    <span class="info-section__count">
                      {jobs().filter((job) => job.status === "running").length} 运行中 / {jobs().length}
                    </span>
                    <button
                      type="button"
                      class="info-copy"
                      title="刷新后台任务"
                      aria-label="刷新后台任务"
                      disabled={jobsLoading()}
                      onClick={() => void loadJobs()}
                    >
                      ⟳
                    </button>
                  </div>
                  <Show when={jobsLoading()}>
                    <div class="info-placeholder">正在读取后台任务…</div>
                  </Show>
                  <Show when={!jobsLoading() && jobs().length === 0}>
                    <div class="info-placeholder">当前会话没有后台任务</div>
                  </Show>
                  <Show when={!jobsLoading() && jobs().length > 0}>
                    <div class="info-jobs">
                      <For each={jobs()}>
                        {(job) => (
                          <div class="info-job" data-status={job.status}>
                            <span class="info-job__kind">{jobKindLabel(job.kind)}</span>
                            <div class="info-job__stack">
                              <span class="info-job__title" title={jobTitle(job)}>
                                {jobTitle(job)}
                              </span>
                              <span class="info-job__meta">
                                {jobStatusLabel(job.status)}
                                {jobProgressLabel(job) ? ` · ${jobProgressLabel(job)}` : ""}
                              </span>
                            </div>
                            <Show when={job.status === "running"}>
                              <button
                                type="button"
                                class="info-job__cancel"
                                disabled={jobBusy() !== null}
                                onClick={() => void cancelJob(job)}
                              >
                                {jobBusy() === job.id ? "取消中…" : "取消"}
                              </button>
                            </Show>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>
                </div>
              </Show>
            </div>
          </Show>

          <Show when={props.mode === "assets"}>
            <Show when={!hasSession()}>
              <div class="info-placeholder">请先打开一个会话</div>
            </Show>
            <Show when={hasSession()}>
              <div class="info-usage-head">
                <div class="info-tabs" role="tablist" aria-label="会话产物类型">
                  <For
                    each={[
                      { id: "all", label: "全部" },
                      { id: "image", label: "图片" },
                      { id: "video", label: "视频" },
                      { id: "audio", label: "音频" },
                      { id: "document", label: "文档" },
                    ] as const}
                  >
                    {(tab) => (
                      <button
                        type="button"
                        role="tab"
                        classList={{ "is-active": assetFilter() === tab.id }}
                        aria-selected={assetFilter() === tab.id}
                        onClick={() => switchAssetFilter(tab.id)}
                      >
                        {tab.label}
                        <Show when={tab.id !== "all" && assetCounts() !== null}>
                          <span class="info-tab-count">{assetCountFor(assetCounts(), tab.id)}</span>
                        </Show>
                      </button>
                    )}
                  </For>
                </div>
              </div>
              <Show when={assetsLoading()}>
                <div class="info-placeholder">正在读取会话产物…</div>
              </Show>
              <Show when={!assetsLoading() && assetsError().length > 0}>
                <div class="info-placeholder">{assetsError()}</div>
              </Show>
              <Show when={!assetsLoading() && assetsError().length === 0}>
                <Show
                  when={assets().length > 0}
                  fallback={
                    <div class="info-placeholder">
                      {assetFilter() === "all"
                        ? "当前会话还没有图片、视频、音频或文档产物"
                        : `当前会话没有${assetTypeLabel(assetFilter())}产物`}
                    </div>
                  }
                >
                  <div class="info-assets">
                    <For each={assets()}>
                      {(asset) => (
                        <div class="info-asset">
                          <span class="info-asset__type" data-type={asset.type}>
                            {assetTypeLabel(asset.type)}
                          </span>
                          <div class="info-asset__stack">
                            <span class="info-asset__name" title={asset.path ?? asset.name ?? asset.id}>
                              {assetDisplayName(asset)}
                            </span>
                            <span class="info-asset__meta" title={asset.path ?? asset.mime}>
                              {asset.mime}
                              {typeof asset.bytes === "number" && asset.bytes > 0
                                ? ` · ${formatBytes(asset.bytes)}`
                                : ""}
                              {asset.path ? ` · ${asset.path}` : ""}
                            </span>
                          </div>
                          <Show when={asset.path && props.onOpenFile}>
                            <button
                              type="button"
                              class="info-asset__open"
                              onClick={() => {
                                if (!asset.path) return
                                props.onClose()
                                props.onOpenFile?.(asset.path)
                              }}
                            >
                              打开
                            </button>
                          </Show>
                        </div>
                      )}
                    </For>
                  </div>
                </Show>
              </Show>
            </Show>
          </Show>

          <Show when={props.mode === "stats"}>
            <div class="info-stats">
              <Stat label="消息数" value={exact(props.context.messages)} />
              <Stat
                label="Tokens"
                value={compact(
                  (props.context.tokens?.input ?? 0) +
                    (props.context.tokens?.output ?? 0) +
                    (props.context.tokens?.reasoning ?? 0),
                )}
                hint={
                  props.context.tokens
                    ? `输入 ${compact(props.context.tokens.input)} · 输出 ${compact(props.context.tokens.output)} · 推理 ${compact(props.context.tokens.reasoning)}`
                    : undefined
                }
              />
              <Stat label="成本" value={money(props.context.cost ?? 0)} />
            </div>
          </Show>

          <Show when={props.mode === "usage"}>
            <div class="info-usage-head">
              <Show when={props.projectID}>
                <div class="info-tabs" role="tablist" aria-label="用量范围">
                  <button
                    role="tab"
                    classList={{ "is-active": scope() === "project" }}
                    aria-selected={scope() === "project"}
                    onClick={() => switchScope("project")}
                  >
                    当前项目
                  </button>
                  <button
                    role="tab"
                    classList={{ "is-active": scope() === "global" }}
                    aria-selected={scope() === "global"}
                    onClick={() => switchScope("global")}
                  >
                    全局
                  </button>
                </div>
              </Show>
              <Show when={scope() === "project" && scopeRoot()}>
                <span class="info-scope" title={scopeRoot()}>
                  {scopeRoot()}
                </span>
              </Show>
            </div>

            <Show when={loading() && sessions().length === 0 && stats() === null}>
              <div class="info-placeholder">正在读取本地用量…</div>
            </Show>

            <Show when={!loading() || sessions().length > 0 || stats() !== null}>
              <div class="info-hero">
                <div class="info-hero__head">
                  <span class="info-hero__label">Tokens</span>
                  <strong class="info-hero__value">{compact(overview().total)}</strong>
                </div>
                <div class="info-hero__bar" aria-hidden="true">
                  <i data-kind="input" style={{ width: `${share(overview().input, overview().total)}%` }} />
                  <i data-kind="output" style={{ width: `${share(overview().output, overview().total)}%` }} />
                  <i data-kind="reasoning" style={{ width: `${share(overview().reasoning, overview().total)}%` }} />
                </div>
                <div class="info-hero__legend">
                  <span><i data-kind="input" />输入 <b>{compact(overview().input)}</b></span>
                  <span><i data-kind="output" />输出 <b>{compact(overview().output)}</b></span>
                  <span><i data-kind="reasoning" />推理 <b>{compact(overview().reasoning)}</b></span>
                </div>
                <div class="info-hero__cache">
                  缓存读取 <b>{compact(overview().cacheRead)}</b>
                  <span>· 不计入总量</span>
                </div>
              </div>

              <div class="info-stats info-stats--compact">
                <Stat label="会话" value={exact(overview().sessions)} />
                <Stat label="子会话" value={exact(overview().subagents)} />
                <Show when={overview().steps !== undefined}>
                  <Stat label="步骤" value={exact(overview().steps ?? 0)} />
                  <Stat label="提问" value={exact(overview().prompts ?? 0)} />
                </Show>
                <Show when={overview().tools !== undefined}>
                  <Stat
                    label="工具调用"
                    value={exact(overview().tools?.calls ?? 0)}
                    hint={`成功 ${exact(overview().tools?.succeeded ?? 0)} · 失败 ${exact(overview().tools?.failed ?? 0)}`}
                  />
                </Show>
                <Stat label="成本" value={money(overview().cost)} />
                <Stat label="活跃天数" value={exact(overview().activeDays)} />
              </div>

              <div class="info-section">
                <div class="info-section__head">
                  <span class="info-section__title">按会话</span>
                  <span class="info-section__count">{exact(sessionRows().length)}</span>
                </div>
                <Show
                  when={sessionRows().length > 0}
                  fallback={<div class="info-placeholder">当前范围暂无会话用量</div>}
                >
                  <div class="info-sessions">
                    <For each={sessionRows()}>
                      {(session) => (
                        <div class="info-session">
                          <div class="info-session__stack">
                            <span class="info-session__title" title={session.title ?? "未命名会话"}>
                              {session.title || "未命名会话"}
                              <Show when={session.parentID !== undefined}>
                                <span class="info-session__tag">子</span>
                              </Show>
                            </span>
                            <span class="info-session__meta">
                              输入 {compact(session.tokens?.input ?? 0)} · 输出{" "}
                              {compact(session.tokens?.output ?? 0)} · 缓存{" "}
                              {compact(session.tokens?.cache?.read ?? 0)}
                              <Show when={(session.cost ?? 0) > 0}>
                                {" · "}{money(session.cost)}
                              </Show>
                            </span>
                          </div>
                          <div class="info-session__sum">
                            <strong>{compact(sessionTotal(session))}</strong>
                            <span>{sessionWhen(session.time.updated ?? session.time.created)}</span>
                          </div>
                        </div>
                      )}
                    </For>
                  </div>
                </Show>
              </div>

              <Show when={stats()}>
                {(data) => (
                  <>
                    <Show when={data().models.length > 0}>
                      <div class="info-section">
                        <div class="info-section__head">
                          <span class="info-section__title">按模型</span>
                        </div>
                        <For each={data().models.slice(0, 6)}>
                          {(item) => (
                            <div class="info-row">
                              <span class="info-row__name">{item.model.id}</span>
                              <span class="info-row__meta">{exact(item.steps)} 步 · {compact(item.tokens.input + item.tokens.output)} tokens</span>
                            </div>
                          )}
                        </For>
                      </div>
                    </Show>

                    <Show when={data().activity.length > 0}>
                      <div class="info-section">
                        <div class="info-section__head">
                          <span class="info-section__title">近期活跃</span>
                        </div>
                        <For each={[...data().activity].reverse().slice(0, 5)}>
                          {(day) => (
                            <div class="info-row">
                              <span class="info-row__name">{day.date}</span>
                              <span class="info-row__meta">{exact(day.steps)} 步</span>
                            </div>
                          )}
                        </For>
                      </div>
                    </Show>
                  </>
                )}
              </Show>
            </Show>
          </Show>
        </div>
      </section>
    </div>
  )
}
