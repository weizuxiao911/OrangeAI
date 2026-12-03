import { For, Show, createEffect, createSignal } from "solid-js"
import { listConfigEntries, readConfigFile, writeConfigFile } from "../../services/configFs"
import type { ConfigSection } from "../../services/route"
import "./ConfigPanel.css"

export interface ConfigPanelAgent {
  readonly id: string
  readonly name: string
  readonly description?: string | undefined
  readonly mode?: "subagent" | "primary" | "all" | undefined
}

export interface ConfigPanelSkill {
  readonly id: string
  readonly name: string
  readonly description?: string | undefined
  readonly path?: string | undefined
}

export interface ConfigPanelProps {
  readonly section: ConfigSection
  readonly agents: readonly ConfigPanelAgent[]
  readonly skills: readonly ConfigPanelSkill[]
  readonly onClose: () => void
  readonly onToast: (message: string) => void
  readonly onOpenFile: (path: string) => void
  readonly onOpenPlugin: (pluginID: string) => void
}

interface Row {
  readonly id: string
  readonly name: string
  readonly detail: string
  readonly enabled?: boolean
  readonly tag?: string | undefined
  readonly tone?: string | undefined
}

interface PluginRow {
  readonly id: string
  readonly enabled: boolean
}

const LABEL: Record<ConfigSection, string> = {
  experts: "专家",
  skills: "技能",
  plugins: "插件",
  connectors: "连接器",
}

const normalizePlugin = (value: string): string => value.replace(/^\.\//, "")

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null

const errorText = (cause: unknown): string =>
  cause instanceof Error ? cause.message : "操作失败"

export const ConfigPanel = (props: ConfigPanelProps) => {
  const [query, setQuery] = createSignal("")
  const [plugins, setPlugins] = createSignal<readonly PluginRow[]>([])
  const [connectors, setConnectors] = createSignal<readonly Row[]>([])
  const [loading, setLoading] = createSignal(false)
  const [busy, setBusy] = createSignal<string | null>(null)

  const loadPlugins = async (): Promise<void> => {
    const entries = await listConfigEntries("plugins")
    const text = await readConfigFile("opencode.json")
    let configured: string[] = []
    if (text) {
      try {
        const parsed = asRecord(JSON.parse(text) as unknown)
        const list = parsed?.plugins
        if (Array.isArray(list)) {
          configured = list.filter((item): item is string => typeof item === "string")
        }
      } catch {
        // Invalid JSON: list plugins as disabled rather than failing the panel.
      }
    }
    setPlugins(
      entries
        .filter((entry) => entry.type === "directory")
        .map((entry) => ({
          id: entry.path,
          enabled: configured.some(
            (value) => normalizePlugin(value) === `plugins/${entry.path}`,
          ),
        })),
    )
  }

  const loadConnectors = async (): Promise<void> => {
    const response = await fetch("/api/mcp", { cache: "no-store" })
    if (!response.ok) throw new Error(`连接器加载失败：${response.status}`)
    const payload = (await response.json()) as unknown
    const data = asRecord(payload)?.data
    const list = Array.isArray(data) ? data : []
    setConnectors(
      list.flatMap((item): Row[] => {
        const record = asRecord(item)
        const name = record && typeof record.name === "string" ? record.name : null
        if (!name) return []
        const status = asRecord(record?.status)
        const kind = status && typeof status.status === "string" ? status.status : "unknown"
        return [{
          id: name,
          name,
          detail: "",
          enabled: kind !== "disabled" && kind !== "failed",
        }]
      }),
    )
  }

  createEffect(() => {
    const section = props.section
    setQuery("")
    setLoading(true)
    const run = async (): Promise<void> => {
      try {
        if (section === "plugins") await loadPlugins()
        else if (section === "connectors") await loadConnectors()
      } catch (cause) {
        props.onToast(errorText(cause))
      } finally {
        setLoading(false)
      }
    }
    void run()
  })

  const rows = (): readonly Row[] => {
    if (props.section === "experts") {
      return props.agents.map((agent) => ({
        id: agent.id,
        name: agent.name,
        detail: agent.description ?? "",
        tag:
          agent.mode === "primary" ? "主专家"
            : agent.mode === "subagent" ? "子专家"
            : agent.mode === "all" ? "全站" : undefined,
        tone: agent.mode === "primary" ? "primary"
          : agent.mode === "subagent" ? "subagent" : "all",
      }))
    }
    if (props.section === "skills") {
      return props.skills.map((skill) => {
        const builtin = (skill.path ?? "").startsWith("skill://")
        return {
          id: skill.id,
          name: skill.name,
          detail: skill.description ?? "",
          tag: builtin ? "内置" : "集成",
          tone: builtin ? "builtin" : "integrated",
        }
      })
    }
    if (props.section === "plugins") {
      return plugins().map((plugin) => ({
        id: plugin.id,
        name: plugin.id,
        detail: "",
        enabled: plugin.enabled,
      }))
    }
    return connectors()
  }

  const filtered = (): readonly Row[] => {
    const needle = query().trim().toLowerCase()
    if (needle.length === 0) return rows()
    return rows().filter((row) =>
      `${row.name} ${row.detail}`.toLowerCase().includes(needle),
    )
  }

  const openRow = (row: Row): void => {
    if (props.section === "experts") {
      props.onOpenFile(`agents/${row.id}.md`)
      return
    }
    if (props.section === "skills") {
      props.onOpenFile(`skills/${row.id}/SKILL.md`)
      return
    }
    if (props.section === "plugins") {
      props.onOpenPlugin(row.id)
      return
    }
    props.onOpenFile("opencode.json")
  }

  const sourceOf = (row: Row): string => {
    if (props.section === "experts") return `agents/${row.id}.md`
    if (props.section === "skills") return `skills/${row.id}/SKILL.md`
    if (props.section === "plugins") return `plugins/${row.id}`
    return "opencode.json"
  }

  const togglePlugin = async (row: Row): Promise<void> => {
    if (busy()) return
    setBusy(row.id)
    try {
      const text = await readConfigFile("opencode.json")
      if (!text) throw new Error("找不到 opencode.json")
      const data = asRecord(JSON.parse(text) as unknown)
      if (!data) throw new Error("opencode.json 格式不正确")
      const current = Array.isArray(data.plugins)
        ? data.plugins.filter((item): item is string => typeof item === "string")
        : []
      const target = `./plugins/${row.id}`
      const next = row.enabled
        ? current.filter((value) => normalizePlugin(value) !== normalizePlugin(target))
        : [...current.filter((value) => normalizePlugin(value) !== normalizePlugin(target)), target]
      data.plugins = next
      await writeConfigFile("opencode.json", `${JSON.stringify(data, null, 2)}\n`)
      props.onToast(row.enabled ? `已停用插件 ${row.id}` : `已启用插件 ${row.id}，新对话生效`)
      await loadPlugins()
    } catch (cause) {
      props.onToast(errorText(cause))
    } finally {
      setBusy(null)
    }
  }

  const toggleConnector = async (row: Row): Promise<void> => {
    if (busy()) return
    setBusy(row.id)
    try {
      const text = await readConfigFile("opencode.json")
      if (!text) throw new Error("找不到 opencode.json")
      const data = asRecord(JSON.parse(text) as unknown)
      if (!data) throw new Error("opencode.json 格式不正确")
      const mcp = asRecord(data.mcp) ?? {}
      const target = asRecord(mcp[row.id]) ?? {}
      target.enabled = !row.enabled
      mcp[row.id] = target
      data.mcp = mcp
      await writeConfigFile("opencode.json", `${JSON.stringify(data, null, 2)}\n`)
      props.onToast(row.enabled ? `已停用连接器 ${row.id}` : `已启用连接器 ${row.id}`)
      await loadConnectors()
    } catch (cause) {
      props.onToast(errorText(cause))
    } finally {
      setBusy(null)
    }
  }

  return (
    <aside class="config-panel" aria-label={`${LABEL[props.section]}管理`}>
      <header class="config-panel__head">
        <div class="config-panel__title">
          <strong>{LABEL[props.section]}</strong>
          <span>{rows().length}</span>
        </div>
        <button
          type="button"
          class="config-panel__close"
          aria-label="收起管理面板"
          title="收起管理面板"
          onClick={props.onClose}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="m6 6 12 12M18 6 6 18" />
          </svg>
        </button>
      </header>

      <div class="config-panel__search">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="11" cy="11" r="6.4" />
          <path d="m16 16 4.2 4.2" />
        </svg>
        <input
          value={query()}
          placeholder={`搜索${LABEL[props.section]}`}
          aria-label={`搜索${LABEL[props.section]}`}
          onInput={(event) => setQuery(event.currentTarget.value)}
        />
      </div>

      <div class="config-panel__body">
        <Show
          when={!loading()}
          fallback={<div class="config-panel__state">正在加载…</div>}
        >
          <Show
            when={filtered().length > 0}
            fallback={
              <div class="config-panel__state">
                {query().trim().length > 0 ? "没有匹配项" : "还没有内容"}
              </div>
            }
          >
            <div class="config-panel__grid">
            <For each={filtered()}>
              {(row) => (
                <article class="config-panel__row">
                  <div class="config-panel__meta">
                    <div class="config-panel__title-line">
                      <strong title={row.name}>{row.name}</strong>
                      <Show when={row.tag}>
                        <span class="config-panel__tag" data-tone={row.tone} title={row.tag}>
                          {row.tag}
                        </span>
                      </Show>
                    </div>
                    <Show when={row.detail.length > 0}>
                      <span title={row.detail}>{row.detail}</span>
                    </Show>
                    <span class="config-panel__source" title={sourceOf(row)}>{sourceOf(row)}</span>
                  </div>
                  <div class="config-panel__actions">
                    <Show when={props.section === "plugins" || props.section === "connectors"}>
                      <button
                        type="button"
                        class="config-panel__switch"
                        classList={{ "is-on": row.enabled === true }}
                        role="switch"
                        aria-checked={row.enabled === true}
                        aria-label={row.enabled ? `停用${LABEL[props.section]} ${row.name}` : `启用${LABEL[props.section]} ${row.name}`}
                        disabled={busy() === row.id}
                        onClick={() => void (props.section === "plugins" ? togglePlugin(row) : toggleConnector(row))}
                      >
                        <span class="config-panel__switch-knob" />
                      </button>
                    </Show>
                    <Show when={props.section === "experts" || props.section === "skills"}>
                      <button
                        type="button"
                        class="config-panel__open"
                        title="在 opencode 对应文件中查看"
                        aria-label="查看对应文件"
                        onClick={() => openRow(row)}
                      >
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                          <path d="M14 4h5v5" />
                          <path d="M19 4 10 13" />
                          <path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4" />
                        </svg>
                        打开
                      </button>
                    </Show>
                  </div>
                </article>
              )}
            </For>
            </div>
          </Show>
        </Show>
      </div>
    </aside>
  )
}
