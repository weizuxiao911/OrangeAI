import { For, Show, createEffect, createMemo, createSignal } from "solid-js"
import { Portal } from "solid-js/web"
import { Mdx } from "../Chatbot/Mdx"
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
  readonly onSection: (section: ConfigSection) => void
  readonly agents: readonly ConfigPanelAgent[]
  readonly skills: readonly ConfigPanelSkill[]
  readonly onToast: (message: string) => void
  readonly onOpenFile: (path: string) => void
  readonly onOpenPlugin: (pluginID: string) => void
  readonly searchQuery?: string | undefined
  readonly refreshNonce?: number | undefined
}

interface Row {
  readonly id: string
  readonly category: ConfigSection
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

type Selected = ConfigSection

const LABEL: Record<ConfigSection, string> = {
  agents: "专家",
  skills: "技能",
  plugins: "插件",
  mcps: "连接器",
}

const CATEGORIES: readonly { readonly section: ConfigSection; readonly label: string }[] = [
  { section: "agents", label: "专家" },
  { section: "skills", label: "技能" },
  { section: "plugins", label: "插件" },
  { section: "mcps", label: "连接器" },
]

const LIST_WIDTH_KEY = "OrangeAI.app-center.list-width"
const LIST_WIDTH_DEFAULT = 278
const LIST_WIDTH_MIN = 160

const readListWidth = (): number | null => {
  try {
    const value = Number(localStorage.getItem(LIST_WIDTH_KEY))
    return Number.isFinite(value) && value >= LIST_WIDTH_MIN && value <= 720 ? value : null
  } catch {
    return null
  }
}
const saveListWidth = (value: number | null): void => {
  try {
    if (value === null) localStorage.removeItem(LIST_WIDTH_KEY)
    else localStorage.setItem(LIST_WIDTH_KEY, String(value))
  } catch {
    // best-effort
  }
}

const normalizePlugin = (value: string): string => value.replace(/^\.\//, "")

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null

const errorText = (cause: unknown): string =>
  cause instanceof Error ? cause.message : "操作失败"

export const ConfigPanel = (props: ConfigPanelProps) => {
  const [selected, setSelected] = createSignal<Selected>(props.section)
  const [viewing, setViewing] = createSignal<{ name: string; source: string } | null>(null)
  const [viewContent, setViewContent] = createSignal("")
  const [viewLoading, setViewLoading] = createSignal(false)
  const [viewRaw, setViewRaw] = createSignal(false)
  // 去掉 agents/skills md 顶部的 YAML frontmatter，正文交给 MDX 渲染。
  const viewBody = (): string => {
    const text = viewContent()
    const match = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/.exec(text)
    return match ? text.slice(match[0].length) : text
  }
  const [plugins, setPlugins] = createSignal<readonly PluginRow[]>([])
  const [connectors, setConnectors] = createSignal<readonly Row[]>([])
  const [loading, setLoading] = createSignal(true)
  const [error, setError] = createSignal("")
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
          category: "mcps",
          name,
          detail: "",
          enabled: kind !== "disabled" && kind !== "failed",
        }]
      }),
    )
  }

  createEffect(() => {
    props.section
    props.refreshNonce
    setLoading(true)
    const run = async (): Promise<void> => {
      try {
        await Promise.all([loadPlugins(), loadConnectors()])
        setError("")
      } catch (cause) {
        const message = errorText(cause)
        setError(message)
        props.onToast(message)
      } finally {
        setLoading(false)
      }
    }
    void run()
  })

  // 外部切换分类时同步本地选中态；点击「全部」只改本地态，不改 URL。
  createEffect(() => {
    setSelected(props.section)
  })

  const sourceOf = (row: Row): string => {
    if (row.category === "agents") return `agents/${row.id}.md`
    if (row.category === "skills") return `skills/${row.id}/SKILL.md`
    if (row.category === "plugins") return `plugins/${row.id}`
    return "opencode.json"
  }

  const viewRow = async (row: Row): Promise<void> => {
    const source = sourceOf(row)
    if (row.category === "plugins") {
      props.onOpenPlugin(row.id)
      return
    }
    setViewing({ name: row.name, source })
    setViewContent("")
    setViewRaw(false)
    setViewLoading(true)
    try {
      setViewContent((await readConfigFile(source)) ?? "（文件为空或不存在）")
    } catch (cause) {
      setViewContent(cause instanceof Error ? cause.message : "读取失败")
    } finally {
      setViewLoading(false)
    }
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

  const allRows = (): readonly Row[] => {
    const agentRows = props.agents.map((agent): Row => ({
      id: agent.id,
      category: "agents",
      name: agent.name,
      detail: agent.description ?? "",
      tag:
        agent.mode === "primary" ? "主专家"
          : agent.mode === "subagent" ? "子专家"
          : agent.mode === "all" ? "全站" : undefined,
      tone: agent.mode === "primary" ? "primary"
        : agent.mode === "subagent" ? "subagent" : "all",
    }))
    // 内置技能（skill://）不可编辑、无对应 md 文件，不展示给用户管理。
    const skillRows = props.skills
      .filter((skill) => !(skill.path ?? "").startsWith("skill://"))
      .map((skill): Row => ({
        id: skill.id,
        category: "skills",
        name: skill.name,
        detail: skill.description ?? "",
        tag: "集成",
        tone: "integrated",
      }))
    const pluginRows = plugins().map((plugin): Row => ({
      id: plugin.id,
      category: "plugins",
      name: plugin.id,
      detail: "",
      enabled: plugin.enabled,
    }))
    return [...agentRows, ...skillRows, ...pluginRows, ...connectors()]
  }

  const counts = createMemo<Record<ConfigSection, number>>(() => ({
    agents: props.agents.length,
    skills: props.skills.filter((skill) => !(skill.path ?? "").startsWith("skill://")).length,
    plugins: plugins().length,
    mcps: connectors().length,
  }))

  const visibleRows = createMemo<readonly Row[]>(() => {
    const current = selected()
    const needle = (props.searchQuery ?? "").trim().toLowerCase()
    return allRows().filter((row) => {
      if (row.category !== current) return false
      if (needle.length === 0) return true
      return `${row.name} ${row.detail} ${sourceOf(row)}`.toLowerCase().includes(needle)
    })
  })

  const chooseCategory = (section: ConfigSection): void => {
    setSelected(section)
    props.onSection(section)
  }

  // 左侧分类列宽，支持拖拽与持久化（与工作区一致的交互）。
  const [listWidth, setListWidth] = createSignal<number | null>(readListWidth())
  const [listResizing, setListResizing] = createSignal(false)
  let listBodyWidth = 800
  let listStartX = 0
  let listStartWidth = LIST_WIDTH_DEFAULT
  let listMoved = false
  const clampListWidth = (value: number, totalWidth: number): number => {
    const max = Math.max(LIST_WIDTH_MIN, Math.min(totalWidth * 0.7, totalWidth - 320))
    return Math.round(Math.min(max, Math.max(LIST_WIDTH_MIN, value)))
  }
  const startListResize = (event: PointerEvent): void => {
    if (window.matchMedia("(max-width: 900px)").matches) return
    const body = (event.currentTarget as HTMLElement).parentElement
    if (!body) return
    listBodyWidth = body.getBoundingClientRect().width
    listStartX = event.clientX
    listStartWidth = listWidth() ?? LIST_WIDTH_DEFAULT
    listMoved = false
    setListResizing(true)
    ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
    event.preventDefault()
  }
  const moveListResize = (event: PointerEvent): void => {
    if (!listResizing()) return
    if (Math.abs(event.clientX - listStartX) > 2) listMoved = true
    setListWidth(clampListWidth(listStartWidth + event.clientX - listStartX, listBodyWidth))
  }
  const endListResize = (event: PointerEvent): void => {
    if (!listResizing()) return
    setListResizing(false)
    if (listMoved) saveListWidth(listWidth())
    try {
      ;(event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId)
    } catch {
      // best-effort
    }
  }
  const nudgeListWidth = (event: KeyboardEvent): void => {
    const step = event.shiftKey ? 60 : 20
    if (event.key === "Home") {
      event.preventDefault()
      setListWidth(null)
      saveListWidth(null)
      return
    }
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
    event.preventDefault()
    const next = (listWidth() ?? LIST_WIDTH_DEFAULT) + (event.key === "ArrowLeft" ? -step : step)
    setListWidth(clampListWidth(next, listBodyWidth))
  }
  const listStyle = (): string | undefined => {
    const width = listWidth()
    return width === null ? undefined : `--list-width:${width}px`
  }

  const renderCard = (row: Row) => (
    <article class="config-card">
      <header class="config-card__head">
        <span class="config-card__dot" data-category={row.category} aria-hidden="true" />
        <strong class="config-card__name" title={row.name}>{row.name}</strong>
        <span class="config-card__category" data-category={row.category}>{LABEL[row.category]}</span>
      </header>
      <Show when={row.tag}>
        <div class="config-card__tag-row">
          <span class="config-card__tag" data-tone={row.tone} title={row.tag}>{row.tag}</span>
        </div>
      </Show>
      <div class="config-card__detail">{row.detail || "—"}</div>
      <div class="config-card__source" title={sourceOf(row)}>{sourceOf(row)}</div>
      <footer class="config-card__actions">
        <Show when={row.category === "agents" || row.category === "skills"}>
          <button
            type="button"
            class="config-card__open"
            title={`查看 ${sourceOf(row)} 完整内容`}
            onClick={() => void viewRow(row)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
              <circle cx="12" cy="12" r="3" />
            </svg>
            查看
          </button>
        </Show>
        <Show when={row.category === "plugins" || row.category === "mcps"}>
          <span class="config-card__state-label">{row.enabled ? "已启用" : "已停用"}</span>
          <button
            type="button"
            class="config-card__switch"
            classList={{ "is-on": row.enabled === true }}
            role="switch"
            aria-checked={row.enabled === true}
            aria-label={row.enabled ? `停用${LABEL[row.category]} ${row.name}` : `启用${LABEL[row.category]} ${row.name}`}
            disabled={busy() === row.id}
            onClick={() => void (row.category === "plugins" ? togglePlugin(row) : toggleConnector(row))}
          >
            <span class="config-card__switch-knob" />
          </button>
        </Show>
      </footer>
    </article>
  )

  return (
    <div class="config-center" aria-label="应用中心">
      <Show when={!loading()} fallback={<div class="config-center__state">正在加载…</div>}>
        <Show when={!error()} fallback={<div class="config-center__state config-center__state--error">{error()}</div>}>
          <div class="file-workbench__body" style={listStyle()}>
            <aside class="file-workbench__list">
              <div class="file-workbench__new-bar">
                <span class="file-workbench__new-root">工作目录</span>
              </div>
              <nav class="config-center__categories" aria-label="应用分类">
                <For each={CATEGORIES}>
                  {(item) => (
                    <button
                      type="button"
                      class="config-center__category"
                      classList={{ "is-active": selected() === item.section }}
                      onClick={() => chooseCategory(item.section)}
                    >
                      <span class="config-center__category-name">{item.label}</span>
                      <span class="config-center__category-count">{counts()[item.section]}</span>
                    </button>
                  )}
                </For>
              </nav>
            </aside>
            <div
              class="file-workbench__resizer"
              classList={{ "is-resizing": listResizing() }}
              role="separator"
              aria-orientation="vertical"
              aria-label="调整分类列表与卡片区宽度"
              title="拖动调整宽度，双击复原"
              tabindex="0"
              onPointerDown={startListResize}
              onPointerMove={moveListResize}
              onPointerUp={endListResize}
              onPointerCancel={endListResize}
              onDblClick={() => { setListWidth(null); saveListWidth(null) }}
              onKeyDown={nudgeListWidth}
            />
            <div class="file-workbench__preview">
              <Show
                when={visibleRows().length > 0}
                fallback={
                  <div class="config-center__state">
                    {(props.searchQuery ?? "").trim().length > 0 ? "没有匹配项" : "还没有内容"}
                  </div>
                }
              >
                <div class="config-center__grid">
                  <For each={visibleRows()}>{(row) => renderCard(row)}</For>
                </div>
              </Show>
            </div>
          </div>
        </Show>
      </Show>

      <Show when={viewing()}>
        {(view) => (
          <Portal>
          <div class="modal-layer" role="presentation" onPointerDown={() => setViewing(null)}>
            <section
              class="model-modal config-view"
              role="dialog"
              aria-modal="true"
              aria-label={`查看 ${view().name}`}
              onPointerDown={(event) => event.stopPropagation()}
            >
              <header class="config-view__head">
                <div class="config-view__title">
                  <strong>{view().name}</strong>
                  <span>{view().source}</span>
                </div>
                <button
                  type="button"
                  class="config-view__close"
                  aria-label="关闭"
                  title="关闭"
                  onClick={() => setViewing(null)}
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
                </button>
              </header>
              <div class="config-view__body">
                <Show when={!viewLoading()} fallback={<div class="config-view__state">正在读取文件…</div>}>
                  <Show
                    when={!viewRaw()}
                    fallback={<pre class="config-view__content">{viewBody()}</pre>}
                  >
                    <div class="config-view__md message__text">
                      <Mdx
                        source={viewBody()}
                        onError={() => setViewRaw(true)}
                        fallback={<div class="config-view__state">正在渲染…</div>}
                      />
                    </div>
                  </Show>
                </Show>
              </div>
            </section>
          </div>
          </Portal>
        )}
      </Show>
    </div>
  )
}
