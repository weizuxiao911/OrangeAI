import { For, Match, Show, Switch, createMemo, createSignal, onCleanup, onMount } from "solid-js"
import "./SettingsModal.css"
import { setThemeMode, themeModeSignal, type ThemeMode } from "../../services/theme"

interface SettingsModalProps {
  readonly onClose: () => void
  readonly onToast: (message: string) => void
  readonly initialTab?: "mcp" | "skills" | "agents" | "permissions" | "plugins" | "appearance"
}

const TABS = [
  { id: "mcp", label: "MCP" },
  { id: "skills", label: "技能" },
  { id: "agents", label: "专家" },
  { id: "permissions", label: "权限" },
  { id: "plugins", label: "插件" },
  { id: "appearance", label: "外观" },
] as const

type TabID = (typeof TABS)[number]["id"]

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null

const asString = (value: unknown): string | null =>
  typeof value === "string" && value.trim().length > 0 ? value : null

const asNumber = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null

const errorText = (error: unknown): string => {
  if (error instanceof TypeError) return "无法连接本地服务"
  if (error instanceof Error && error.message.trim().length > 0) return error.message
  if (typeof error === "string" && error.trim().length > 0) return error
  return "操作失败，请稍后重试"
}

const responseMessage = (body: unknown, response: Response): string => {
  const record = asRecord(body)
  const message = record ? asString(record.message) : null
  if (message !== null) return message
  return `${response.status} ${response.statusText}`.trim()
}

const request = async (path: string, init?: RequestInit): Promise<unknown> => {
  const response = await fetch(path, init)
  const text = await response.text()
  let body: unknown = null
  if (text.length > 0) {
    try {
      body = JSON.parse(text) as unknown
    } catch {
      body = text
    }
  }
  if (!response.ok) throw new Error(responseMessage(body, response))
  return body
}

const fetchList = async (path: string): Promise<readonly unknown[]> => {
  const payload = await request(path)
  const record = asRecord(payload)
  const data = record?.data
  if (!Array.isArray(data)) throw new Error("响应格式不正确，缺少 data 列表")
  return data
}

interface McpItem {
  readonly id: string
  readonly name: string
  readonly title: string | null
  readonly type: string | null
  readonly integration: string | null
  readonly kind: string
  readonly error: string | null
}

const mcpItem = (raw: unknown): McpItem | null => {
  const record = asRecord(raw)
  if (record === null) return null
  const name = asString(record.name)
  if (name === null) return null
  const status = asRecord(record.status)
  return {
    id: asString(record.id) ?? name,
    name,
    title: asString(record.title),
    type: asString(record.type),
    integration: asString(record.integrationID),
    kind: status !== null ? (asString(status.status) ?? "unknown") : "unknown",
    error: status !== null ? asString(status.error) : null,
  }
}

const MCP_STATUS: Record<string, { readonly label: string; readonly tone: string }> = {
  connected: { label: "已连接", tone: "ok" },
  pending: { label: "连接中", tone: "wait" },
  disabled: { label: "已停用", tone: "off" },
  failed: { label: "连接失败", tone: "bad" },
  needs_auth: { label: "需要授权", tone: "warn" },
}

const mcpStatus = (kind: string): { readonly label: string; readonly tone: string } =>
  MCP_STATUS[kind] ?? { label: kind === "unknown" ? "未知状态" : kind, tone: "off" }

interface SkillItem {
  readonly id: string
  readonly name: string
  readonly description: string | null
  readonly autoinvoke: boolean | null
}

const skillItem = (raw: unknown): SkillItem | null => {
  const record = asRecord(raw)
  if (record === null) return null
  const id = asString(record.id)
  const name = asString(record.name)
  if (id === null || name === null) return null
  return {
    id,
    name,
    description: asString(record.description),
    autoinvoke: typeof record.autoinvoke === "boolean" ? record.autoinvoke : null,
  }
}

const skillAutoLabel = (value: boolean | null): string => {
  if (value === null) return "未声明"
  return value ? "可自动调用" : "仅手动"
}

interface AgentItem {
  readonly id: string
  readonly name: string
  readonly description: string | null
  readonly mode: string
  readonly hidden: boolean
}

const agentItem = (raw: unknown): AgentItem | null => {
  const record = asRecord(raw)
  if (record === null) return null
  const id = asString(record.id)
  const name = asString(record.name)
  if (id === null || name === null) return null
  return {
    id,
    name,
    description: asString(record.description),
    mode: asString(record.mode) ?? "unknown",
    hidden: record.hidden === true,
  }
}

const agentModeLabel = (mode: string): string => {
  if (mode === "primary") return "主专家"
  if (mode === "subagent") return "子专家"
  if (mode === "all") return "全部"
  return mode === "unknown" ? "未声明" : mode
}

interface PermissionItem {
  readonly id: string
  readonly action: string
  readonly resource: string
  readonly projectID: string | null
  readonly created: number | null
}

const permissionItem = (raw: unknown): PermissionItem | null => {
  const record = asRecord(raw)
  if (record === null) return null
  const id = asString(record.id)
  const action = asString(record.action)
  const resource = asString(record.resource)
  if (id === null || action === null || resource === null) return null
  const time = asRecord(record.time)
  return {
    id,
    action,
    resource,
    projectID: asString(record.projectID),
    created: time !== null ? asNumber(time.created) : null,
  }
}

const formatTime = (value: number | null): string | null => {
  if (value === null || value <= 0) return null
  return new Date(value).toLocaleString("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

const PanelState = (props: {
  readonly kind: "loading" | "empty" | "error"
  readonly message: string
  readonly detail: string | null
  readonly onRetry: (() => void) | undefined
}) => (
  <div class="settings-state" classList={{ "is-error": props.kind === "error" }}>
    <Show when={props.kind === "loading"}>
      <span class="settings-spinner" aria-hidden="true" />
    </Show>
    <p class="settings-state__message">{props.message}</p>
    <Show when={props.detail !== null}>
      <p class="settings-state__detail">{props.detail}</p>
    </Show>
    <Show when={props.kind === "error" && props.onRetry !== undefined}>
      <button class="settings-retry" onClick={() => props.onRetry?.()}>
        重试
      </button>
    </Show>
  </div>
)

const RefreshButton = (props: { readonly loading: boolean; readonly onRefresh: () => void }) => (
  <button class="settings-refresh" disabled={props.loading} onClick={props.onRefresh}>
    {props.loading ? "加载中…" : "刷新"}
  </button>
)

export const McpPanel = (props: { readonly onToast: (message: string) => void }) => {
  const [items, setItems] = createSignal<readonly McpItem[]>([])
  const [loading, setLoading] = createSignal(true)
  const [error, setError] = createSignal<string | null>(null)
  const [busy, setBusy] = createSignal<string | null>(null)

  const load = async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      const rows = await fetchList("/api/mcp")
      setItems(rows.map(mcpItem).filter((item): item is McpItem => item !== null))
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setLoading(false)
    }
  }

  const toggle = async (item: McpItem): Promise<void> => {
    if (busy() !== null) return
    const connect = item.kind !== "connected"
    const action = connect ? "connect" : "disconnect"
    setBusy(item.name)
    try {
      await request(`/api/experimental/mcp/${encodeURIComponent(item.name)}/${action}`, {
        method: "POST",
      })
      props.onToast(
        connect ? `已连接 ${item.title ?? item.name}` : `已断开 ${item.title ?? item.name}`,
      )
      await load()
    } catch (cause) {
      props.onToast(errorText(cause))
    } finally {
      setBusy(null)
    }
  }

  onMount(() => {
    void load()
  })

  return (
    <section class="settings-pane" role="tabpanel" aria-label="MCP 服务器">
      <div class="settings-toolbar">
        <span class="settings-count">
          {loading() ? "正在加载" : error() !== null ? "加载失败" : `共 ${items().length} 个服务器`}
        </span>
        <RefreshButton loading={loading()} onRefresh={() => void load()} />
      </div>

      <Show when={loading()}>
        <PanelState
          kind="loading"
          message="正在加载 MCP 服务器…"
          detail={null}
          onRetry={undefined}
        />
      </Show>

      <Show when={!loading() && error() !== null}>
        <PanelState
          kind="error"
          message="MCP 列表加载失败"
          detail={error()}
          onRetry={() => void load()}
        />
      </Show>

      <Show when={!loading() && error() === null}>
        <Show when={items().length === 0}>
          <PanelState
            kind="empty"
            message="还没有 MCP 服务器"
            detail="配置 MCP 服务器后会显示在这里。"
            onRetry={undefined}
          />
        </Show>
        <For each={items()}>
          {(item) => {
            const status = mcpStatus(item.kind)
            const connected = item.kind === "connected"
            return (
              <article class="settings-card">
                <div class="settings-card__head">
                  <div class="settings-card__title">
                    <strong title={item.title ?? item.name}>{item.title ?? item.name}</strong>
                    <span class={`settings-pill is-${status.tone}`}>{status.label}</span>
                  </div>
                  <button
                    class="settings-action"
                    classList={{ "is-danger": connected }}
                    disabled={busy() !== null}
                    aria-label={`${connected ? "断开" : "连接"} ${item.title ?? item.name}`}
                    onClick={() => void toggle(item)}
                  >
                    {busy() === item.name ? "处理中…" : connected ? "断开" : "连接"}
                  </button>
                </div>
                <div class="settings-meta">
                  <span class="settings-mono">{item.id}</span>
                  <Show when={item.title !== null && item.name !== item.id}>
                    <span>名称 {item.name}</span>
                  </Show>
                  <Show when={item.type !== null}>
                    <span>类型 {item.type}</span>
                  </Show>
                  <Show when={item.integration !== null}>
                    <span>集成 {item.integration}</span>
                  </Show>
                </div>
                <Show when={item.error !== null}>
                  <p class="settings-error-text">{item.error}</p>
                </Show>
              </article>
            )
          }}
        </For>
      </Show>
    </section>
  )
}

export const SkillsPanel = () => {
  const [items, setItems] = createSignal<readonly SkillItem[]>([])
  const [loading, setLoading] = createSignal(true)
  const [error, setError] = createSignal<string | null>(null)

  const load = async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      const rows = await fetchList("/api/skill")
      setItems(rows.map(skillItem).filter((item): item is SkillItem => item !== null))
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setLoading(false)
    }
  }

  onMount(() => {
    void load()
  })

  return (
    <section class="settings-pane" role="tabpanel" aria-label="技能">
      <div class="settings-toolbar">
        <span class="settings-count">
          {loading() ? "正在加载" : error() !== null ? "加载失败" : `共 ${items().length} 个技能`}
        </span>
        <RefreshButton loading={loading()} onRefresh={() => void load()} />
      </div>

      <Show when={loading()}>
        <PanelState kind="loading" message="正在加载技能…" detail={null} onRetry={undefined} />
      </Show>

      <Show when={!loading() && error() !== null}>
        <PanelState
          kind="error"
          message="技能列表加载失败"
          detail={error()}
          onRetry={() => void load()}
        />
      </Show>

      <Show when={!loading() && error() === null}>
        <Show when={items().length === 0}>
          <PanelState
            kind="empty"
            message="还没有可用技能"
            detail="当前没有可用的技能。"
            onRetry={undefined}
          />
        </Show>
        <For each={items()}>
          {(item) => (
            <article class="settings-card">
              <div class="settings-card__head">
                <div class="settings-card__title">
                  <strong title={item.name}>{item.name}</strong>
                  <span class="settings-pill is-neutral">{skillAutoLabel(item.autoinvoke)}</span>
                </div>
              </div>
              <div class="settings-meta">
                <span class="settings-mono">{item.id}</span>
              </div>
              <p class="settings-desc">{item.description ?? "暂无描述"}</p>
            </article>
          )}
        </For>
      </Show>
    </section>
  )
}

const APPEARANCE_OPTIONS: readonly { id: ThemeMode; label: string; hint: string }[] = [
  { id: "system", label: "跟随系统", hint: "自动匹配系统的浅色 / 深色偏好" },
  { id: "light", label: "浅色", hint: "始终使用浅色主题" },
  { id: "dark", label: "深色", hint: "始终使用深色主题" },
]

const AppearancePanel = () => (
  <section class="settings-pane" role="tabpanel">
    <div class="settings-toolbar">
      <span class="settings-count">主题外观</span>
    </div>
    <p class="settings-desc" style={{ "margin-bottom": "12px" }}>
      选择工作台的配色主题；落地页的主题偏好与此同步。
    </p>
    <For each={APPEARANCE_OPTIONS}>
      {(option) => (
        <label class="appearance-option" classList={{ "is-active": themeModeSignal() === option.id }}>
          <input
            type="radio"
            name="theme-mode"
            value={option.id}
            checked={themeModeSignal() === option.id}
            onChange={() => setThemeMode(option.id)}
          />
          <span class="appearance-option__text">
            <strong>{option.label}</strong>
            <small>{option.hint}</small>
          </span>
        </label>
      )}
    </For>
  </section>
)

const AgentsPanel = () => {
  const [items, setItems] = createSignal<readonly AgentItem[]>([])
  const [showHidden, setShowHidden] = createSignal(false)
  const [loading, setLoading] = createSignal(true)
  const [error, setError] = createSignal<string | null>(null)

  const visible = createMemo(() =>
    showHidden() ? items() : items().filter((item) => !item.hidden),
  )

  const load = async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      const rows = await fetchList("/api/agent")
      setItems(rows.map(agentItem).filter((item): item is AgentItem => item !== null))
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setLoading(false)
    }
  }

  onMount(() => {
    void load()
  })

  return (
    <section class="settings-pane" role="tabpanel" aria-label="专家">
      <div class="settings-toolbar">
        <span class="settings-count">
          {loading()
            ? "正在加载"
            : error() !== null
              ? "加载失败"
              : `共 ${visible().length} / ${items().length} 个专家`}
        </span>
        <div class="settings-toolbar__right">
          <label class="settings-toggle">
            <input
              type="checkbox"
              checked={showHidden()}
              onChange={(event) => setShowHidden(event.currentTarget.checked)}
            />
            <span>显示隐藏项</span>
          </label>
          <RefreshButton loading={loading()} onRefresh={() => void load()} />
        </div>
      </div>

      <Show when={loading()}>
        <PanelState kind="loading" message="正在加载专家…" detail={null} onRetry={undefined} />
      </Show>

      <Show when={!loading() && error() !== null}>
        <PanelState
          kind="error"
          message="专家列表加载失败"
          detail={error()}
          onRetry={() => void load()}
        />
      </Show>

      <Show when={!loading() && error() === null}>
        <Show when={items().length === 0}>
          <PanelState
            kind="empty"
            message="还没有可用专家"
            detail="当前没有可用的专家。"
            onRetry={undefined}
          />
        </Show>
        <Show when={items().length > 0 && visible().length === 0}>
          <PanelState
            kind="empty"
            message="没有可见专家"
            detail="专家都被标记为隐藏，打开「显示隐藏项」查看。"
            onRetry={undefined}
          />
        </Show>
        <For each={visible()}>
          {(item) => (
            <article class="settings-card">
              <div class="settings-card__head">
                <div class="settings-card__title">
                  <strong title={item.name}>{item.name}</strong>
                  <span class="settings-pill is-neutral">{agentModeLabel(item.mode)}</span>
                  <Show when={item.hidden}>
                    <span class="settings-pill is-off">隐藏</span>
                  </Show>
                </div>
              </div>
              <div class="settings-meta">
                <span class="settings-mono">{item.id}</span>
              </div>
              <p class="settings-desc">{item.description ?? "暂无描述"}</p>
            </article>
          )}
        </For>
      </Show>
    </section>
  )
}

const PermissionsPanel = (props: { readonly onToast: (message: string) => void }) => {
  const [items, setItems] = createSignal<readonly PermissionItem[]>([])
  const [loading, setLoading] = createSignal(true)
  const [error, setError] = createSignal<string | null>(null)
  const [confirming, setConfirming] = createSignal<string | null>(null)
  const [deleting, setDeleting] = createSignal<string | null>(null)
  let confirmTimer: number | undefined

  const clearConfirm = () => {
    if (confirmTimer !== undefined) {
      window.clearTimeout(confirmTimer)
      confirmTimer = undefined
    }
    setConfirming(null)
  }

  onCleanup(() => {
    if (confirmTimer !== undefined) window.clearTimeout(confirmTimer)
  })

  const load = async (): Promise<void> => {
    clearConfirm()
    setLoading(true)
    setError(null)
    try {
      const rows = await fetchList("/api/permission/saved")
      setItems(rows.map(permissionItem).filter((item): item is PermissionItem => item !== null))
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setLoading(false)
    }
  }

  const remove = async (item: PermissionItem): Promise<void> => {
    if (deleting() !== null) return
    if (confirming() !== item.id) {
      if (confirmTimer !== undefined) window.clearTimeout(confirmTimer)
      setConfirming(item.id)
      confirmTimer = window.setTimeout(() => {
        setConfirming(null)
        confirmTimer = undefined
      }, 4000)
      return
    }
    clearConfirm()
    setDeleting(item.id)
    try {
      await request(`/api/permission/saved/${encodeURIComponent(item.id)}`, { method: "DELETE" })
      setItems((current) => current.filter((entry) => entry.id !== item.id))
      props.onToast("已删除权限规则")
    } catch (cause) {
      props.onToast(errorText(cause))
    } finally {
      setDeleting(null)
    }
  }

  onMount(() => {
    void load()
  })

  return (
    <section class="settings-pane" role="tabpanel" aria-label="权限">
      <div class="settings-toolbar">
        <span class="settings-count">
          {loading() ? "正在加载" : error() !== null ? "加载失败" : `共 ${items().length} 条规则`}
        </span>
        <RefreshButton loading={loading()} onRefresh={() => void load()} />
      </div>

      <Show when={loading()}>
        <PanelState kind="loading" message="正在加载权限规则…" detail={null} onRetry={undefined} />
      </Show>

      <Show when={!loading() && error() !== null}>
        <PanelState
          kind="error"
          message="权限列表加载失败"
          detail={error()}
          onRetry={() => void load()}
        />
      </Show>

      <Show when={!loading() && error() === null}>
        <Show when={items().length === 0}>
          <PanelState
            kind="empty"
            message="还没有保存的权限规则"
            detail="在对话中允许并记住的权限会显示在这里。"
            onRetry={undefined}
          />
        </Show>
        <For each={items()}>
          {(item) => {
            const created = formatTime(item.created)
            const pending = () => confirming() === item.id
            return (
              <article class="settings-card">
                <div class="settings-card__head">
                  <div class="settings-card__title">
                    <span class="settings-mono settings-mono--action">{item.action}</span>
                    <span class="settings-pill is-neutral">已保存</span>
                  </div>
                  <button
                    class="settings-action is-danger"
                    classList={{ "is-confirming": pending() }}
                    disabled={deleting() !== null}
                    aria-label={
                      pending()
                        ? `确认删除权限 ${item.action}`
                        : `删除权限 ${item.action}，再次点击确认`
                    }
                    title={pending() ? "再次点击确认删除" : "点击后需再次确认"}
                    onClick={() => void remove(item)}
                  >
                    {deleting() === item.id ? "删除中…" : pending() ? "确认删除" : "删除"}
                  </button>
                </div>
                <p class="settings-desc">{item.resource}</p>
                <div class="settings-meta">
                  <span class="settings-mono">{item.id}</span>
                  <Show when={created !== null}>
                    <span>{created}</span>
                  </Show>
                </div>
              </article>
            )
          }}
        </For>
      </Show>
    </section>
  )
}

interface PluginItem {
  readonly id: string
  readonly source: string
  readonly status: string
  readonly features: readonly string[]
}

const pluginItem = (raw: unknown): PluginItem | null => {
  const record = asRecord(raw)
  if (record === null) return null
  const id = asString(record.id)
  if (id === null) return null
  const source = asRecord(record.source)
  const state = asRecord(record.state)
  const features = asRecord(record.features)
  return {
    id,
    source: asString(source?.type) ?? "unknown",
    status: asString(state?.status) ?? "unknown",
    features: features
      ? Object.entries(features)
          .filter(([, value]) => value === true)
          .map(([key]) => key)
      : [],
  }
}

export const PluginsPanel = () => {
  const [items, setItems] = createSignal<readonly PluginItem[]>([])
  const [loading, setLoading] = createSignal(true)
  const [error, setError] = createSignal<string | null>(null)

  const load = async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      const rows = await fetchList("/api/plugin")
      setItems(rows.map(pluginItem).filter((item): item is PluginItem => item !== null))
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setLoading(false)
    }
  }

  onMount(() => {
    void load()
  })

  return (
    <section class="settings-pane" role="tabpanel" aria-label="插件">
      <div class="settings-toolbar">
        <span class="settings-count">
          {loading() ? "正在加载" : error() !== null ? "加载失败" : `共 ${items().length} 个插件`}
        </span>
        <RefreshButton loading={loading()} onRefresh={() => void load()} />
      </div>

      <Show when={loading()}>
        <PanelState kind="loading" message="正在加载插件…" detail={null} onRetry={undefined} />
      </Show>

      <Show when={!loading() && error() !== null}>
        <PanelState
          kind="error"
          message="插件列表加载失败"
          detail={error()}
          onRetry={() => void load()}
        />
      </Show>

      <Show when={!loading() && error() === null}>
        <Show when={items().length === 0}>
          <PanelState
            kind="empty"
            message="还没有插件"
            detail="插件通过配置加载。"
            onRetry={undefined}
          />
        </Show>
        <For each={items()}>
          {(item) => (
            <article class="settings-card">
              <div class="settings-card__head">
                <div class="settings-card__title">
                  <strong title={item.id}>{item.id}</strong>
                  <span class="settings-pill is-neutral">{item.source}</span>
                  <span class="settings-pill is-neutral">{item.status}</span>
                </div>
              </div>
              <div class="settings-meta">
                <span class="settings-mono">
                  {item.features.length > 0 ? item.features.join(" · ") : "无额外能力"}
                </span>
              </div>
            </article>
          )}
        </For>
      </Show>
    </section>
  )
}

export const SettingsModal = (props: SettingsModalProps) => {
  const [tab, setTab] = createSignal<TabID>(props.initialTab ?? "mcp")
  let panelRef: HTMLElement | undefined

  onMount(() => {
    panelRef?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault()
        props.onClose()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  })

  return (
    <div
      class="modal-layer"
      role="presentation"
      onPointerDown={props.onClose}
    >
      <section
        ref={panelRef}
        class="model-modal settings-panel"
        role="dialog"
        aria-modal="true"
        aria-label="设置"
        tabIndex={-1}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <header class="settings-head">
          <div class="settings-head__text">
            <strong>设置</strong>
            <span>连接、技能、专家、权限与外观</span>
          </div>
          <button
            class="settings-close"
            aria-label="关闭设置"
            onClick={props.onClose}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="m6.5 6.5 11 11m0-11-11 11" />
            </svg>
          </button>
        </header>

        <div class="settings-tabs" role="tablist" aria-label="设置分类">
          <For each={TABS}>
            {(item) => (
              <button
                class="settings-tab"
                classList={{ "is-active": tab() === item.id }}
                role="tab"
                aria-selected={tab() === item.id}
                onClick={() => setTab(item.id)}
              >
                {item.label}
              </button>
            )}
          </For>
        </div>

        <div class="settings-body">
          <Switch>
            <Match when={tab() === "mcp"}>
              <McpPanel onToast={props.onToast} />
            </Match>
            <Match when={tab() === "skills"}>
              <SkillsPanel />
            </Match>
            <Match when={tab() === "agents"}>
              <AgentsPanel />
            </Match>
            <Match when={tab() === "permissions"}>
              <PermissionsPanel onToast={props.onToast} />
            </Match>
            <Match when={tab() === "plugins"}>
              <PluginsPanel />
            </Match>
            <Match when={tab() === "appearance"}>
              <AppearancePanel />
            </Match>
          </Switch>
        </div>
      </section>
    </div>
  )
}
