import { For, Show, createMemo, createSignal, createUniqueId, onMount } from "solid-js"
import { Markdown } from "../Markdown"
import { loadAppConf } from "../../services/apps"
import {
  makeConfigDirectory,
  readConfigFile,
  writeConfigFile,
} from "../../services/configFs"
import "./Capabilities.css"

export interface CapabilityAgent {
  readonly id: string
  readonly name: string
  readonly description?: string | undefined
  readonly mode?: string | undefined
}

interface CapabilitySkill {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly content: string
  readonly path: string
}

interface CapabilityMcp {
  readonly name: string
  readonly title: string | null
  readonly kind: string
  readonly error: string | null
  readonly type: string | null
  readonly detail: string | null
}

interface GroupConf {
  readonly id: string
  readonly label: string
  readonly agents: readonly string[]
}

interface CapabilitiesConf {
  readonly groups?: readonly GroupConf[]
}

export interface CapabilitiesProps {
  readonly section: "experts" | "skills" | "connectors"
  readonly query: string
  readonly onQuery: (value: string) => void
  readonly agents: readonly CapabilityAgent[]
  readonly onRefreshAgents: () => Promise<void>
  readonly onSummon: (agentID: string) => void
  readonly onToast: (message: string) => void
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

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null

const asString = (value: unknown): string | null =>
  typeof value === "string" && value.trim().length > 0 ? value : null

const dataList = (payload: unknown): readonly unknown[] => {
  if (typeof payload !== "object" || payload === null) return []
  const data = (payload as { data?: unknown }).data
  return Array.isArray(data) ? data : []
}

const skillOf = (value: unknown): CapabilitySkill | null => {
  const record = asRecord(value)
  if (record === null) return null
  const id = asString(record.id)
  const name = asString(record.name)
  if (id === null || name === null) return null
  return {
    id,
    name,
    description: asString(record.description) ?? "",
    content: asString(record.content) ?? "",
    path: asString(record.path) ?? `skill://${id}/SKILL.md`,
  }
}

const mcpOf = (value: unknown, config: Record<string, unknown> | null): CapabilityMcp | null => {
  const record = asRecord(value)
  if (record === null) return null
  const name = asString(record.name)
  if (name === null) return null
  const status = asRecord(record.status)
  const server = asRecord(config?.[name])
  const type = server ? asString(server.type) : null
  const url = server ? asString(server.url) : null
  const command = server && Array.isArray(server.command)
    ? server.command.filter((item): item is string => typeof item === "string")
    : []
  return {
    name,
    title: asString(record.title),
    kind: status ? (asString(status.status) ?? "unknown") : "unknown",
    error: status ? asString(status.error) : null,
    type,
    detail: url ?? (command.length > 0 ? command.join(" ") : null),
  }
}

const hueOf = (value: string): number => {
  let hash = 0
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) % 360
  }
  return hash
}

const iconKind = (group: string | undefined, kind: string | undefined): string => {
  if (kind === "skill") return "spark"
  if (kind === "connector") return "plug"
  const value = (group ?? "").toLowerCase()
  if (/cod|dev|program|工程|开发/.test(value)) return "code"
  if (/video|media|影视|视频/.test(value)) return "play"
  if (/teach|course|教育|教学|考核/.test(value)) return "cap"
  if (/task|product|效率|任务/.test(value)) return "bolt"
  return "spark"
}

const CapIcon = (props: {
  readonly name: string
  readonly group?: string | undefined
  readonly kind?: "expert" | "skill" | "connector" | undefined
}) => {
  const gradient = createUniqueId()
  const hue = hueOf(`${props.group ?? ""}:${props.name}`)
  const icon = iconKind(props.group, props.kind)
  return (
    <svg class="cap-avatar" viewBox="0 0 52 52" aria-hidden="true">
      <defs>
        <linearGradient id={gradient} x1="8" y1="4" x2="44" y2="50" gradientUnits="userSpaceOnUse">
          <stop offset="0" stop-color={`hsl(${hue} 64% 66%)`} />
          <stop offset="1" stop-color={`hsl(${(hue + 26) % 360} 50% 43%)`} />
        </linearGradient>
      </defs>
      <rect width="52" height="52" rx="16" fill={`url(#${gradient})`} />
      <rect
        x="1"
        y="1"
        width="50"
        height="50"
        rx="15"
        fill="none"
        stroke="rgba(255,255,255,0.45)"
        stroke-width="1.4"
      />
      <circle cx="42" cy="10" r="8" fill="rgba(255,255,255,0.14)" />
      <circle cx="10" cy="44" r="10" fill="rgba(0,0,0,0.07)" />
      <g
        fill="none"
        stroke="rgba(255,255,255,0.96)"
        stroke-width="2.2"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <Show when={icon === "code"}>
          <path d="m21 18-7 8 7 8M31 18l7 8-7 8M28 14l-4 24" />
        </Show>
        <Show when={icon === "play"}>
          <path d="M21 17.5v17l14-8.5Z" fill="rgba(255,255,255,0.94)" stroke="none" />
        </Show>
        <Show when={icon === "cap"}>
          <path d="m12 23 14-7 14 7-14 7Z" />
          <path d="M17 26.5V33c0 2 4 3.5 9 3.5s9-1.5 9-3.5v-6.5M40 23v8" />
        </Show>
        <Show when={icon === "bolt"}>
          <path d="M29 12 18 29h7l-2 11 11-17h-7Z" fill="rgba(255,255,255,0.94)" stroke="none" />
        </Show>
        <Show when={icon === "plug"}>
          <path d="M20 17v6M32 17v6M16.5 23h19v4a9.5 9.5 0 0 1-19 0ZM26 36v6" />
        </Show>
        <Show when={icon === "spark"}>
          <path d="m26 12 3.2 9.8L39 25l-9.8 3.2L26 38l-3.2-9.8L13 25l9.8-3.2Z" />
        </Show>
      </g>
    </svg>
  )
}

/** 添加入口卡片，放在列表首位，与其他卡片共用视觉风格。 */
const AddCard = (props: { readonly label: string; readonly onClick: () => void }) => (
  <button type="button" class="cap-card cap-card--add" onClick={props.onClick}>
    <span class="cap-add__plus">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 5v14M5 12h14" />
      </svg>
    </span>
    <span>{props.label}</span>
  </button>
)

const slugOf = (name: string): string => {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
  return slug.length > 0 ? slug : `skill-${Date.now()}`
}

const waitForSkill = async (id: string): Promise<void> => {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      const response = await fetch("/api/skill", { cache: "no-store" })
      if (response.ok) {
        const list = dataList(await response.json())
        if (list.some((item) => asRecord(item)?.id === id)) return
      }
    } catch {
      // Retry until the host reloads the config.
    }
    await new Promise((resolve) => window.setTimeout(resolve, 150))
  }
}

const waitForMcp = async (name: string): Promise<void> => {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      const response = await fetch("/api/mcp", { cache: "no-store" })
      if (response.ok) {
        const list = dataList(await response.json())
        if (list.some((item) => asRecord(item)?.name === name)) return
      }
    } catch {
      // Retry until the host reloads the config.
    }
    await new Promise((resolve) => window.setTimeout(resolve, 150))
  }
}

export const Capabilities = (props: CapabilitiesProps) => {
  const [conf, setConf] = createSignal<CapabilitiesConf | null>(null)
  const [skills, setSkills] = createSignal<readonly CapabilitySkill[]>([])
  const [skillsLoading, setSkillsLoading] = createSignal(true)
  const [mcps, setMcps] = createSignal<readonly CapabilityMcp[]>([])
  const [mcpLoading, setMcpLoading] = createSignal(true)
  const [selectedAgent, setSelectedAgent] = createSignal<CapabilityAgent | null>(null)
  const [expertFormOpen, setExpertFormOpen] = createSignal(false)
  const [expertName, setExpertName] = createSignal("")
  const [expertDescription, setExpertDescription] = createSignal("")
  const [expertMode, setExpertMode] = createSignal<"primary" | "all" | "subagent">("primary")
  const [expertInstructions, setExpertInstructions] = createSignal("")
  const [expertSaving, setExpertSaving] = createSignal(false)
  const [expertError, setExpertError] = createSignal("")
  const [selectedSkill, setSelectedSkill] = createSignal<CapabilitySkill | null>(null)
  const [skillFormOpen, setSkillFormOpen] = createSignal(false)
  const [skillName, setSkillName] = createSignal("")
  const [skillDescription, setSkillDescription] = createSignal("")
  const [skillInstructions, setSkillInstructions] = createSignal("")
  const [skillSaving, setSkillSaving] = createSignal(false)
  const [skillError, setSkillError] = createSignal("")
  const [mcpFormOpen, setMcpFormOpen] = createSignal(false)
  const [mcpName, setMcpName] = createSignal("")
  const [mcpType, setMcpType] = createSignal<"remote" | "local">("remote")
  const [mcpUrl, setMcpUrl] = createSignal("")
  const [mcpCommand, setMcpCommand] = createSignal("")
  const [mcpSaving, setMcpSaving] = createSignal(false)
  const [mcpError, setMcpError] = createSignal("")

  const primaryAgents = createMemo(() =>
    props.agents.filter((agent) => agent.mode === "primary" || agent.mode === "all"),
  )

  const loadSkills = async (): Promise<void> => {
    setSkillsLoading(true)
    try {
      const response = await fetch("/api/skill", { cache: "no-store" })
      if (!response.ok) throw new Error(`${response.status} ${response.statusText}`)
      const list = dataList(await response.json())
        .map(skillOf)
        .filter((item): item is CapabilitySkill => item !== null)
        // 内置技能（OpenCode / Report / Browser）是 SDK 自带的虚拟 skill:// 路径，
        // 不是用户项目里的技能，不展示在此处；用户技能是真实文件路径。
        .filter((item) => !item.path.startsWith("skill://"))
      setSkills(list)
    } catch {
      setSkills([])
    } finally {
      setSkillsLoading(false)
    }
  }

  const loadMcps = async (): Promise<void> => {
    setMcpLoading(true)
    try {
      const [response, raw] = await Promise.all([
        fetch("/api/mcp", { cache: "no-store" }),
        readConfigFile("opencode.json").catch(() => null),
      ])
      if (!response.ok) throw new Error(`${response.status} ${response.statusText}`)
      let config: Record<string, unknown> | null = null
      if (raw !== null) {
        try {
          const parsed = JSON.parse(raw) as unknown
          const record = asRecord(parsed)
          config = asRecord(record?.mcp)?.servers
            ? (asRecord(record?.mcp)?.servers as Record<string, unknown>)
            : null
        } catch {
          config = null
        }
      }
      const list = dataList(await response.json())
        .map((item) => mcpOf(item, config))
        .filter((item): item is CapabilityMcp => item !== null)
      setMcps(list)
    } catch {
      setMcps([])
    } finally {
      setMcpLoading(false)
    }
  }

  onMount(() => {
    void loadAppConf<CapabilitiesConf>("conf")
      .then(setConf)
      .catch(() => setConf(null))
    void loadSkills()
    void loadMcps()
  })

  const groups = createMemo(() => {
    const config = conf()?.groups ?? []
    const needle = props.query.trim().toLowerCase()
    const matches = (agent: CapabilityAgent): boolean =>
      needle.length === 0 ||
      `${agent.name} ${agent.description ?? ""}`.toLowerCase().includes(needle)
    const used = new Set<string>()
    const result = config.map((group) => {
      const list = group.agents
        .map((id) => primaryAgents().find((agent) => agent.id === id))
        .filter((agent): agent is CapabilityAgent => agent !== undefined)
      for (const agent of list) used.add(agent.id)
      return {
        id: group.id,
        label: group.label,
        agents: list.filter(matches),
      }
    }).filter((group) => group.agents.length > 0)
    const rest = primaryAgents().filter((agent) => !used.has(agent.id) && matches(agent))
    if (rest.length > 0) result.push({ id: "other", label: "其他", agents: rest })
    if (result.length === 0 && primaryAgents().length > 0 && needle.length === 0) {
      return [{ id: "all", label: "全部专家", agents: primaryAgents() }]
    }
    return result
  })

  const placeholder = (): string => {
    if (props.section === "experts") return "搜索专家"
    if (props.section === "skills") return "搜索技能"
    return "搜索连接器"
  }

  const visibleSkills = createMemo(() => {
    const needle = props.query.trim().toLowerCase()
    if (needle.length === 0) return skills()
    return skills().filter((skill) =>
      `${skill.name} ${skill.description}`.toLowerCase().includes(needle),
    )
  })

  const visibleMcps = createMemo(() => {
    const needle = props.query.trim().toLowerCase()
    if (needle.length === 0) return mcps()
    return mcps().filter((server) =>
      `${server.name} ${server.title ?? ""} ${server.detail ?? ""}`.toLowerCase().includes(needle),
    )
  })

  const createSkill = async (): Promise<void> => {
    const name = skillName().trim()
    const description = skillDescription().trim()
    if (name.length === 0 || description.length === 0) {
      setSkillError("请填写名称和描述")
      return
    }
    const id = slugOf(name)
    if (skills().some((skill) => skill.id === id)) {
      setSkillError("同名技能已存在")
      return
    }
    setSkillSaving(true)
    setSkillError("")
    try {
      await makeConfigDirectory(`skills/${id}`)
      const content = `---\nname: ${JSON.stringify(name)}\ndescription: ${JSON.stringify(description)}\n---\n\n${skillInstructions().trim() || "按用户的要求完成任务。"}\n`
      await writeConfigFile(`skills/${id}/SKILL.md`, content)
      await waitForSkill(id)
      await loadSkills()
      setSkillFormOpen(false)
      setSkillName("")
      setSkillDescription("")
      setSkillInstructions("")
      // 成功不再弹 toast（toast 仅用于失败/异常）
    } catch (cause) {
      setSkillError(cause instanceof Error ? cause.message : "新增技能失败")
    } finally {
      setSkillSaving(false)
    }
  }

  const createMcp = async (): Promise<void> => {
    const name = mcpName().trim()
    if (name.length === 0) {
      setMcpError("请填写连接器名称")
      return
    }
    if (mcps().some((server) => server.name === name)) {
      setMcpError("同名连接器已存在")
      return
    }
    const remote = mcpType() === "remote"
    const url = mcpUrl().trim()
    const command = mcpCommand().trim().split(/\s+/).filter(Boolean)
    if (remote && url.length === 0) {
      setMcpError("请填写远程地址")
      return
    }
    if (!remote && command.length === 0) {
      setMcpError("请填写启动命令")
      return
    }
    setMcpSaving(true)
    setMcpError("")
    try {
      const raw = await readConfigFile("opencode.json")
      const parsed = raw === null ? {} : (JSON.parse(raw) as unknown)
      const config = asRecord(parsed)
      if (config === null) throw new Error("opencode.json 格式不正确")
      const mcp = asRecord(config.mcp) ?? {}
      const servers = asRecord(mcp.servers) ?? {}
      servers[name] = remote
        ? { type: "remote", url }
        : { type: "local", command }
      mcp.servers = servers
      config.mcp = mcp
      await writeConfigFile("opencode.json", `${JSON.stringify(config, null, 2)}\n`)
      await waitForMcp(name)
      await loadMcps()
      setMcpFormOpen(false)
      setMcpName("")
      setMcpUrl("")
      setMcpCommand("")
      props.onToast(`已添加连接器「${name}」`)
    } catch (cause) {
      setMcpError(cause instanceof Error ? cause.message : "添加连接器失败")
    } finally {
      setMcpSaving(false)
    }
  }

  const waitForAgent = async (id: string): Promise<void> => {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      try {
        const response = await fetch("/api/agent", { cache: "no-store" })
        if (response.ok) {
          const list = dataList(await response.json())
          if (list.some((item) => asRecord(item)?.id === id)) return
        }
      } catch {
        // Retry until the host reloads the config.
      }
      await new Promise((resolve) => window.setTimeout(resolve, 150))
    }
  }

  const createExpert = async (): Promise<void> => {
    const name = expertName().trim()
    const description = expertDescription().trim()
    if (name.length === 0 || description.length === 0) {
      setExpertError("请填写名称和描述")
      return
    }
    const id = slugOf(name)
    if (props.agents.some((agent) => agent.id === id)) {
      setExpertError("同名专家已存在")
      return
    }
    setExpertSaving(true)
    setExpertError("")
    try {
      const content = `---\ndescription: ${JSON.stringify(description)}\nmode: ${expertMode()}\n---\n\n${expertInstructions().trim() || "按用户的要求完成任务。"}\n`
      await writeConfigFile(`agents/${id}.md`, content)
      await waitForAgent(id)
      await props.onRefreshAgents()
      setExpertFormOpen(false)
      setExpertName("")
      setExpertDescription("")
      setExpertMode("primary")
      setExpertInstructions("")
    } catch (cause) {
      setExpertError(cause instanceof Error ? cause.message : "新增专家失败")
    } finally {
      setExpertSaving(false)
    }
  }

  const add = (): void => {
    if (props.section === "experts") {
      setExpertName("")
      setExpertDescription("")
      setExpertMode("primary")
      setExpertInstructions("")
      setExpertError("")
      setExpertFormOpen(true)
      return
    }
    if (props.section === "skills") {
      setSkillName("")
      setSkillDescription("")
      setSkillInstructions("")
      setSkillError("")
      setSkillFormOpen(true)
      return
    }
    setMcpName("")
    setMcpType("remote")
    setMcpUrl("")
    setMcpCommand("")
    setMcpError("")
    setMcpFormOpen(true)
  }

  return (
    <>
      <section class="capabilities">
        <header class="capabilities__bar capabilities__bar--single">
          <div class="capabilities__tools">
            <label class="capabilities__search">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="11" cy="11" r="6" />
                <path d="m16 16 4 4" />
              </svg>
              <input
                value={props.query}
                placeholder={placeholder()}
                onInput={(event) => props.onQuery(event.currentTarget.value)}
              />
            </label>
          </div>
        </header>

        <Show when={props.section === "experts"}>
          <div class="capabilities__body">
            <div class="cap-grid">
              <AddCard label="新建专家" onClick={add} />
            </div>
            <Show
              when={groups().length > 0}
              fallback={
                <div class="capabilities__empty">
                  <strong>{props.query.trim().length > 0 ? "没有匹配的专家" : "还没有可用专家"}</strong>
                  <span>
                    {props.query.trim().length > 0
                      ? "换个关键词试试。"
                      : "可以在下方让 AI 帮你创建专家。"}
                  </span>
                </div>
              }
            >
              <For each={groups()}>
                {(group) => (
                  <section class="cap-group">
                    <header class="cap-group__head">
                      <strong>{group.label}</strong>
                      <span>{group.agents.length}</span>
                    </header>
                    <div class="cap-grid">
                      <For each={group.agents}>
                        {(agent) => (
                          <article
                            class="cap-card cap-card--clickable"
                            onClick={() => setSelectedAgent(agent)}
                          >
                            <div class="cap-card__main">
                              <CapIcon name={agent.name} group={group.id} />
                              <div class="cap-card__text">
                                <strong>{agent.name}</strong>
                                <p>{agent.description ?? "暂无描述"}</p>
                              </div>
                            </div>
                            <button
                              type="button"
                              class="cap-card__action cap-card__action--ghost"
                              onClick={(event) => {
                                event.stopPropagation()
                                setSelectedAgent(agent)
                              }}
                            >
                              详情
                            </button>
                            <button
                              type="button"
                              class="cap-card__action"
                              onClick={(event) => {
                                event.stopPropagation()
                                props.onSummon(agent.id)
                              }}
                            >
                              召唤
                            </button>
                          </article>
                        )}
                      </For>
                    </div>
                  </section>
                )}
              </For>
            </Show>
          </div>
        </Show>

        <Show when={props.section === "skills"}>
          <div class="capabilities__body">
            <Show
              when={!skillsLoading()}
              fallback={<div class="capabilities__state">正在加载技能…</div>}
            >
              <Show
                when={visibleSkills().length > 0}
                fallback={
                  <div class="cap-grid">
                    <AddCard label="添加技能" onClick={add} />
                  </div>
                }
              >
                <div class="cap-grid">
                  <AddCard label="添加技能" onClick={add} />
                  <For each={visibleSkills()}>
                    {(skill) => (
                      <article class="cap-card" onClick={() => setSelectedSkill(skill)}>
                        <div class="cap-card__main">
                          <CapIcon name={skill.name} kind="skill" />
                          <div class="cap-card__text">
                            <strong>{skill.name}</strong>
                            <p>{skill.description || "暂无描述"}</p>
                          </div>
                        </div>
                        <button
                          type="button"
                          class="cap-card__action cap-card__action--ghost"
                          onClick={(event) => {
                            event.stopPropagation()
                            setSelectedSkill(skill)
                          }}
                        >
                          查看
                        </button>
                      </article>
                    )}
                  </For>
                </div>
              </Show>
            </Show>
          </div>
        </Show>

        <Show when={props.section === "connectors"}>
          <div class="capabilities__body">
            <Show
              when={!mcpLoading()}
              fallback={<div class="capabilities__state">正在加载连接器…</div>}
            >
              <Show
                when={visibleMcps().length > 0}
                fallback={
                  <div class="cap-grid">
                    <AddCard label="添加连接器" onClick={add} />
                  </div>
                }
              >
                <div class="cap-grid">
                  <AddCard label="添加连接器" onClick={add} />
                  <For each={visibleMcps()}>
                    {(server) => {
                      const status = mcpStatus(server.kind)
                      return (
                        <article class="cap-card cap-card--connector">
                          <div class="cap-card__main">
                            <CapIcon name={server.name} kind="connector" />
                            <div class="cap-card__text">
                              <strong>{server.title ?? server.name}</strong>
                              <p>{server.detail ?? server.error ?? "MCP Server"}</p>
                            </div>
                          </div>
                          <span class={`cap-status is-${status.tone}`}>{status.label}</span>
                        </article>
                      )
                    }}
                  </For>
                </div>
              </Show>
            </Show>
          </div>
        </Show>
      </section>

      <Show when={selectedAgent()}>
        <div class="modal-layer" role="presentation" onPointerDown={() => setSelectedAgent(null)}>
          <section
            class="model-modal cap-detail"
            role="dialog"
            aria-modal="true"
            aria-label={selectedAgent()!.name}
            onPointerDown={(event) => event.stopPropagation()}
          >
            <header class="cap-detail__head">
              <div>
                <strong>{selectedAgent()!.name}</strong>
                <span>{selectedAgent()!.id}</span>
              </div>
              <button type="button" class="cap-detail__close" onClick={() => setSelectedAgent(null)}>
                关闭
              </button>
            </header>
            <div class="cap-detail__body">
              <p class="cap-detail__mode">
                {selectedAgent()!.mode === "primary" ? "主专家" : selectedAgent()!.mode === "subagent" ? "子专家" : "专家"}
              </p>
              <p>{selectedAgent()!.description ?? "暂无描述"}</p>
            </div>
            <footer class="cap-detail__foot">
              <button
                type="button"
                class="cap-form__save"
                onClick={() => {
                  const id = selectedAgent()!.id
                  setSelectedAgent(null)
                  props.onSummon(id)
                }}
              >
                召唤该专家
              </button>
            </footer>
          </section>
        </div>
      </Show>

      <Show when={selectedSkill()}>
        <div class="modal-layer" role="presentation" onPointerDown={() => setSelectedSkill(null)}>
          <section
            class="model-modal cap-detail"
            role="dialog"
            aria-modal="true"
            aria-label={selectedSkill()!.name}
            onPointerDown={(event) => event.stopPropagation()}
          >
            <header class="cap-detail__head">
              <div>
                <strong>{selectedSkill()!.name}</strong>
                <span>{selectedSkill()!.path}</span>
              </div>
              <button type="button" class="cap-detail__close" onClick={() => setSelectedSkill(null)}>
                关闭
              </button>
            </header>
            <div class="cap-detail__body">
              <Markdown text={selectedSkill()!.content || selectedSkill()!.description} />
            </div>
          </section>
        </div>
      </Show>

      <Show when={expertFormOpen()}>
        <div class="modal-layer" role="presentation" onPointerDown={() => setExpertFormOpen(false)}>
          <section
            class="model-modal cap-form"
            role="dialog"
            aria-modal="true"
            aria-label="新增专家"
            onPointerDown={(event) => event.stopPropagation()}
          >
            <header class="cap-form__head">
              <strong>新增专家</strong>
              <button type="button" onClick={() => setExpertFormOpen(false)}>关闭</button>
            </header>
            <div class="cap-form__body">
              <label>
                <span>名称</span>
                <input value={expertName()} onInput={(event) => setExpertName(event.currentTarget.value)} />
              </label>
              <label>
                <span>描述</span>
                <input
                  value={expertDescription()}
                  onInput={(event) => setExpertDescription(event.currentTarget.value)}
                />
              </label>
              <div class="cap-form__field">
                <span>模式</span>
                <div class="cap-segment cap-segment--three" role="group" aria-label="专家模式">
                  <button
                    type="button"
                    classList={{ "is-active": expertMode() === "primary" }}
                    onClick={() => setExpertMode("primary")}
                  >
                    主对话
                  </button>
                  <button
                    type="button"
                    classList={{ "is-active": expertMode() === "all" }}
                    onClick={() => setExpertMode("all")}
                  >
                    全部
                  </button>
                  <button
                    type="button"
                    classList={{ "is-active": expertMode() === "subagent" }}
                    onClick={() => setExpertMode("subagent")}
                  >
                    子任务
                  </button>
                </div>
              </div>
              <label>
                <span>角色说明</span>
                <textarea
                  rows={7}
                  value={expertInstructions()}
                  onInput={(event) => setExpertInstructions(event.currentTarget.value)}
                />
              </label>
              <Show when={expertError().length > 0}>
                <p class="cap-form__error">{expertError()}</p>
              </Show>
            </div>
            <footer class="cap-form__foot">
              <button type="button" onClick={() => setExpertFormOpen(false)}>取消</button>
              <button
                type="button"
                class="cap-form__save"
                disabled={expertSaving()}
                onClick={() => void createExpert()}
              >
                {expertSaving() ? "保存中…" : "保存专家"}
              </button>
            </footer>
          </section>
        </div>
      </Show>

      <Show when={skillFormOpen()}>
        <div class="modal-layer" role="presentation" onPointerDown={() => setSkillFormOpen(false)}>
          <section
            class="model-modal cap-form"
            role="dialog"
            aria-modal="true"
            aria-label="新增技能"
            onPointerDown={(event) => event.stopPropagation()}
          >
            <header class="cap-form__head">
              <strong>新增技能</strong>
              <button type="button" onClick={() => setSkillFormOpen(false)}>关闭</button>
            </header>
            <div class="cap-form__body">
              <label>
                <span>名称</span>
                <input value={skillName()} onInput={(event) => setSkillName(event.currentTarget.value)} />
              </label>
              <label>
                <span>描述</span>
                <input
                  value={skillDescription()}
                  onInput={(event) => setSkillDescription(event.currentTarget.value)}
                />
              </label>
              <label>
                <span>SKILL.md 内容</span>
                <textarea
                  rows={7}
                  value={skillInstructions()}
                  onInput={(event) => setSkillInstructions(event.currentTarget.value)}
                />
              </label>
              <Show when={skillError().length > 0}>
                <p class="cap-form__error">{skillError()}</p>
              </Show>
            </div>
            <footer class="cap-form__foot">
              <button type="button" onClick={() => setSkillFormOpen(false)}>取消</button>
              <button
                type="button"
                class="cap-form__save"
                disabled={skillSaving()}
                onClick={() => void createSkill()}
              >
                {skillSaving() ? "保存中…" : "保存技能"}
              </button>
            </footer>
          </section>
        </div>
      </Show>

      <Show when={mcpFormOpen()}>
        <div class="modal-layer" role="presentation" onPointerDown={() => setMcpFormOpen(false)}>
          <section
            class="model-modal cap-form"
            role="dialog"
            aria-modal="true"
            aria-label="添加连接器"
            onPointerDown={(event) => event.stopPropagation()}
          >
            <header class="cap-form__head">
              <strong>添加连接器</strong>
              <button type="button" onClick={() => setMcpFormOpen(false)}>关闭</button>
            </header>
            <div class="cap-form__body">
              <label>
                <span>名称</span>
                <input value={mcpName()} onInput={(event) => setMcpName(event.currentTarget.value)} />
              </label>
              <div class="cap-form__field">
                <span>类型</span>
                <div class="cap-segment" role="group" aria-label="连接器类型">
                  <button
                    type="button"
                    classList={{ "is-active": mcpType() === "remote" }}
                    onClick={() => setMcpType("remote")}
                  >
                    远程 · URL
                  </button>
                  <button
                    type="button"
                    classList={{ "is-active": mcpType() === "local" }}
                    onClick={() => setMcpType("local")}
                  >
                    本地 · 命令
                  </button>
                </div>
              </div>
              <Show
                when={mcpType() === "remote"}
                fallback={
                  <label>
                    <span>启动命令</span>
                    <input
                      value={mcpCommand()}
                      placeholder="npx -y @modelcontextprotocol/server-filesystem /tmp"
                      onInput={(event) => setMcpCommand(event.currentTarget.value)}
                    />
                  </label>
                }
              >
                <label>
                  <span>远程地址</span>
                  <input
                    value={mcpUrl()}
                    placeholder="https://mcp.example.com/mcp"
                    onInput={(event) => setMcpUrl(event.currentTarget.value)}
                  />
                </label>
              </Show>
              <Show when={mcpError().length > 0}>
                <p class="cap-form__error">{mcpError()}</p>
              </Show>
            </div>
            <footer class="cap-form__foot">
              <button type="button" onClick={() => setMcpFormOpen(false)}>取消</button>
              <button
                type="button"
                class="cap-form__save"
                disabled={mcpSaving()}
                onClick={() => void createMcp()}
              >
                {mcpSaving() ? "保存中…" : "保存连接器"}
              </button>
            </footer>
          </section>
        </div>
      </Show>
    </>
  )
}
