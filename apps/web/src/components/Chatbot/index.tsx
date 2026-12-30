import { For, Show, createEffect, createMemo, createSignal, onCleanup, onMount, untrack, type JSX } from "solid-js"
import { Portal } from "solid-js/web"
import type {
  CommandInfo,
  FormInfo,
  ModelInfo,
  PermissionRequest,
  SessionInfo,
  SessionInboxInfo,
  SessionMessageInfo,
  SkillInfo,
} from "@opencode/client"
import { ApiError, api, setApiDirectory, subscribeEvents, type ContextUsageInfo, type PromptInboxUser, type ServerEvent } from "../../services/api"
import { clearAttachments, loadAttachments, saveAttachments } from "../../services/attachmentStore"
import { loadPresetDoc, presetKeyForPath, type PresetKey } from "../../services/presetDoc"
import { Chat, openImagePreview } from "./Chat"
import { OrangeMascot } from "./OrangeMascot"
import { Mdx } from "./Mdx"
import { ChoiceModal, type ChoiceItem } from "./ChoiceModal"
import { AgentModal } from "./AgentModal"
import { DynamicRequests } from "./DynamicRequests"
import { InfoModal, type InfoMode } from "./InfoModal"
import { SkillPickerModal } from "./SkillPickerModal"
import { CommandPanelModal, type CommandPanelKind } from "./CommandPanelModal"
import { ModelPicker, ProviderLogo } from "./ModelPicker"
import { SessionHistory } from "../SessionHistory"
import { RecycleBin } from "../RecycleBin"
import { SettingsModal } from "../SettingsModal"
import { Sidebar, type RecentWorkProject, type SidebarPanel, type SidebarProject, type SidebarScene } from "../Sidebar"
import { SessionViewSwitcher } from "../SessionViewSwitcher"
import { Workbench } from "../Workbench"
import { ConfigWelcome } from "../ConfigCenter/ConfigWelcome"
import { UpdateModal } from "../UpdateModal"
import { Welcome } from "../Welcome"
import { PanelHost } from "../PanelHost"
import { ProjectCreateModal } from "../ProjectCreateModal"
import { ProjectManager } from "../ProjectManager"
import { applyStreamEvent } from "../../services/stream"
import { isAgentBrowserWindowAlive } from "../../services/agentBrowserWindow"
import { notifyFilesChanged } from "../../services/fileEvents"
import { loadRuntimeInfo } from "../../services/runtimeInfo"
import { checkForUpdate, fetchCurrentVersion, UPDATE_RECHECK_INTERVAL, type UpdateInfo } from "../../services/update"
import type { AutomationInfo } from "../../services/automation"
import { parentDir, pathKey, resolveWorkspacePath, stripDriveRoot } from "../../services/workspacePaths"
import {
  clearSessionAsking,
  markSessionAsking,
  reconcileSessionStatuses,
  recordSessionEvent,
  rememberChildSession,
  restorePersistedSessionStatuses,
  sessionStatusOf,
  subscribeSessionStatus,
  syncBackgroundShells,
  type SessionStatus,
} from "../../services/sessionStatus"
import { clearSessionUnread, markSessionUnread } from "../../services/sessionUnread"
import { formatElapsedFull } from "../../services/duration"
import {
  codingLocationFromURL,
  configSectionFromLocation,
  configSessionFromLocation,
  creativeLocationFromURL,
  gameLocationFromURL,
  isCodingRoute,
  isConfigRoute,
  isCreativeRoute,
  isGameRoute,
  isTasksRoute,
  isTestingRoute,
  isVideoRoute,
  onSessionURLChange,
  ROUTE_CHANGE_EVENT,
  sessionFromLocation,
  testingLocationFromURL,
  videoLocationFromURL,
  writeCodingURL,
  writeCreativeURL,
  writeGameURL,
  writeTestingURL,
  writeVideoURL,
  type ConfigSection,
  workbenchFromLocation,
  workbenchLocationFromURL,
  pathQueryFromLocation,
  type RouteState,
  writeConfigURL,
  writePathQuery,
  writeSessionURL,
  taskSessionFromLocation,
  writeTasksURL,
  writeWorkbenchHash,
  writeWorkbenchState,
} from "../../services/route"
import { handleAgentEvent, markTabActive, recordCommandOrigin, reportInteraction, tabHeartbeat, tabID, type CreateProjectArgs, type CreateProjectResult, type PageContent, type RefreshResult, type RefreshTarget, type SessionSnapshot, type UIActions } from "../../services/agentBridge"
import { markdownFromHtml, tidyMarkdown } from "../../services/markdownFromHtml"
import type { AskContextPayload, FileRequest } from "../Workbench/FileWorkbench"
import "./Chatbot.css"

/** 把句子切成「字 + 紧随标点」的单元：换行只发生在单元之间，不会让标点单独成行。 */
const tipClusters = (tip: string): string[] => {
  const clusters: string[] = []
  for (const char of tip) {
    if (clusters.length > 0 && /[。，、；：！？）」』》%…]/.test(char)) {
      clusters[clusters.length - 1] += char
      continue
    }
    clusters.push(char)
  }
  return clusters
}

/** 输入框旁吉祥物气泡轮播的操作提示：只讲现有功能，短句。 */
const MASCOT_TIPS = [
  "把文件拖进输入框，或粘贴路径。",
  "用 @ 点名专家或技能。",
  "输入 / 打开指令面板。",
  "点顶栏用量徽标，可看上下文占用。",
  "Esc 中断回复，⌘B 转入后台。",
  "右侧工作区可预览文件、开终端。",
]

const CONFIG_AGENT = "应用管理"
const CONFIG_TITLE: Record<ConfigSection, string> = {
  agents: "专家配置",
  skills: "技能配置",
  plugins: "插件配置",
  mcps: "连接器配置",
}

const isConfigSection = (panel: string): panel is ConfigSection =>
  panel === "agents" || panel === "skills" || panel === "plugins" || panel === "mcps"
/** 配置面板：目录与专家由配置入口固定，不允许在输入框里改。 */
const isPresetPanel = (panel: string): boolean => isConfigSection(panel)

const CONFIG_SECTION_LABEL: Record<ConfigSection, string> = {
  agents: "专家",
  skills: "技能",
  plugins: "插件",
  mcps: "连接器",
}
/** 内置用途的 agent（SDK 自带 + 应用预置），不给用户在「召唤专家」里选择：
 *  - SDK 自带：general/explore/compaction/title/summary（build/plan 已作为可召唤专家放出）
 *  - 应用预置：默认 agent 由 boot.ai.agent 决定、任务管理/任务执行（定时任务）、应用管理（应用中心入口）
 * 这些通过各自的功能入口使用，不作为可召唤的业务专家。 */
const SDK_BUILTIN_AGENTS = new Set([
  "general", "explore", "compaction", "title", "summary",
])

/** 排序：primary / all 优先，其余按名字；不写死具体 agent id。 */
const agentRank = (mode: string): number =>
  mode === "primary" || mode === "all" ? 0 : 1
import {
  DEFAULT_VARIANT,
  loadCatalog,
  modelName,
  modelRef,
  normalizeVariant,
  type Catalog,
} from "../../services/catalog"

export interface ChatbotProps {
  readonly placeholder?: string
  /** 空态内容：Markdown/MDX 文本，或外部已编译的 MDX 节点。 */
  readonly empty?: string | JSX.Element
  readonly onToast?: (message: string) => void
  readonly onSessionChange?: (session: SessionInfo | null) => void
  readonly onSessionsChange?: (sessions: readonly SessionInfo[]) => void
  readonly onExit?: () => void
}

const emptyCatalog: Catalog = {
  status: "loading",
  models: [],
  providers: [],
  integrations: [],
  defaultModel: null,
}

interface ProjectChoice {
  readonly id: string
  readonly canonical: string
  readonly label: string
  readonly named?: boolean | undefined
  readonly vcs?: string | undefined
  readonly created: number
  readonly updated: number
}

interface AgentChoice {
  readonly id: string
  readonly name: string
  readonly description?: string
  readonly mode: "subagent" | "primary" | "all"
}

interface PaletteCommand {
  readonly name: string
  readonly aliases?: readonly string[]
  readonly description: string
  readonly detail?: string
  readonly builtin?: boolean
  readonly run: () => void
}

interface MentionItem {
  readonly kind: "agent" | "file" | "skill"
  readonly id: string
  readonly label: string
  readonly detail?: string
  readonly value: string
  readonly uri?: string
}

interface ComposerAttachment {
  readonly id: string
  readonly name: string
  readonly mime: string
  readonly size: number
  readonly uri: string
  readonly token: string
}

const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024
/** Total decoded payload kept in composer state, to bound renderer memory. */
const MAX_ATTACHMENT_TOTAL_BYTES = 40 * 1024 * 1024

/** `file://` 提及地址还原成本地绝对路径；非 file 协议返回 undefined。 */
const fileUriToPath = (uri: string): string | undefined => {
  try {
    const url = new URL(uri)
    if (url.protocol !== "file:") return undefined
    return decodeURIComponent(url.pathname)
  } catch {
    return undefined
  }
}

const attachmentName = (file: File): string => {
  if (file.name.length > 0) return file.name
  const extension = file.type.split("/")[1]?.replace("jpeg", "jpg") ?? "bin"
  return `粘贴的图片.${extension}`
}

const readAttachment = (file: File): Promise<ComposerAttachment | null> =>
  new Promise((resolve) => {
    if (file.size > MAX_ATTACHMENT_BYTES) {
      resolve(null)
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result !== "string") {
        resolve(null)
        return
      }
      resolve({
        id: crypto.randomUUID(),
        name: attachmentName(file),
        mime: file.type || "application/octet-stream",
        size: file.size,
        uri: reader.result,
        token: "",
      })
    }
    reader.onerror = () => resolve(null)
    reader.readAsDataURL(file)
  })

const labelAttachments = (
  files: readonly ComposerAttachment[],
): readonly ComposerAttachment[] => {
  let image = 0
  let other = 0
  return files.map((file) => ({
    ...file,
    token: file.mime.startsWith("image/") ? `[Image ${++image}]` : `[File ${++other}]`,
  }))
}

const ensureAttachmentTokens = (
  text: string,
  files: readonly ComposerAttachment[],
): string => {
  const missing = files.filter((file) => file.token.length > 0 && !text.includes(file.token))
  if (missing.length === 0) return text
  return [text.trimEnd(), ...missing.map((file) => file.token)].filter(Boolean).join("\n\n")
}

const attachmentBase64 = (uri: string): string => {
  const comma = uri.indexOf(",")
  return uri.startsWith("data:") && comma >= 0 ? uri.slice(comma + 1) : ""
}

const projectLabel = (canonical: string): string =>
  canonical.split("/").filter(Boolean).pop() ?? canonical

/** 自动生成的 8 位十六进制目录名：空项目名时的默认命名（如 5a8273ab）。 */
const GENERATED_DIR_NAME = /^[0-9a-f]{8}$/i

/** 可展示的会话标题：空标题与 SDK 默认标题（"New session - …"）返回 undefined。 */
const displayableTitle = (title: string | undefined): string | undefined => {
  const value = title?.trim()
  if (!value || /^new session/i.test(value)) return undefined
  return value
}

const MODEL_STORAGE_KEY = "OrangeAI.model.v1"
const AGENT_STORAGE_KEY = "OrangeAI.agent.v1"
const PROJECT_STORAGE_KEY = "OrangeAI.project.v1"
const SPLIT_STORAGE_KEY = "OrangeAI.split.v1"
// Superseded by "名字即收藏"; left here only to clean up old client state.
const LEGACY_HIDDEN_PROJECTS_KEY = "OrangeAI.projects.hidden.v1"
const PROMPT_HISTORY_KEY = "OrangeAI.prompts.v1"
const DRAFTS_KEY = "OrangeAI.drafts.v1"
const NEW_SESSION_KEY = "__new__"

const readDrafts = (): Record<string, string> => {
  try {
    const raw = localStorage.getItem(DRAFTS_KEY)
    const parsed = raw ? (JSON.parse(raw) as unknown) : undefined
    if (typeof parsed !== "object" || parsed === null) return {}
    const out: Record<string, string> = {}
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === "string") out[key] = value
    }
    return out
  } catch {
    return {}
  }
}

const writeDrafts = (drafts: Record<string, string>): void => {
  try {
    const entries = Object.entries(drafts).filter(([, value]) => value.length > 0).slice(-100)
    localStorage.setItem(DRAFTS_KEY, JSON.stringify(Object.fromEntries(entries)))
  } catch {
    // Draft persistence is best-effort.
  }
}

const readPromptHistory = (): string[] => {
  try {
    const raw = localStorage.getItem(PROMPT_HISTORY_KEY)
    const parsed = raw ? (JSON.parse(raw) as unknown) : undefined
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string").slice(0, 50)
      : []
  } catch {
    return []
  }
}

const writePromptHistory = (items: readonly string[]): void => {
  try {
    localStorage.setItem(PROMPT_HISTORY_KEY, JSON.stringify(items.slice(0, 50)))
  } catch {
    // Prompt history is a convenience; storage may be unavailable.
  }
}

const readSavedModel = (): { id: string; providerID: string; variant?: string } | null => {
  try {
    const raw = localStorage.getItem(MODEL_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { id?: unknown; providerID?: unknown; variant?: unknown }
    if (typeof parsed.id !== "string" || typeof parsed.providerID !== "string") return null
    return {
      id: parsed.id,
      providerID: parsed.providerID,
      ...(typeof parsed.variant === "string" && parsed.variant.length > 0
        ? { variant: parsed.variant }
        : {}),
    }
  } catch {
    return null
  }
}

const saveModel = (model: ModelInfo, variant?: string): void => {
  try {
    localStorage.setItem(
      MODEL_STORAGE_KEY,
      JSON.stringify({
        id: model.modelID ?? model.id,
        providerID: model.providerID,
        ...(variant ? { variant } : {}),
      }),
    )
  } catch {
    // Storage can be unavailable in private mode; keep the in-memory choice.
  }
}

const readPreference = (key: string): string | null => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

/** 默认分栏：对话面板与工作区 1:2（工作区占 2/3），用户拖动后按存储值恢复。 */
const DEFAULT_SPLIT_RATIO = 2 / 3
const readSplitRatio = (): number => {
  const value = Number(readPreference(SPLIT_STORAGE_KEY))
  return Number.isFinite(value) && value >= 0.2 && value <= 0.8 ? value : DEFAULT_SPLIT_RATIO
}

const savePreference = (key: string, value: string | null): void => {
  try {
    if (value) localStorage.setItem(key, value)
    else localStorage.removeItem(key)
  } catch {
    // Preferences are best-effort.
  }
}

const sessionTimeLabel = (value: number | undefined): string => {
  if (!value) return ""
  const date = new Date(value)
  const now = new Date()
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  if (sameDay) {
    return date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })
  }
  return date.toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" })
}

const matchesModel = (model: ModelInfo, ref: { id: string; providerID: string }): boolean =>
  model.providerID === ref.providerID && (model.modelID ?? model.id) === ref.id

/**
 * 选中模型的唯一优先级：最近使用 > 默认配置 > 列表第一个。
 * 最近使用来自本地偏好（用户主动选过即写入）；默认配置来自 boot.ai.model，
 * 其次目录返回的默认模型；都没有时取列表第一个。
 */
const resolveModelByPriority = (
  models: readonly ModelInfo[],
  bootModel: string,
  defaultModel: ModelInfo | null,
): ModelInfo | null => {
  const saved = readSavedModel()
  if (saved) {
    const recent = models.find((model) => matchesModel(model, saved))
    if (recent) return recent
  }
  if (bootModel) {
    const configured = models.find(
      (model) =>
        `${model.providerID}/${model.modelID ?? model.id}` === bootModel ||
        model.id === bootModel ||
        (model.modelID ?? model.id) === bootModel,
    )
    if (configured) return configured
  }
  if (defaultModel) {
    const fallback = models.find((model) => matchesModel(model, defaultModel))
    if (fallback) return fallback
  }
  return models[0] ?? null
}

const compareMessages = (left: SessionMessageInfo, right: SessionMessageInfo): number => {
  const created = (left.time?.created ?? 0) - (right.time?.created ?? 0)
  if (created !== 0) return created
  // Steering can materialise several messages in the same millisecond; IDs keep
  // their admission order, while the server list may return equal-times reversed.
  return left.id.localeCompare(right.id)
}

const contextMessageRole = (message: SessionMessageInfo): string => {
  switch (message.type) {
    case "user":
      return "用户"
    case "assistant":
      return "助手"
    case "system":
      return "系统"
    case "synthetic":
      return "提示"
    case "compaction":
      return "压缩"
    case "idle":
      return "空闲"
    default:
      return "事件"
  }
}

/** 上下文明细里的一行摘要：只展示能帮助用户判断上下文占用来源的文本 / 工具计数。 */
const contextMessagePreview = (message: SessionMessageInfo): string => {
  if (message.type === "user" || message.type === "system" || message.type === "synthetic") {
    const text = message.text.replace(/\s+/g, " ").trim()
    return text.length > 0 ? text.slice(0, 160) : "（空）"
  }
  if (message.type === "assistant") {
    const texts: string[] = []
    let tools = 0
    for (const part of message.content) {
      if ((part.type === "text" || part.type === "reasoning") && "text" in part) {
        if (typeof part.text === "string" && part.text.trim().length > 0) texts.push(part.text)
      } else if (part.type === "tool") {
        tools += 1
      }
    }
    const body = texts.join(" ").replace(/\s+/g, " ").trim().slice(0, 140)
    if (tools > 0) return `${body}${body.length > 0 ? " · " : ""}工具调用 ×${tools}`
    return body.length > 0 ? body : "（空回复）"
  }
  if (message.type === "compaction") {
    if ("summary" in message && typeof message.summary === "string") {
      return message.summary.replace(/\s+/g, " ").trim().slice(0, 160)
    }
    return `上下文压缩（${message.status}）`
  }
  return message.type
}

/** exactOptionalPropertyTypes：revert 为 undefined 时要删字段，不能显式写 undefined。 */
const withRevert = (info: SessionInfo, revert: SessionInfo["revert"]): SessionInfo => {
  if (revert !== undefined) return { ...info, revert }
  const { revert: _removed, ...rest } = info
  return rest
}

/** 每页历史消息条数（与 OpenCode 默认页大小一致）；向上滚动或点顶部按钮再取一页。 */
const MESSAGE_PAGE_SIZE = 50

const mergeMessages = (
  current: readonly SessionMessageInfo[],
  next: readonly SessionMessageInfo[],
): readonly SessionMessageInfo[] => {
  // next 是最新一页（已按时间升序）。早于该页最早一条的当前消息属于已翻出的
  // 历史页，必须保留；最新窗口里服务端快照没有的用户消息也保留（刚投递、尚未落库）。
  // 其余以服务端为准，避免 revert 后用旧记录把已删消息当 pending 留在界面上。
  const nextIDs = new Set(next.map((message) => message.id))
  const oldest = next[0]
  const pending: SessionMessageInfo[] = []
  const olderHistory: SessionMessageInfo[] = []
  for (const message of current) {
    if (nextIDs.has(message.id)) continue
    if (oldest !== undefined && compareMessages(message, oldest) < 0) {
      olderHistory.push(message)
      continue
    }
    if (message.id.startsWith("local-") || message.type === "user") pending.push(message)
  }
  return [...olderHistory, ...pending, ...next].sort(compareMessages)
}
const isMissingSession = (error: unknown): boolean => {
  if (error instanceof ApiError) {
    const body = error.body
    const tag =
      typeof body === "object" && body !== null && "_tag" in body
        ? String((body as { _tag?: unknown })._tag)
        : ""
    return error.status === 404 && (tag === "SessionNotFoundError" || /Session not found/i.test(error.message))
  }
  return error instanceof Error && /Session not found/i.test(error.message)
}

const friendlyError = (error: unknown, fallback: string): string => {
  if (error instanceof ApiError) {
    const body = error.body
    const tag =
      typeof body === "object" && body !== null && "_tag" in body
        ? String((body as { _tag?: unknown })._tag)
        : ""
    if (isMissingSession(error)) return "这个会话已经不在了，可能已被删除或移动。"
    if (error.status === 404) return "内容不存在，可能已被删除或移动。"
    if (error.status === 409) return "当前回复还在运行，请先停止再操作。"
    if (error.status === 401 || error.status === 403) return "没有权限执行这个操作。"
    if (error.status >= 500) return "本地服务暂时不可用，请稍后再试。"
    if (tag.length > 0 && error.message.length === 0) return fallback
  }
  if (error instanceof Error) {
    const message = error.message.trim()
    if (/Session not found/i.test(message)) return "这个会话已经不在了，可能已被删除或移动。"
    if (/Failed to fetch|NetworkError|ECONNREFUSED|fetch failed/i.test(message)) {
      return "无法连接本地服务，请稍后重试。"
    }
    if (
      message.length > 0 &&
      message.length < 220 &&
      !message.includes("\n") &&
      !/(ses_|aut_|prt_|msg_|err_)/i.test(message)
    ) {
      return message
    }
  }
  return fallback
}


export const Chatbot = (props: ChatbotProps) => {
  const [catalog, setCatalog] = createSignal<Catalog>(emptyCatalog)
  const [selected, setSelected] = createSignal<ModelInfo | null>(null)
  // 配置里的默认模型名（boot.ai.model），用于「最近使用 > 默认配置 > 列表第一个」。
  const [bootModel, setBootModel] = createSignal("")
  const [selectedVariant, setSelectedVariant] = createSignal<string | undefined>(undefined)
  const [modelsOpen, setModelsOpen] = createSignal(false)
  const [projects, setProjects] = createSignal<readonly ProjectChoice[]>([])
  const [workspace, setWorkspace] = createSignal<string | undefined>(undefined)
  const projectLabelFor = (directory: string): string => projectLabel(directory)
  // 侧栏只展示“已收藏”的项目（有名字）。新对话、自动工作区、当前会话都不会
  // 自动进入列表；需要用户显式「加入项目」。
  const [agents, setAgents] = createSignal<readonly AgentChoice[]>([])
  const [selectedProject, setSelectedProject] = createSignal<ProjectChoice | null>(null)
  const sidebarProjects = createMemo(() =>
    projects().filter((project) => project.named === true),
  )
  const [selectedAgent, setSelectedAgent] = createSignal<AgentChoice | null>(null)
  const [jumpVisible, setJumpVisible] = createSignal(false)
  const [projectOpen, setProjectOpen] = createSignal(false)
  const [projectsManagerOpen, setProjectsManagerOpen] = createSignal(false)
  const [activePanel, setActivePanel] = createSignal<SidebarPanel>("chat")
  const [capabilityQuery, setCapabilityQuery] = createSignal("")
  const [agentOpen, setAgentOpen] = createSignal(false)
  const [variantOpen, setVariantOpen] = createSignal(false)
  const [sessionOpen, setSessionOpen] = createSignal(false)
  const [historyDirectory, setHistoryDirectory] = createSignal<string | undefined>(undefined)
  const [recycleOpen, setRecycleOpen] = createSignal(false)
  // 回收站按打开它的历史面板的工作目录隔离；侧栏「最近」入口不带目录，保持全局。
  const [recycleDirectory, setRecycleDirectory] = createSignal<string | undefined>(undefined)
  const [recycleSessions, setRecycleSessions] = createSignal<readonly SessionInfo[]>([])
  const [recycleLoading, setRecycleLoading] = createSignal(false)
  const [settingsOpen, setSettingsOpen] = createSignal(false)
  const [settingsTab, setSettingsTab] = createSignal<
    "mcp" | "skills" | "agents" | "permissions" | "plugins"
  >("mcp")
  const [infoOpen, setInfoOpen] = createSignal(false)
  const [infoMode, setInfoMode] = createSignal<InfoMode>("status")
  const [skillPickerOpen, setSkillPickerOpen] = createSignal(false)
  const [commandPanelOpen, setCommandPanelOpen] = createSignal(false)
  const [commandPanelKind, setCommandPanelKind] = createSignal<CommandPanelKind>("mcp")
  const [childMenuOpen, setChildMenuOpen] = createSignal(false)
  const [titleEditing, setTitleEditing] = createSignal(false)
  const [titleDraft, setTitleDraft] = createSignal("")
  const [session, setSession] = createSignal<SessionInfo | null>(null)
  // 配置页专用会话的快照：进入配置页时保存日常会话，离开时恢复。
  let dailySessionSnapshot: SessionInfo | null = null
  const [messages, setMessages] = createSignal<readonly SessionMessageInfo[]>([])
  // 历史消息分页：首屏拿最新一页，向上滚动或点击顶部按钮按 cursor 继续取更早的一页。
  const [historyPageCursor, setHistoryPageCursor] = createSignal<string | undefined>(undefined)
  const [historyHasMore, setHistoryHasMore] = createSignal(false)
  const [historyLoading, setHistoryLoading] = createSignal(false)
  const [historyError, setHistoryError] = createSignal("")
  const [historyExhausted, setHistoryExhausted] = createSignal(false)
  let historyPagesLoaded = false
  let historyEpoch = 0
  let historyScrollLock = false
  /** 切换会话 / 清空消息时重置分页状态；递增 epoch 使在途的历史请求失效。 */
  const resetMessageHistory = (): void => {
    historyEpoch += 1
    historyPagesLoaded = false
    historyScrollLock = false
    setHistoryPageCursor(undefined)
    setHistoryHasMore(false)
    setHistoryLoading(false)
    setHistoryError("")
    setHistoryExhausted(false)
  }
  // 对齐 TUI：revert boundary 之后的消息在 UI 层隐藏（服务端 message.list 分页返回，按时间升序）。
  const revertBoundary = () => session()?.revert?.messageID
  const visibleMessages = createMemo(() => {
    const boundary = revertBoundary()
    return boundary ? messages().filter((message) => message.id < boundary) : messages()
  })
  const messageCount = createMemo(() => messages().length)
  const [inbox, setInbox] = createSignal<readonly SessionInboxInfo[]>([])
  const [permissions, setPermissions] = createSignal<readonly PermissionRequest[]>([])
  const [forms, setForms] = createSignal<readonly FormInfo[]>([])
  // SDK SSE 失败事件的错误信息，显示在输入框外层（非引导式交互的错误统一在此）。
  const [errorNotice, setErrorNotice] = createSignal("")
  // 吉祥物情感状态：成功/完成是短暂态，由事件触发后定时回落。
  const [mascotFlash, setMascotFlash] = createSignal<"happy" | null>(null)
  const [mascotTip, setMascotTip] = createSignal(0)
  let mascotFlashTimer: number | undefined
  const flashMascot = (mood: "happy"): void => {
    setMascotFlash(mood)
    window.clearTimeout(mascotFlashTimer)
    mascotFlashTimer = window.setTimeout(() => setMascotFlash(null), 2200)
  }
  const [errorOverflow, setErrorOverflow] = createSignal(false)
  const [errorPaused, setErrorPaused] = createSignal(false)
  let errorViewportEl: HTMLDivElement | undefined
  let errorDismissTimer: number | undefined
  const ERROR_DISMISS_MS = 10_000
  const armErrorDismiss = (): void => {
    window.clearTimeout(errorDismissTimer)
    errorDismissTimer = window.setTimeout(() => {
      errorDismissTimer = undefined
      setErrorNotice("")
    }, ERROR_DISMISS_MS)
  }
  createEffect(() => {
    const text = errorNotice()
    const paused = errorPaused()
    queueMicrotask(() => {
      const el = errorViewportEl
      setErrorOverflow(el !== undefined && el.scrollWidth > el.clientWidth + 2)
    })
    window.clearTimeout(errorDismissTimer)
    errorDismissTimer = undefined
    if (text.length > 0 && !paused) armErrorDismiss()
  })
  onCleanup(() => window.clearTimeout(errorDismissTimer))
  const [sending, setSending] = createSignal(false)
  // 对齐 OpenCode TUI：Esc 计数 ≥2 触发中断当前会话；每次按键重新 arm 5 秒，
  // run 结束/会话切换时清零。后台会话 sending 为 false 但状态仍 working，同样可中断。
  const ESC_INTERRUPT_MS = 5000
  const [escCount, setEscCount] = createSignal(0)
  let escTimer: number | undefined
  const resetEsc = () => {
    window.clearTimeout(escTimer)
    escTimer = undefined
    setEscCount(0)
  }
  const [draft, setDraft] = createSignal("")
  const [promptHistory, setPromptHistory] = createSignal<string[]>(readPromptHistory())
  const [drafts, setDrafts] = createSignal<Record<string, string>>(readDrafts())
  const draftKey = (): string => session()?.id ?? NEW_SESSION_KEY
  let draftWriteTimer: number | undefined
  const flushDraft = (): void => {
    if (draftWriteTimer !== undefined) {
      window.clearTimeout(draftWriteTimer)
      draftWriteTimer = undefined
    }
    writeDrafts(drafts())
  }
  /** 按会话键写入草稿缓存：空草稿直接移除键，最近编辑的会话排到末尾便于 100 条上限淘汰。 */
  const saveDraftForKey = (key: string, value: string): void => {
    const next = { ...drafts() }
    delete next[key]
    if (value.length > 0) next[key] = value
    setDrafts(next)
    // Every keystroke used to serialize all drafts into localStorage on the
    // main thread; debounce while typing and flush on leave/close.
    if (draftWriteTimer !== undefined) window.clearTimeout(draftWriteTimer)
    draftWriteTimer = window.setTimeout(() => {
      draftWriteTimer = undefined
      writeDrafts(drafts())
    }, 400)
  }
  const saveDraft = (value: string): void => saveDraftForKey(draftKey(), value)
  /** 修改当前会话草稿并落缓存：所有用户可见的输入变化（指令、提及、历史、Shift+Enter、引用等）统一走这里。 */
  const updateDraft = (value: string | ((current: string) => string)): string => {
    const next = typeof value === "function" ? value(draft()) : value
    setDraft(next)
    saveDraft(next)
    return next
  }
  /** 切会话时从草稿缓存恢复；调用前先用 flushDraft() 把当前会话草稿写盘。 */
  const loadDraft = (key: string): void => {
    setDraft(drafts()[key] ?? "")
  }
  let historyCursor = -1
  const [toastText, setToastText] = createSignal("")
  const [toastClosing, setToastClosing] = createSignal(false)
  const [toastCopied, setToastCopied] = createSignal(false)
  // 文本超宽时启用跑马灯，避免撑破 50vw 的 toast。
  const [toastMarquee, setToastMarquee] = createSignal(false)
  let toastTextEl: HTMLSpanElement | undefined
  const [commands, setCommands] = createSignal<readonly CommandInfo[]>([])
  const [allSessions, setAllSessions] = createSignal<readonly SessionInfo[]>([])
  // 归属规则：config / tasks 目录下的会话只在各自入口可见，不进「最近」。
  const [configRoot, setConfigRoot] = createSignal<string | null>(null)
  const [sessionsLoading, setSessionsLoading] = createSignal(false)
  const [configPanelOpen, setConfigPanelOpen] = createSignal(false)
  const [appVersion, setAppVersion] = createSignal("…")
  const [updateInfo, setUpdateInfo] = createSignal<UpdateInfo | null>(null)
  const [updateOpen, setUpdateOpen] = createSignal(false)

  onMount(() => {
    const refreshUpdate = (): void => {
      void checkForUpdate()
        .then((info) => {
          if (!info) return
          setAppVersion(info.current)
          setUpdateInfo(info)
        })
        .catch(() => undefined)
    }
    void fetchCurrentVersion().then((version) => setAppVersion(version)).catch(() => undefined)
    refreshUpdate()
    // 「无更新」缓存只保留 15 分钟：页面保持打开时定时复检，切回标签页 / 窗口重新聚焦时也复检，
    // 新版本发布后不必等页面重开或缓存过期。
    const timer = window.setInterval(refreshUpdate, UPDATE_RECHECK_INTERVAL)
    const onVisible = (): void => {
      if (document.visibilityState === "visible") refreshUpdate()
    }
    document.addEventListener("visibilitychange", onVisible)
    window.addEventListener("focus", onVisible)
    onCleanup(() => {
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", onVisible)
      window.removeEventListener("focus", onVisible)
    })
  })

  const handleVersionClick = (): void => {
    if (updateInfo()) {
      setUpdateOpen(true)
      return
    }
    void checkForUpdate({ force: true })
      .then((info) => {
        if (info) {
          setAppVersion(info.current)
          setUpdateInfo(info)
          setUpdateOpen(true)
          return
        }
        toast("当前已是最新版本")
      })
      .catch(() => toast("检查更新失败"))
  }
  const [children, setChildren] = createSignal<readonly SessionInfo[]>([])
  const [statusTick, setStatusTick] = createSignal(0)
  // Run clocks are keyed by session id. A single global timestamp made a newly
  // opened session inherit the previous session's elapsed time.
  const [runStarts, setRunStarts] = createSignal<ReadonlyMap<string, number>>(new Map())
  const [clock, setClock] = createSignal(Date.now())
  createEffect(() => {
    props.onSessionChange?.(session())
  })
  createEffect(() => {
    props.onSessionsChange?.(sessions())
  })
  // 浏览器标签页标题：只显示当前会话标题；没有可展示的会话标题时用产品名占位。
  createEffect(() => {
    const sessionTitle = displayableTitle(session()?.title) ?? ""
    document.title = sessionTitle.length > 0 ? sessionTitle : "橙子AI"
  })
  // 输入框状态按会话隔离：草稿在 drafts，附件在 attachmentDrafts。
  const [attachmentDrafts, setAttachmentDrafts] = createSignal<
    Record<string, readonly ComposerAttachment[]>
  >({})
  const attachmentKey = () => session()?.id ?? NEW_SESSION_KEY
  const attachments = (): readonly ComposerAttachment[] =>
    attachmentDrafts()[attachmentKey()] ?? []
  const setAttachments = (next: readonly ComposerAttachment[]) => {
    const key = attachmentKey()
    setAttachmentDrafts((all) => ({ ...all, [key]: next }))
    void saveAttachments(key, next)
  }
  const restoringAttachments = new Set<string>()
  /** 回到某个会话时，从 IndexedDB 恢复该会话的附件（只恢复一次）。 */
  const restoreAttachments = async (key: string): Promise<void> => {
    if (attachmentDrafts()[key] !== undefined || restoringAttachments.has(key)) return
    restoringAttachments.add(key)
    const stored = await loadAttachments(key)
    restoringAttachments.delete(key)
    if (stored.length === 0) return
    setAttachmentDrafts((all) =>
      all[key] === undefined ? { ...all, [key]: stored } : all,
    )
  }
  const [mentionOpen, setMentionOpen] = createSignal(false)
  const [mentionQuery, setMentionQuery] = createSignal("")
  const [mentionFiles, setMentionFiles] = createSignal<readonly MentionItem[]>([])
  const [knownFiles, setKnownFiles] = createSignal<readonly MentionItem[]>([])
  const [skills, setSkills] = createSignal<readonly SkillInfo[]>([])
  const [mentionIndex, setMentionIndex] = createSignal(0)
  const [commandIndex, setCommandIndex] = createSignal(0)
  const [commandDismissed, setCommandDismissed] = createSignal(false)
  const [modelsInitialView, setModelsInitialView] = createSignal<"models" | "manage">("models")
  // 工作区引用卡片：随下一条消息一起发送，发送后清空。
  interface ComposerContextChip {
    readonly id: string
    readonly title: string
    readonly detail: string
    readonly content: string
    readonly kind: "element" | "text"
    readonly fileName: string
    /** 输入框内容里的占位符，与附件 [Image N] / [File N] 同类。 */
    readonly token: string
  }
  const [contextChips, setContextChips] = createSignal<readonly ComposerContextChip[]>([])
  let contextChipsKey: string | undefined
  createEffect(() => {
    const key = session()?.id ?? NEW_SESSION_KEY
    if (key === contextChipsKey) return
    contextChipsKey = key
    setContextChips([])
  })
  const labelContextChips = (
    chips: readonly ComposerContextChip[],
  ): readonly ComposerContextChip[] =>
    chips.map((chip, index) => ({ ...chip, token: `[Quote ${index + 1}]` }))
  const contextChipSummary = (chip: ComposerContextChip): string => {
    const source =
      chip.fileName ||
      chip.detail.split(/[\\/]/).filter(Boolean).pop() ||
      "工作区"
    if (chip.kind === "element") return `元素引用 · ${source}`
    const meta = chip.title && chip.title !== "选中文本" ? ` · ${chip.title}` : ""
    return `文本引用 · ${source}${meta}`
  }
  const insertContextToken = (token: string): void => {
    const element = composerInput
    const insertion =
      element && document.activeElement === element
        ? { start: element.selectionStart, end: element.selectionEnd }
        : { start: draft().length, end: draft().length }
    const text = draft()
    const before = text.slice(0, insertion.start)
    const after = text.slice(insertion.end)
    const lead = before.length > 0 && !/[\s\n]$/.test(before) ? " " : ""
    const trail = after.length > 0 && !/^[\s\n]/.test(after) ? " " : ""
    updateDraft(`${before}${lead}${token}${trail}${after}`)
    const cursor = (before + lead + token).length
    requestAnimationFrame(() => {
      element?.focus()
      element?.setSelectionRange(cursor, cursor)
    })
  }
  const addContextChip = (context: AskContextPayload): void => {
    const current = contextChips()
    const chip: ComposerContextChip = {
      id: crypto.randomUUID(),
      title: context.title,
      detail: context.detail,
      content: context.content,
      kind: context.kind ?? "text",
      fileName:
        context.fileName ??
        context.detail.split(/[\\/]/).filter(Boolean).pop() ??
        "工作区",
      token: "",
    }
    const next = labelContextChips([...current, chip])
    const added = next[next.length - 1]!
    setContextChips(next)
    insertContextToken(added.token)
    queueMicrotask(() => composerInput?.focus())
  }
  const removeContextChip = (id: string): void => {
    const current = contextChips()
    const removed = current.find((chip) => chip.id === id)
    if (!removed) return
    const remaining = labelContextChips(current.filter((chip) => chip.id !== id))
    let text = draft()
    if (removed.token.length > 0) text = text.replace(removed.token, "")
    for (const chip of remaining) {
      const previous = current.find((item) => item.id === chip.id)
      if (previous && previous.token !== chip.token && previous.token.length > 0) {
        text = text.replace(previous.token, chip.token)
      }
    }
    text = text.replace(/[ \t]+\n/g, "\n").trimEnd()
    setContextChips(remaining)
    updateDraft(text)
  }
  const sidebarMedia = window.matchMedia("(max-width: 767px)")
  const initialWorkbenchLocation = workbenchLocationFromURL()
  const initialWorkbenchOpen = initialWorkbenchLocation.open
  // /work 默认收起左侧栏进入工作区模式；带 ?nav=1 时保持展开，三栏并存。
  const [sidebarOpen, setSidebarOpen] = createSignal(
    !sidebarMedia.matches && (!initialWorkbenchOpen || initialWorkbenchLocation.nav),
  )
  const [workbenchOpen, setWorkbenchOpen] = createSignal(initialWorkbenchOpen)
  const [workbenchFullscreen, setWorkbenchFullscreen] = createSignal(false)
  const [agentOpenRequest, setAgentOpenRequest] = createSignal(0)
  // 当前业务场景：由入口决定，不由 URL 推断。所有标题、空态、会话 URL 都从这里派生。
  type Scene = "session" | "task" | "video" | "coding" | "game" | "creative" | "testing" | "app"
  const sceneFromURL = (): Scene =>
    isVideoRoute()
      ? "video"
      : isCodingRoute()
        ? "coding"
        : isGameRoute()
          ? "game"
          : isCreativeRoute()
            ? "creative"
            : isTestingRoute()
              ? "testing"
            : isTasksRoute()
              ? "task"
              : isConfigRoute()
                ? "app"
                : "session"
  const [scene, setScene] = createSignal<Scene>(sceneFromURL())
  /** 顶栏展示用标题：会话有真实标题时优先于场景名；SDK 默认标题不展示。 */
  const sessionDisplayTitle = (): string | undefined => displayableTitle(session()?.title)
  const [fileRequest, setFileRequest] = createSignal<FileRequest | undefined>(undefined)
  // 工作区根只认 URL 的 ?path=：目录即根，文件取父目录；没有 ?path= 时才用会话/项目目录。
  const [workbenchDirectory, setWorkbenchDirectory] = createSignal<string | undefined>(undefined)
  const [urlWorkRoot, setUrlWorkRoot] = createSignal<string | undefined>(undefined)
  const [routeTick, setRouteTick] = createSignal(0)
  /** 绝对路径：POSIX 根（/）或 Windows 盘符（C:\、C:/，含历史的 /C:/ 形式）。 */
  const isAbsolutePath = (value: string): boolean => {
    const clean = stripDriveRoot(value)
    return clean.startsWith("/") || /^[A-Za-z]:[\\/]/.test(clean)
  }
  /** 两条路径是否指向同一位置：分隔符与 Windows 盘符大小写不敏感。 */
  const samePath = (a: string, b: string): boolean => pathKey(a) === pathKey(b)
  /** child 等于 parent 或位于其下（路径比较规则同 samePath）。 */
  const isSameOrInside = (child: string, parent: string): boolean => {
    const c = pathKey(child)
    const p = pathKey(parent).replace(/\/+$/, "")
    return c === p || c.startsWith(`${p}/`)
  }
  /** 父目录：带尾分隔符时取自身（去尾），与旧实现保持一致；否则取上一级。 */
  const parentOf = (value: string): string | undefined =>
    /[\\/]$/.test(value) ? value.replace(/[\\/]+$/, "") || "/" : parentDir(value)
  const routePath = (): string | undefined => {
    routeTick()
    const value = pathQueryFromLocation()
    return value && isAbsolutePath(value) ? resolveWorkspacePath("/", value) : undefined
  }
  /** ?browser=：内置浏览器地址；undefined 表示浏览器关闭。 */
  const browserURL = (): string | undefined => {
    routeTick()
    return workbenchLocationFromURL().browser
  }
  createEffect(() => {
    const target = routePath()
    const base = workspaceDirectory()
    // 已生效的树根：?path= 只是树内选中（点击目录/文件）时保持根不变，
    // 否则选中子目录会把资源管理整体重载到该目录。
    const root = untrack(() => urlWorkRoot()) ?? untrack(() => workbenchDirectory())
    const inside = base !== undefined && target !== undefined && isSameOrInside(target, base)
    const insideRoot = root !== undefined && target !== undefined && isSameOrInside(target, root)
    // URL 定位在当前工作目录内时沿用该根，相对路径才能对上文件树；根外才需要另选根。
    if (!target || inside) {
      setUrlWorkRoot(undefined)
      return
    }
    if (insideRoot) return
    let cancelled = false
    onCleanup(() => {
      cancelled = true
    })
    void api
      .statFile(target)
      .then((info) => {
        if (cancelled) return
        const root = info.type === "directory" ? target : (parentDir(target) ?? target)
        // parentDir 会为正斜杠；Windows 盘符根统一回 canonical 反斜杠，避免路径写法
        // 在「根目录 ↔ 文件」之间来回切换导致工作区反复重载。
        setUrlWorkRoot(resolveWorkspacePath("/", root))
      })
      .catch(() => {
        if (!cancelled) setUrlWorkRoot(undefined)
      })
  })
  // agent 通过 ui.refresh_workspace 或后端事件自动递增它，驱动 Workbench 重新加载数据。
  const [workspaceRefreshNonce, setWorkspaceRefreshNonce] = createSignal(0)
  let workspaceAutoRefreshTimer: number | undefined
  const scheduleWorkspaceAutoRefresh = (): void => {
    if (workspaceAutoRefreshTimer !== undefined) return
    workspaceAutoRefreshTimer = window.setTimeout(() => {
      workspaceAutoRefreshTimer = undefined
      setWorkspaceRefreshNonce((value) => value + 1)
    }, 600)
  }
  const [splitRatio, setSplitRatio] = createSignal(readSplitRatio())
  const [splitResizing, setSplitResizing] = createSignal(false)
  let splitStartX = 0
  let splitStartRatio = 0
  let splitTotal = 0
  let splitMoved = false
  const clampSplit = (value: number): number => Math.min(0.8, Math.max(0.2, value))
  const persistSplitRatio = (value: number): void => {
    try {
      localStorage.setItem(SPLIT_STORAGE_KEY, String(value))
    } catch {
      // Preference persistence is best-effort.
    }
  }
  const startSplit = (event: PointerEvent): void => {
    if (window.matchMedia("(max-width: 900px)").matches) return
    const app = (event.currentTarget as HTMLElement).parentElement
    const main = app?.querySelector<HTMLElement>(".app__main")
    const panel = app?.querySelector<HTMLElement>(".workbench-panel")
    if (!main || !panel) return
    event.preventDefault()
    splitStartX = event.clientX
    splitStartRatio = splitRatio()
    splitTotal = main.getBoundingClientRect().width + panel.getBoundingClientRect().width
    splitMoved = false
    setSplitResizing(true)
    ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  }
  const moveSplit = (event: PointerEvent): void => {
    if (!splitResizing() || splitTotal <= 0) return
    const delta = (event.clientX - splitStartX) / splitTotal
    if (Math.abs(event.clientX - splitStartX) > 2) splitMoved = true
    const min = Math.min(0.45, Math.max(0.2, 320 / splitTotal))
    const max = Math.max(0.55, Math.min(0.8, 1 - 350 / splitTotal))
    setSplitRatio(clampSplit(Math.min(max, Math.max(min, splitStartRatio - delta))))
  }
  const resetSplit = (): void => {
    setSplitRatio(DEFAULT_SPLIT_RATIO)
    try {
      localStorage.removeItem(SPLIT_STORAGE_KEY)
    } catch {
      // Preference persistence is best-effort.
    }
  }
  const endSplit = (event: PointerEvent): void => {
    if (!splitResizing()) return
    setSplitResizing(false)
    if (!splitMoved) resetSplit()
    else persistSplitRatio(splitRatio())
    try {
      ;(event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId)
    } catch {
      // Pointer capture may already be released.
    }
  }
  const nudgeSplit = (event: KeyboardEvent): void => {
    const step = event.shiftKey ? 0.05 : 0.02
    let next = splitRatio()
    if (event.key === "ArrowLeft") next += step
    else if (event.key === "ArrowRight") next -= step
    else if (event.key === "Home") next = 0.7
    else return
    event.preventDefault()
    const value = clampSplit(next)
    setSplitRatio(value)
    persistSplitRatio(value)
  }
  const splitStyle = (): string | undefined =>
    workbenchOpen()
      ? `--split-main:${(1 - splitRatio()) * 100}%;--split-workbench:${splitRatio() * 100}%`
      : undefined

  // 打开工作区前的侧栏状态；URL 直接带 /work 时默认收起侧栏。
  let sidebarBeforeWorkbench = !sidebarMedia.matches
  // 工作区位置（文件树目录 + 预览文件）按项目与会话持久化。
  // 组合键 = 项目 id + 会话 id；无会话的新对话用项目下的固定占位键。
  // Workbench 在 <Show> 卸载后重建，位置只能从 URL hash 恢复，故切换/开合前后
  // 要把位置写入/读回 localStorage，否则回到同一项目与会话时文件树会停在根目录。
  const workbenchKeyOf = (projectID: string | undefined, sessionID: string | undefined): string | undefined => {
    if (!projectID && !sessionID) return undefined
    return `${projectID ?? "__none__"}::${sessionID ?? "__new__"}`
  }
  const currentWorkbenchKey = (): string | undefined =>
    workbenchKeyOf(selectedProject()?.id, session()?.id)
  // 工作区状态完全由 URL 表达（/work + ?path=），不再写入 localStorage。
  // 保留空实现以兼容调用点；切换会话时 URL 决定工作区位置，无需额外恢复。
  const saveWorkbenchFor = (_key: string | undefined): void => {}
  const restoreWorkbenchFor = (_key: string | undefined): void => {}
  /** 依据 URL 同步工作区与左侧栏：打开工作区时收起侧栏（?nav=1 除外），关闭时恢复。 */
  const syncWorkbenchFromLocation = (): void => {
    const location = workbenchLocationFromURL()
    const open = location.open
    if (open === workbenchOpen()) {
      // 已打开时只补同步「?nav=1 → 展开侧栏」，不反向强制收起用户手动打开的侧栏。
      if (open && location.nav && !sidebarOpen()) setSidebarOpen(true)
      return
    }
    if (open) {
      sidebarBeforeWorkbench = location.nav ? true : sidebarOpen()
      setSidebarOpen(location.nav)
    } else {
      setSidebarOpen(sidebarBeforeWorkbench)
    }
    setWorkbenchOpen(open)
  }
  const toggleWorkbench = (): void => {
    if (workbenchOpen()) {
      saveWorkbenchFor(currentWorkbenchKey())
      setWorkbenchFullscreen(false)
      setWorkbenchOpen(false)
      writeWorkbenchHash(false)
      setSidebarOpen(sidebarBeforeWorkbench)
      return
    }
    sidebarBeforeWorkbench = sidebarOpen()
    setSidebarOpen(false)
    setWorkbenchOpen(true)
    writeWorkbenchHash(true)
    restoreWorkbenchFor(currentWorkbenchKey())
  }
  const VIDEO_AGENT: AgentChoice = { id: "视频创作", name: "视频创作", mode: "primary" }

  /** 视频创作：进入场景总览，默认「视频创作」代理，写 /video。与定时任务同构。 */
  const openVideoCenter = (): void => {
    setScene("video")
    const agent = agents().find((item) => item.id === "视频创作") ?? VIDEO_AGENT
    startFreshChat({ panel: "chat", agent, writeURL: () => writeVideoURL(undefined, "replace") })
  }

  const CODING_AGENT: AgentChoice = { id: "全栈开发", name: "全栈开发", mode: "primary" }

  /** 编程开发：进入场景总览，默认「全栈开发」代理，写 /coding。与视频创作同构。 */
  const openCodingCenter = (): void => {
    setScene("coding")
    const agent = agents().find((item) => item.id === "全栈开发") ?? CODING_AGENT
    startFreshChat({ panel: "chat", agent, writeURL: () => writeCodingURL(undefined, "replace") })
  }

  const GAME_AGENT: AgentChoice = { id: "游戏制作", name: "游戏制作", mode: "primary" }

  /** 游戏制作：进入场景总览，默认「游戏制作」代理，写 /game。 */
  const openGameCenter = (): void => {
    setScene("game")
    const agent = agents().find((item) => item.id === "游戏制作") ?? GAME_AGENT
    startFreshChat({ panel: "chat", agent, writeURL: () => writeGameURL(undefined, "replace") })
  }

  const CREATIVE_AGENT: AgentChoice = { id: "创意大师", name: "创意大师", mode: "primary" }

  /** 创意制造：进入场景总览，默认「创意大师」代理，写 /creative。 */
  const openCreativeCenter = (): void => {
    setScene("creative")
    const agent = agents().find((item) => item.id === "创意大师") ?? CREATIVE_AGENT
    startFreshChat({ panel: "chat", agent, writeURL: () => writeCreativeURL(undefined, "replace") })
  }

  const TESTING_AGENT: AgentChoice = { id: "自动化测试", name: "自动化测试", mode: "primary" }

  /** 功能测试：进入场景总览，默认「自动化测试」代理，写 /testing。 */
  const openTestingCenter = (): void => {
    setScene("testing")
    const agent = agents().find((item) => item.id === "自动化测试") ?? TESTING_AGENT
    startFreshChat({ panel: "chat", agent, writeURL: () => writeTestingURL(undefined, "replace") })
  }

  /** 在工作区内置浏览器里打开地址（聊天外链等入口）。 */
  const openBrowser = (url: string): void => {
    if (!/^https?:\/\//i.test(url)) return
    showWorkbench()
    writeWorkbenchState({ open: true, browser: url })
  }

  const showWorkbench = (): void => {
    if (workbenchOpen()) return
    sidebarBeforeWorkbench = sidebarOpen()
    setSidebarOpen(false)
    setWorkbenchOpen(true)
    writeWorkbenchHash(true)
    restoreWorkbenchFor(currentWorkbenchKey())
  }

  // AI 浏览器自动化：轮询当前会话的 AI 浏览器；AI 使用 web.* 时给出不打断当前界面的提示，
  // 不自动抢占工作区/焦点；若该会话已有独立操作窗口，则保持静默由窗口实时显示。
  createEffect(() => {
    const sessionID = session()?.id
    if (!sessionID) return
    let stopped = false
    let lastHandled = Date.now()
    let lastNoticeAt = 0
    const endpoint = `/api/browser/s/${encodeURIComponent(sessionID)}/state`
    const poll = async (): Promise<void> => {
      if (stopped || document.visibilityState !== "visible") return
      try {
        const response = await fetch(endpoint, { headers: { accept: "application/json" } })
        if (!response.ok) return
        const data = (await response.json()) as {
          readonly ready?: boolean
          readonly url?: string
          readonly cursor?: { readonly at?: number }
          readonly actions?: ReadonlyArray<{ readonly at?: number; readonly action?: string }>
        }
        if (data.ready !== true || typeof data.url !== "string" || !/^https?:/i.test(data.url)) return
        let activity = typeof data.cursor?.at === "number" ? data.cursor.at : 0
        for (const action of data.actions ?? []) {
          if (action.action === "control") continue
          if (typeof action.at === "number" && action.at > activity) activity = action.at
        }
        if (activity <= lastHandled) return
        lastHandled = activity
        if (isAgentBrowserWindowAlive(sessionID)) return
        const now = Date.now()
        if (now - lastNoticeAt < 8000) return
        lastNoticeAt = now
        toast("AI 正在独立浏览器中操作网页 · 打开工作区「AI 操作画面」查看，可直接接管或弹出独立窗口")
      } catch {
        // 页面/服务暂时不可达时继续轮询
      }
    }
    void poll()
    const timer = window.setInterval(() => {
      void poll()
    }, 900)
    onCleanup(() => {
      stopped = true
      window.clearInterval(timer)
    })
  })

  /** 定时任务用独立页面，不收右侧重复面板。 */
  const closeWorkbench = (): void => {
    if (!workbenchOpen()) return
    saveWorkbenchFor(currentWorkbenchKey())
    setWorkbenchOpen(false)
    writeWorkbenchHash(false)
    setSidebarOpen(sidebarBeforeWorkbench)
  }

  /** 在右侧工作区打开配置文件或目录。 */
  const openConfigPath = (relative: string): void => {
    void (async () => {
      const { configRoot } = await loadRuntimeInfo()
      if (!configRoot) {
        toast("没有拿到应用配置根目录，请重启应用")
        return
      }
      setWorkbenchDirectory(configRoot)
      setConfigPanelOpen(false)
      showWorkbench()
      if (relative.length > 0) setFileRequest({ path: relative, nonce: Date.now() })
    })()
  }

  /** 把应用配置目录当作工作目录打开：可查看并编辑 agents/skills/plugins/opencode.json。 */
  const openConfigPlugin = (pluginID: string): void => {
    void (async () => {
      const { configRoot } = await loadRuntimeInfo()
      if (!configRoot) {
        toast("没有拿到应用配置根目录，请重启应用")
        return
      }
      setWorkbenchDirectory(`${configRoot}/plugins/${pluginID}`)
      setConfigPanelOpen(false)
      showWorkbench()
    })()
  }

  // Agent-driven UI actions, dispatched from official `rpc.ui-commands.command`
  // SSE events. All calls run through the official RPC/SSE boundary only.
  /** 当前会话/项目的工作目录；工作区必须与它保持一致。 */
  const workspaceDirectory = (): string | undefined =>
    session() ? sessionDirectory(session()!) : selectedProject()?.canonical

  const uiActions: UIActions = {
    // URL 是当前窗口的第一事实源；配置/任务页没有会话路径时退回正在展示的会话。
    // 两侧都存在时必须一致，避免切换会话的过渡期把命令落到旧窗口。
    isCurrentSession: (sessionID) => {
      if (sessionID === undefined) return false
      const routed = sessionFromLocation()
      const active = session()?.id
      if (routed !== undefined) {
        return routed === sessionID && (active === undefined || active === sessionID)
      }
      return active === sessionID
    },
    openWorkbench: (_mode, directory) => {
      // 只打开右侧工作区；左侧主区保持当前 chatbot（与侧栏「工作台」按钮一致）。
      // 传绝对路径时直接以它为工作区根；不传则用当前会话/项目目录。
      const workDir = directory && isAbsolutePath(directory)
        ? resolveWorkspacePath("/", directory)
        : workspaceDirectory()
      if (workDir) {
        setApiDirectory(workDir)
        const project = projects().find((item) => samePath(item.canonical, workDir))
        if (project) setSelectedProject(project)
      }
      setWorkbenchDirectory(workDir)
      showWorkbench()
      if (workDir) {
        writeWorkbenchState({ open: true, path: workDir })
      }
    },
    openFile: (path, directory) => {
      // 只打开右侧工作区并预览文件；左侧保持 chatbot。
      // 目标在当前会话/项目目录内时沿用该根（文件树保留完整相对路径）；
      // 根外才切到目标所在目录，显式传入的 directory 优先。
      const base = workspaceDirectory()
      const explicitDir = directory && isAbsolutePath(directory)
        ? resolveWorkspacePath("/", directory)
        : undefined
      const targetBase = explicitDir ?? base
      const absoluteFile = isAbsolutePath(path)
        ? resolveWorkspacePath("/", path)
        : targetBase
          ? resolveWorkspacePath(targetBase, path)
          : path
      const insideBase = base !== undefined && isSameOrInside(absoluteFile, base)
      const workDir = explicitDir
        ?? (isAbsolutePath(absoluteFile)
          ? insideBase
            ? base
            : (parentOf(absoluteFile) ?? base)
          : base)
      if (workDir) {
        setApiDirectory(workDir)
        const project = projects().find((item) => samePath(item.canonical, workDir))
        if (project) setSelectedProject(project)
      }
      setWorkbenchDirectory(workDir)
      showWorkbench()
      if (isAbsolutePath(absoluteFile)) {
        writeWorkbenchState({ open: true, path: absoluteFile })
      }
      setFileRequest({ path: absoluteFile, nonce: Date.now() })
    },
    openSession: (sessionID) => {
      setActivePanel("chat")
      const match = sessions().find((info) => info.id === sessionID)
      if (match) void openSession(match)
      else
        api
          .sessionInfo(sessionID)
          .then((info) => void openSession(info))
          .catch(() => toast("会话不存在"))
    },
    createProject: (args) => createProjectForAgent(args),
    renameProject: (args) => {
      const directory = args.directory ?? currentWorkDirectory() ?? workspaceDirectory()
      if (directory === undefined) {
        return Promise.resolve({ ok: false, error: "无法确定要重命名的目录" })
      }
      const needle = normalizeDir(directory)
      const project = recentWorkProjects().find((item) => normalizeDir(item.canonical) === needle)
      if (!project) {
        return Promise.resolve({
          ok: false,
          error: `最近项目里没有目录 ${directory}`,
        })
      }
      return renameRecentProject(project, args.name)
        .then(() => ({ ok: true, directory: project.canonical, name: args.name }))
        .catch((error: unknown) => ({
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        }))
    },
    refresh: (target) => refreshForAgent(target),
    refreshWorkspace: () => setWorkspaceRefreshNonce((value) => value + 1),
    // 当前窗口的运行时信息 + 当前站点可读的 Cookie（HttpOnly 的浏览器不暴露给 JS）。
    openURL: (url) => openBrowser(url),
    // 读取内置浏览器当前页面的内容：内置浏览器已改为受管 Chromium（/api/browser/user/*），
    // 通过服务端快照读取，不受 iframe 同源限制；刚打开地址时短暂等待正文出现。
    readPage: async (): Promise<PageContent> => {
      const wait = (ms: number): Promise<void> => new Promise((resolve) => window.setTimeout(resolve, ms))
      const stateResponse = await fetch("/api/browser/user/state", {
        headers: { accept: "application/json" },
      }).catch(() => undefined)
      if (!stateResponse?.ok) return { ok: false, error: "无法连接内置浏览器" }
      const state = (await stateResponse.json().catch(() => ({}))) as {
        readonly ready?: boolean
        readonly url?: string
      }
      if (!state.ready || typeof state.url !== "string" || !/^https?:\/\//i.test(state.url)) {
        return { ok: false, error: "内置浏览器没有打开页面" }
      }
      let lastUrl = state.url
      for (let attempt = 0; attempt < 12; attempt += 1) {
        try {
          const snapshotResponse = await fetch("/api/browser/user/snapshot", {
            headers: { accept: "application/json" },
          })
          if (snapshotResponse.ok) {
            const snapshot = (await snapshotResponse.json()) as {
              readonly ok?: boolean
              readonly url?: string
              readonly title?: string
              readonly text?: string
            }
            lastUrl = typeof snapshot.url === "string" ? snapshot.url : lastUrl
            const text = typeof snapshot.text === "string" ? snapshot.text : ""
            if (snapshot.ok && text.trim().length > 0) {
              const htmlResponse = await fetch("/api/browser/user/evaluate", {
                method: "POST",
                headers: { "content-type": "application/json", accept: "application/json" },
                body: JSON.stringify({ expression: "document.documentElement?.outerHTML ?? ''" }),
              }).catch(() => undefined)
              const htmlPayload = htmlResponse?.ok
                ? ((await htmlResponse.json().catch(() => ({}))) as { readonly value?: unknown })
                : undefined
              return {
                ok: true,
                url: lastUrl,
                title: typeof snapshot.title === "string" ? snapshot.title : "",
                text,
                html: typeof htmlPayload?.value === "string" ? htmlPayload.value : "",
              }
            }
          }
        } catch (error) {
          return { ok: false, url: lastUrl, error: error instanceof Error ? error.message : "读取页面失败" }
        }
        await wait(250)
      }
      return { ok: false, url: lastUrl, error: "页面仍在加载，请稍后再试" }
    },
    getSession: (): Promise<SessionSnapshot> => {
      const decode = (value: string): string => {
        try {
          return decodeURIComponent(value)
        } catch {
          return value
        }
      }
      const cookies = document.cookie
        .split(";")
        .map((item) => item.trim())
        .filter((item) => item.length > 0)
        .map((item) => {
          const index = item.indexOf("=")
          return index < 0
            ? { name: item, value: "" }
            : { name: item.slice(0, index), value: decode(item.slice(index + 1)) }
        })
      const current = session()
      return Promise.resolve({
        ok: true,
        window: {
          tabID: tabID(),
          ...(current ? { sessionID: current.id } : {}),
          url: window.location.href,
          origin: window.location.origin,
          pathname: window.location.pathname,
          search: window.location.search,
          title: document.title,
          width: window.innerWidth,
          height: window.innerHeight,
          devicePixelRatio: window.devicePixelRatio,
          visibility: document.visibilityState,
          focused: document.hasFocus(),
          language: navigator.language,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          userAgent: navigator.userAgent,
          workbenchOpen: workbenchOpen(),
          ...(selectedProject()?.label ? { project: selectedProject()!.label } : {}),
        },
        cookies,
        cookieNote: "只能读取当前站点非 HttpOnly 的 Cookie；HttpOnly 的由浏览器隐藏，需服务端提供。",
      })
    },
  }
  // 空态 MDX 按当前页面从 public/presets 读取；dashboard / tasks / video / coding 共用面板布局。
  const currentPresetKey = (): PresetKey =>
    scene() === "video"
      ? "video"
      : scene() === "coding"
        ? "coding"
        : scene() === "game"
          ? "game"
          : scene() === "creative"
            ? "creative"
            : scene() === "testing"
              ? "testing"
            : scene() === "task"
              ? "task"
              : scene() === "app"
                ? "agents"
                : "session"
  const [presetMdx, setPresetMdx] = createSignal<string | null>(null)
  createEffect(() => {
    const key = currentPresetKey()
    setPresetMdx(null)
    void loadPresetDoc(key).then(setPresetMdx).catch(() => setPresetMdx(null))
  })

  const emptyContent = createMemo(() => {
    const empty = props.empty
    if (empty === undefined) return undefined
    if (typeof empty === "string") {
      if (empty.trim().length === 0) return undefined
      return (
        <div class="empty-state__content message__text">
          <Mdx source={empty} />
        </div>
      )
    }
    return <div class="empty-state__content">{empty}</div>
  })
  onMount(() => {
    const syncSidebar = (event: MediaQueryListEvent) => setSidebarOpen(!event.matches)
    sidebarMedia.addEventListener("change", syncSidebar)
    onCleanup(() => sidebarMedia.removeEventListener("change", syncSidebar))
    // 旧的“隐藏项目”只存在于本机；收藏改为项目名后不再需要。
    try {
      localStorage.removeItem(LEGACY_HIDDEN_PROJECTS_KEY)
    } catch {
      // localStorage may be unavailable; nothing to clean up.
    }
  })
  let toastTimer: number | undefined
  let toastExitTimer: number | undefined
  let toastCopyTimer: number | undefined
  let refreshTimer: number | undefined
  let scrollEl: HTMLDivElement | undefined
  let commandMenuEl: HTMLDivElement | undefined
  let mentionMenuEl: HTMLDivElement | undefined
  let sendTimer: number | undefined
  let composerInput: HTMLTextAreaElement | undefined
  let mentionTimer: number | undefined
  let scrollFrame: number | undefined
  let bounceFrame: number | undefined
  let bounceTimer: number | undefined
  let contentObserver: ResizeObserver | undefined
  let autoScrollTimer: number | undefined
  let autoScrolling = false
  let overscroll = 0
  let bounceVelocity = 0
  let stickToBottom = true
  let jumpingToLatest = false
  let jumpTimer: number | undefined

  // Keep the default four-row height until the draft outgrows it: clear the
  // inline height to measure the rows=4 baseline, then expand to scrollHeight
  // only when the content exceeds that baseline. CSS max-height (12rem) caps
  // the box and switches to internal scrolling for very long drafts.
  const resizeComposerInput = () => {
    const input = composerInput
    if (!input) return
    input.style.height = ""
    const baseline = input.clientHeight
    input.style.height = "auto"
    const contentHeight = input.scrollHeight
    input.style.height = contentHeight > baseline ? `${contentHeight}px` : ""
  }

  // Every draft change (typing, send/clear, session switch, history restore)
  // recalculates the height. A controlled value update can reset scrollTop,
  // so explicitly follow the caret when typing at the end or restoring a draft.
  createEffect(() => {
    draft()
    const input = composerInput
    if (!input) return
    resizeComposerInput()
    requestAnimationFrame(() => {
      const atEnd = input.selectionStart === input.value.length
      if (atEnd || document.activeElement !== input) {
        input.scrollTop = input.scrollHeight
      }
    })
  })

  const scheduleToastDismiss = () => {
    window.clearTimeout(toastTimer)
    window.clearTimeout(toastExitTimer)
    toastTimer = window.setTimeout(() => {
      setToastClosing(true)
      toastExitTimer = window.setTimeout(() => {
        setToastText("")
        setToastClosing(false)
        setToastCopied(false)
        setToastMarquee(false)
      }, 180)
    }, 2400)
  }

  const toast = (message: string) => {
    if (props.onToast) {
      props.onToast(message)
      return
    }
    window.clearTimeout(toastTimer)
    window.clearTimeout(toastExitTimer)
    setToastClosing(false)
    setToastCopied(false)
    setToastMarquee(false)
    setToastText(message)
    // 文本超出 toast 宽度时启用跑马灯；下一帧 DOM 已更新，测量才准确。
    requestAnimationFrame(() => {
      const el = toastTextEl
      if (!el) return
      const overflow = el.scrollWidth - el.clientWidth
      if (overflow > 1) {
        el.style.setProperty("--toast-marquee-distance", `-${overflow + 24}px`)
        el.style.setProperty("--toast-marquee-duration", `${Math.min(18, Math.max(6, overflow / 40))}s`)
        setToastMarquee(true)
      } else {
        setToastMarquee(false)
      }
    })
    scheduleToastDismiss()
  }

  /** 视频创作场景选中/创建目录后只展开默认工作区（资源管理+内容区+终端），不按场景改写目录内容。 */
  const openVideoWorkspace = (directory: string): void => {
    setWorkbenchDirectory(directory)
    sidebarBeforeWorkbench = sidebarOpen()
    setSidebarOpen(false)
    setWorkbenchOpen(true)
    writeWorkbenchHash(true)
  }

  const copyToast = async (): Promise<void> => {
    const message = toastText()
    if (message.length === 0) return
    const copied = () => {
      setToastCopied(true)
      window.clearTimeout(toastCopyTimer)
      toastCopyTimer = window.setTimeout(() => setToastCopied(false), 1400)
    }
    try {
      await navigator.clipboard.writeText(message)
      copied()
    } catch {
      const area = document.createElement("textarea")
      area.value = message
      area.style.position = "fixed"
      area.style.opacity = "0"
      document.body.appendChild(area)
      area.select()
      try {
        if (document.execCommand("copy")) copied()
      } finally {
        area.remove()
      }
    }
  }

  /* 首次进入：等模型与专家就绪，最短 500ms，然后让蒙层散开 */
  const [bootVisible, setBootVisible] = createSignal(true)
  const [bootDone, setBootDone] = createSignal(false)
  const [bootLeaving, setBootLeaving] = createSignal(false)
  const [bootMinElapsed, setBootMinElapsed] = createSignal(false)
  const [bootForce, setBootForce] = createSignal(false)
  const [agentsSettled, setAgentsSettled] = createSignal(false)
  let bootScheduled = false
  let bootFinishTimer: number | undefined
  let bootFadeTimer: number | undefined

  const bootLabel = createMemo(() => {
    if (bootDone()) return "工作台已就绪"
    if (!bootMinElapsed()) return "正在准备你的工作台"
    return "正在载入模型与专家"
  })

  createEffect(() => {
    if (bootScheduled || !bootVisible()) return
    const forced = bootForce()
    const minimumDone = bootMinElapsed()
    const catalogReady = catalog().status !== "loading"
    const agentsReady = agentsSettled()
    if (!forced && !(catalogReady && agentsReady && minimumDone)) return
    bootScheduled = true
    setBootDone(true)
    bootFinishTimer = window.setTimeout(() => {
      setBootLeaving(true)
      bootFadeTimer = window.setTimeout(() => setBootVisible(false), 780)
    }, 340)
  })

  onCleanup(() => {
    window.clearTimeout(bootFinishTimer)
    window.clearTimeout(bootFadeTimer)
  })

  let catalogInFlight: Promise<void> | undefined
  const refreshCatalog = async (): Promise<void> => {
    if (catalogInFlight) return catalogInFlight
    catalogInFlight = (async () => {
      let next = await loadCatalog()
      // A request issued while the embedded host is restarting can come back
      // empty. Retry once, and never replace a good catalog with an empty one.
      if (next.status === "error" || (next.status === "ready" && next.integrations.length === 0)) {
        await new Promise((resolve) => window.setTimeout(resolve, 600))
        next = await loadCatalog()
      }
      if (next.status === "error" && catalog().integrations.length > 0) {
        toast(next.error ?? "模型目录加载失败")
        return
      }
      if (next.status === "ready" && next.integrations.length === 0 && catalog().integrations.length > 0) {
        return
      }
      setCatalog(next)
      const configured = (await loadRuntimeInfo()).aiModel
      setBootModel(configured)
      // 唯一优先级：最近使用 > 默认配置 > 列表第一个。
      setSelected(resolveModelByPriority(next.models, configured, next.defaultModel))
      const saved = readSavedModel()
      if (saved?.variant) {
        const match = next.models.find((model) => matchesModel(model, saved))
        if (match?.variants.some((variant) => variant.id === saved.variant)) {
          setSelectedVariant(saved.variant)
        }
      }
    })().finally(() => {
      catalogInFlight = undefined
    })
    return catalogInFlight
  }

  const openProjectPicker = (): void => {
    if (isPresetPanel(activePanel())) return
    setProjectOpen(true)
  }

  const openAgentPicker = (): void => {
    if (isPresetPanel(activePanel()) && !isConfigSection(activePanel())) return
    setAgentOpen(true)
  }

  const summonAgent = (agentID: string): void => {
    if (isPresetPanel(activePanel())) return
    const agent = agents().find((entry) => entry.id === agentID)
    if (!agent) {
      toast("这个专家已经不在了")
      void refreshAgents()
      return
    }
    setSelectedAgent(agent)
    savePreference(AGENT_STORAGE_KEY, agent.id)
    setActivePanel("chat")
    newSession()
  }

  const variantItems = (): ChoiceItem[] => [
    { id: DEFAULT_VARIANT, label: "default" },
    ...(selected()?.variants ?? []).map((variant) => ({
      id: variant.id,
      label: variant.id,
    })),
  ]

  const sessionItems = (): ChoiceItem[] =>
    sessions().map((info) => ({
      id: info.id,
      label: info.title ?? "未命名会话",
      detail: [sessionTimeLabel(info.time.updated), info.agent].filter(Boolean).join(" · "),
    }))

  /**
   * 工具调用被中断后，question 创建的 form 会永久 pending（后端不会自动回收）。
   * 判断依据：form.metadata.tool 关联一个 message+tool；若该 tool 已不在 running/
   * streaming（中断→error，或结束→completed），说明没人会再回答它，是孤儿，自动忽略。
   * 跨进程/多窗口下各自独立判断，不依赖 SSE 事件广播即可收敛。
   */
  const ORPHAN_FORM_GRACE_MS = 60_000
  const formFirstSeen = new Map<string, number>()
  const orphanCleanupInFlight = new Set<string>()

  const isOrphanForm = (
    form: FormInfo,
    messages: readonly SessionMessageInfo[],
  ): boolean => {
    const toolRef = form.metadata?.["tool"]
    if (!toolRef || typeof toolRef !== "object") return false
    const rec = toolRef as Record<string, unknown>
    const messageID = typeof rec["messageID"] === "string" ? rec["messageID"] : undefined
    const toolID = typeof rec["id"] === "string" ? rec["id"] : undefined
    if (!messageID || !toolID) return false
    const owner = messages.find((message) => message.id === messageID)
    if (!owner || owner.type !== "assistant") return true
    const tool = owner.content.find(
      (part) => part.type === "tool" && part.id === toolID,
    )
    if (!tool || tool.type !== "tool") return true
    const status = tool.state.status
    // 仍在等待回答时是 running/streaming；error=completed 说明调用已结束/中断。
    return status !== "running" && status !== "streaming"
  }

  const sweepOrphanForms = (
    sessionID: string,
    forms: readonly FormInfo[],
    messages: readonly SessionMessageInfo[],
  ): void => {
    const now = Date.now()
    const live = new Set(forms.map((form) => form.id))
    for (const key of formFirstSeen.keys()) {
      if (!live.has(key)) formFirstSeen.delete(key)
    }
    for (const form of forms) {
      if (!formFirstSeen.has(form.id)) formFirstSeen.set(form.id, now)
      if (now - (formFirstSeen.get(form.id) ?? now) < ORPHAN_FORM_GRACE_MS) continue
      if (orphanCleanupInFlight.has(form.id)) continue
      if (!isOrphanForm(form, messages)) continue
      orphanCleanupInFlight.add(form.id)
      void api
        .cancelForm(sessionID, form.id, "发起该问题的工具已中断，自动忽略。")
        .catch(() => undefined)
        .finally(() => {
          orphanCleanupInFlight.delete(form.id)
          formFirstSeen.delete(form.id)
          void refreshSession(sessionID)
        })
    }
  }

  const refreshSession = async (sessionID?: string) => {
    const id = sessionID ?? session()?.id
    if (!id) return
    const [nextMessages, nextPermissions, nextForms] = await Promise.all([
      api.messages(id, { limit: MESSAGE_PAGE_SIZE, order: "desc" }),
      api.permissions(id).catch(() => []),
      api.forms(id).catch(() => []),
    ])
    if (session()?.id !== id) return
    // 流式期间消息由 SSE delta 增量维护；此时用服务端快照全量替换会让文字
    // 在气泡里跳动/回退（快照与 delta 的 part 顺序/时机不一致）。run 结束后
    // finishRun 会把 sending 置回 false，scheduleRefresh 再拉一次权威快照收敛。
    if (!(sending() && id === session()?.id)) {
      setMessages((current) =>
        mergeMessages(
          current,
          [...nextMessages.data].sort(compareMessages),
        ),
      )
    }
    // 只取一页时记录更早历史的入口；已经翻过历史页后保留当前游标，避免退回
    // 最新页后重复从第一页重新翻。cursor.next 在末页也会返回，是否还有更早
    // 一页以本页是否满页判断（不满一页即已到头，避免对短会话显示多余按钮）。
    if (!historyPagesLoaded) {
      const next = nextMessages.cursor?.next ?? undefined
      const hasMore = next !== undefined && nextMessages.data.length >= MESSAGE_PAGE_SIZE
      setHistoryPageCursor(next)
      setHistoryHasMore(hasMore)
      if (!hasMore) setHistoryExhausted(false)
    }
    setPermissions(nextPermissions)
    setForms(nextForms)
    if (nextPermissions.length > 0 || nextForms.length > 0) markSessionAsking(id)
    else clearSessionAsking(id)
    // 中断遗留的 form 由各窗口独立清理，不依赖跨进程的 SSE 事件广播。
    sweepOrphanForms(id, nextForms, nextMessages.data)
  }

  const scheduleRefresh = () => {
    window.clearTimeout(refreshTimer)
    refreshTimer = window.setTimeout(() => void refreshSession(), 180)
  }

  const refreshInbox = async (sessionID?: string) => {
    const id = sessionID ?? session()?.id
    if (!id) return
    try {
      setInbox(await api.inbox(id))
    } catch {
      setInbox([])
    }
  }

  let sessionsTimer: number | undefined
  let childrenTimer: number | undefined
  const refreshChildren = async (): Promise<void> => {
    const current = session()
    if (!current || current.parentID !== undefined) {
      setChildren([])
      return
    }
    try {
      const list = await api.sessions({ parentID: current.id, limit: 50, archived: false })
      for (const child of list) rememberChildSession(current.id, child.id)
      setChildren(list)
      reconcileSessionStatuses(list.map((item) => ({ id: item.id, time: item.time })))
    } catch {
      setChildren([])
    }
  }
  const loadSessions = async (): Promise<readonly SessionInfo[]> => {
    setSessionsLoading(true)
    try {
      // 一次全局查询即可覆盖所有项目；按项目逐个拉取会产生请求风暴。
      const all = await api.sessions({ order: "desc", limit: 100, archived: false })
      for (const info of all) {
        if (info.parentID !== undefined) rememberChildSession(info.parentID, info.id)
      }
      const list = all
        .filter((info) => info.parentID === undefined)
        .sort((left, right) => (right.time.updated ?? 0) - (left.time.updated ?? 0))
      setAllSessions(list)
      reconcileSessionStatuses(all.map((item) => ({ id: item.id, time: item.time })))
      // Child sessions are not in the recent list; refresh them alongside the
      // parent so a newly spawned subagent shows up in the topbar switcher.
      const current = session()
      if (current && current.parentID === undefined) {
        window.clearTimeout(childrenTimer)
        childrenTimer = window.setTimeout(() => void refreshChildren(), 300)
      }
      return list
    } finally {
      setSessionsLoading(false)
    }
  }

  const refreshSessions = async (): Promise<void> => {
    try {
      await loadSessions()
    } catch {
      // Keep the previous list; the next session event will retry.
    }
  }

  const refreshRecycleBin = async (): Promise<void> => {
    setRecycleLoading(true)
    try {
      const all = await api.sessions({ order: "desc", limit: 100, archived: true })
      const directory = recycleDirectory()
      setRecycleSessions(
        all
          .filter((info) => info.parentID === undefined)
          .filter((info) => (directory ? sessionDirectory(info) === directory : true))
          .sort((left, right) => (right.time.updated ?? 0) - (left.time.updated ?? 0)),
      )
    } catch {
      setRecycleSessions([])
    } finally {
      setRecycleLoading(false)
    }
  }

  const openRecycleBin = (directory?: string): void => {
    setRecycleDirectory(directory)
    setRecycleOpen(true)
    void refreshRecycleBin()
  }

  const scheduleSessionsRefresh = () => {
    // 节流而非防抖：流式期间 `session.updated` 持续到来，防抖会一直顺延，
    // 导致最近项目名称 / 会话标题直到整轮结束才刷新。这里保证执行中最多每 2s 刷新一次。
    if (sessionsTimer !== undefined) return
    sessionsTimer = window.setTimeout(() => {
      sessionsTimer = undefined
      void refreshSessions()
    }, sending() ? 1500 : 400)
  }

  const refreshAgents = async (): Promise<void> => {
    try {
      let list = await api.agents()
      // 冷 Location 首次查询可能返回空列表，SDK 随后会加载项目级配置。
      if (list.length === 0) {
        await new Promise((resolve) => setTimeout(resolve, 250))
        list = await api.agents()
      }
      // 只列项目配置的专家；SDK 内置（general/explore/compaction/title/summary）
      // 不出现在选择器里（build/plan 已放出）。hidden 的专家不显示但 SDK 仍可使用。
      const visible = list.filter(
        (agent) => !agent.hidden && !SDK_BUILTIN_AGENTS.has(agent.id),
      )
      const mapped = visible
        .map((agent) => ({
          id: agent.id,
          name: agent.name,
          ...(agent.description ? { description: agent.description } : {}),
          mode: agent.mode,
        }))
        .sort(
          (left, right) =>
            agentRank(left.mode) - agentRank(right.mode) ||
            left.name.localeCompare(right.name, "zh-CN"),
        )
      setAgents(mapped)
      const primary = mapped.filter(
        (agent) => agent.mode === "primary" || agent.mode === "all",
      )
      const current = selectedAgent()
      // 默认专家：优先用 boot.ai.agent 匹配，否则列表第一个 primary，不写死。
      if (!current || !mapped.some((agent) => agent.id === current.id)) {
        const bootAgent = (await loadRuntimeInfo()).aiAgent
        const fallback =
          (bootAgent ? mapped.find((agent) => agent.id === bootAgent) : undefined) ??
          primary[0] ??
          mapped[0]
        if (fallback) {
          setSelectedAgent(fallback)
          savePreference(AGENT_STORAGE_KEY, fallback.id)
        }
      }
    } catch {
      toast("专家列表加载失败")
    } finally {
      setAgentsSettled(true)
    }
  }

  const refreshSkills = async (): Promise<void> => {
    try {
      let list = await api.skills()
      // 冷 Location 首次查询可能只返回 SDK 内置技能，再取一次项目级技能。
      if (!list.some((skill) => !String(skill.path ?? "").startsWith("skill://"))) {
        await new Promise((resolve) => setTimeout(resolve, 250))
        list = await api.skills()
      }
      setSkills(list)
    } catch {
      setSkills([])
    }
  }

  const refreshCommands = async (): Promise<void> => {
    try {
      setCommands(await api.commands())
    } catch {
      // Keep the previous command list.
    }
  }

  let reloadedDirectory: string | undefined
  /**
   * 切换/创建项目后重载该项目生效的配置：专家、技能、命令、模型目录。
   * 同一目录默认跳过；/reload 用 force 强制刷新。
   */
  const reloadProjectConfig = async (
    directory: string | undefined,
    force = false,
  ): Promise<void> => {
    if (!force && directory === reloadedDirectory) return
    reloadedDirectory = directory
    await Promise.allSettled([
      refreshCatalog(),
      refreshCommands(),
      refreshAgents(),
      refreshSkills(),
    ])
  }

  const loadProjects = async (): Promise<readonly ProjectChoice[]> => {
    const list = await api.projects()
    const mapped = list.map((project) => ({
      id: project.id,
      canonical: project.canonical,
      label: project.name ?? projectLabelFor(project.canonical),
      named: typeof project.name === "string" && project.name.trim().length > 0,
      created: project.time.created,
      updated: project.time.updated,
      ...(project.vcs === undefined ? {} : { vcs: project.vcs }),
    }))
    // 按 canonical 去重，保留最近活跃/更新的一条，避免侧栏出现两个同名项目。
    const byCanonical = new Map<string, (typeof mapped)[number]>()
    for (const project of mapped) {
      const previous = byCanonical.get(project.canonical)
      if (!previous) {
        byCanonical.set(project.canonical, project)
        continue
      }
      // 同一目录可能有多个历史 project id；已命名的（已收藏）优先保留，
      // 否则保留最近更新的一条。
      if (project.named !== previous.named) {
        if (project.named) byCanonical.set(project.canonical, project)
        continue
      }
      if ((project.updated ?? 0) > (previous.updated ?? 0)) {
        byCanonical.set(project.canonical, project)
      }
    }
    const unique = [...byCanonical.values()]
    setProjects(unique)
    // 会话活跃时，选中的项目必须严格等于会话的工作目录，不能被偏好恢复
    // 覆盖。目录不属于任何已注册项目时（例如自动工作区子目录），也要用
    // 一个本地占位项目显示真实目录，绝不能继续显示上一个项目。
    const current = session()
    if (current) {
      const directory = sessionDirectory(current)
      if (directory) {
        const match = unique.find((item) => item.canonical === directory)
        setSelectedProject(
          match ?? {
            id: `local:${directory}`,
            canonical: directory,
            label: projectLabelFor(directory),
            created: current.time?.created ?? Date.now(),
            updated: current.time?.updated ?? Date.now(),
          },
        )
        return unique
      }
    }
    // 刷新恢复：没有会话时从偏好还原用户显式选择的项目。工作区根目录必须等于
    // 显式选择的项目，不能退回应用数据根（projects）或上一个会话的目录。
    // 会话活跃时上面已按会话目录收敛并 return，不会被这里覆盖。
    const savedID = readPreference(PROJECT_STORAGE_KEY)
    const savedMatch = savedID
      ? unique.find((project) => project.id === savedID || project.canonical === savedID)
      : undefined
    // 本地选择的目录不是注册项目，偏好里存的是路径：用路径重建本地占位项目，
    // 刷新后仍显示同一工作区根目录。
    const localFromPath =
      !savedMatch && savedID != null && isAbsolutePath(savedID)
        ? {
            id: `local:${savedID}`,
            canonical: resolveWorkspacePath("/", savedID),
            label: projectLabelFor(savedID),
            created: Date.now(),
            updated: Date.now(),
          }
        : undefined
    const preferred = selectedProject() ?? savedMatch ?? localFromPath
    if (!preferred) return unique
    // global 是 SDK 的隐式项目，可能指向历史目录（例如 prototype），
    // 不能用它的 id 去匹配真实项目。
    const match =
      unique.find((project) => project.canonical === preferred.canonical) ??
      (preferred.id === "global"
        ? undefined
        : unique.find((project) => project.id === preferred.id))
    if (match) setSelectedProject(match)
    return unique
  }

  const refreshProjects = async (): Promise<void> => {
    try {
      await loadProjects()
    } catch {
      toast("工作目录加载失败")
    }
  }

  /** Server-driven refresh (`ui.refresh`). Returns counts instead of toasting. */
  const refreshForAgent = async (target: RefreshTarget): Promise<RefreshResult> => {
    const result: RefreshResult = { ok: true }
    try {
      if (target !== "sessions") {
        const list = await loadProjects()
        result.projects = list.filter((project) => project.named === true).length
      }
      if (target !== "projects") {
        const list = await loadSessions()
        result.sessions = list.length
      }
      return result
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      }
    }
  }

  const sessionDirectory = (info: SessionInfo): string | undefined => {
    if (info.location?.directory) return info.location.directory
    // SDK 的 global 项目目录可能指向历史目录（例如 prototype），不能拿来当
    // 当前项目。没有 location 时退回应用工作区根目录。
    if (info.projectID === "global") return workspace()
    return projects().find((project) => project.id === info.projectID)?.canonical
  }

  /** 归属规则派生：最近列表排除配置目录会话。 */
  const sessions = createMemo(() =>
    allSessions().filter((info) => {
      const directory = sessionDirectory(info)
      return directory !== configRoot()
    }),
  )
  /** 配置入口的历史数据源：只含配置目录会话。 */
  const configSessions = createMemo(() =>
    allSessions().filter((info) => {
      const root = configRoot()
      return root !== null && sessionDirectory(info) === root
    }),
  )

  const SCENE_KEYS: readonly Scene[] = ["session", "task", "video", "coding", "game", "creative", "testing", "app"]
  /** 会话的场景标记落在 metadata.scene，缺失或非法时回退到普通对话。 */
  const sceneOfSession = (info: SessionInfo): Scene => {
    const raw = (info.metadata as Record<string, unknown> | undefined)?.scene
    return SCENE_KEYS.find((item) => item === raw) ?? "session"
  }

  /** 目录规范化：去掉末尾斜杠并统一分隔符，避免服务端与项目接口的路径表示差异。 */
  const normalizeDir = (value: string): string =>
    value.replace(/[\\/]+$/, "").replace(/\\/g, "/").toLowerCase()

  /** 每个物理工作目录一条；显示名与隐藏标记存该目录最新会话的 metadata。 */
  const recentWorkProjects = createMemo<readonly RecentWorkProject[]>(() => {
    // 项目下有会话在运行/待确认时显示呼吸徽标；读 statusTick 让状态变化驱动重算。
    statusTick()
    const byDirectory = new Map<string, SessionInfo>()
    const statusByDirectory = new Map<string, SessionStatus>()
    // 自定义名称按目录持久：新建会话没有 workLabel，不能因此把名称重置回路径。
    const labelByDirectory = new Map<string, { label: string; updated: number }>()
    for (const info of sessions()) {
      const directory = sessionDirectory(info)
      if (directory === undefined) continue
      const current = byDirectory.get(directory)
      if (current === undefined || (info.time.updated ?? 0) > (current.time.updated ?? 0)) {
        byDirectory.set(directory, info)
      }
      const workLabel = (info.metadata as Record<string, unknown> | undefined)?.workLabel
      if (typeof workLabel === "string" && workLabel.trim().length > 0) {
        const key = normalizeDir(directory)
        const saved = labelByDirectory.get(key)
        const updated = info.time.updated ?? info.time.created
        if (saved === undefined || updated > saved.updated) {
          labelByDirectory.set(key, { label: workLabel, updated })
        }
      }
      // asking 优先于 working：项目任一条会话有状态即显示，取最紧急的。
      const status = sessionStatusOf(info.id)
      if (status !== null) {
        const key = normalizeDir(directory)
        const prev = statusByDirectory.get(key)
        if (prev !== "asking") statusByDirectory.set(key, status)
      }
    }
    return [...byDirectory.entries()]
      .filter(([, info]) => (info.metadata as Record<string, unknown> | undefined)?.workHidden !== true)
      .map(([directory, info]) => {
        const baseLabel = projectLabelFor(directory)
        // 8 位 hash 目录名视为未命名项目：用该目录最新会话的标题代替，随标题自动更新。
        const autoLabel =
          GENERATED_DIR_NAME.test(baseLabel)
            ? displayableTitle(info.title) ?? baseLabel
            : baseLabel
        const label = labelByDirectory.get(normalizeDir(directory))?.label ?? autoLabel
        return {
          id: info.projectID,
          canonical: directory,
          label,
          status: statusByDirectory.get(normalizeDir(directory)) ?? null,
          created: info.time.created,
          updated: info.time.updated ?? info.time.created,
        }
      })
      .sort((left, right) => right.updated - left.updated)
  })

  /**
   * 后台 shell 跑在会话回合之外，`session.status` 早已是 idle。
   * 页面刷新或 SSE 断线后，用服务端 shell 快照补齐“运行中”状态。
   */
  const syncShellStatus = async (directory: string | undefined): Promise<void> => {
    if (directory === undefined) return
    try {
      const [list, shells] = await Promise.all([
        api.sessions({ directory, order: "desc", limit: 500 }).catch(() => [] as readonly SessionInfo[]),
        api.shells(directory),
      ])
      syncBackgroundShells(list.map((item) => item.id), shells)
    } catch {
      // 状态是尽力而为，失败不阻塞会话打开
    }
  }

  /** 会话 URL 按入口场景：最近入口 /session/{id}，任务页内 /tasks/{id}，视频 /video/{id}。 */
  const writeSessionURLForRoute = (
    sessionID: string | undefined,
    mode: "push" | "replace" = "push",
  ): void => {
    if (scene() === "video") writeVideoURL(sessionID, mode)
    else if (scene() === "coding") writeCodingURL(sessionID, mode)
    else if (scene() === "game") writeGameURL(sessionID, mode)
    else if (scene() === "creative") writeCreativeURL(sessionID, mode)
    else if (scene() === "testing") writeTestingURL(sessionID, mode)
    else if (scene() === "task") writeTasksURL(sessionID, mode)
    else if (scene() === "app") writeConfigURL(
      isConfigSection(activePanel()) ? activePanel() as ConfigSection : "agents",
      sessionID,
      mode,
    )
    else writeSessionURL(sessionID, mode)
  }

  const openSession = async (info: SessionInfo, options?: { readonly writeURL?: boolean }) => {
    const previousSessionID = session()?.id
    const previousWorkbenchKey = currentWorkbenchKey()
    const switching = previousSessionID !== info.id
    if (switching) {
      flushDraft()
      saveWorkbenchFor(previousWorkbenchKey)
    }
    setConfigPanelOpen(false)
    // URL/session switch must not carry a previously open picker into the next chat.
    setMentionOpen(false)
    setMentionQuery("")
    setMentionFiles([])
    setMentionIndex(0)
    setCommandDismissed(false)
    setModelsOpen(false)
    setAgentOpen(false)
    setProjectOpen(false)
    setVariantOpen(false)
    clearSessionUnread(info.id)
    if (options?.writeURL !== false) writeSessionURLForRoute(info.id)
    if (info.parentID !== undefined) rememberChildSession(info.parentID, info.id)
    const directory = sessionDirectory(info)
    if (directory) {
      setApiDirectory(directory)
      // 项目级配置跟随会话目录加载；加载项目即重载专家/技能/命令/模型。
      await reloadProjectConfig(directory)
      const project = projects().find((item) => item.canonical === directory)
      const context: ProjectChoice =
        project ?? {
          id: info.projectID,
          canonical: directory,
          label: projectLabelFor(directory),
          created: info.time.created,
          updated: info.time.updated,
        }
      setSelectedProject(context)
      savePreference(PROJECT_STORAGE_KEY, context.id)
    }
    stickToBottom = true
    setJumpVisible(false)
    if (switching) {
      // 刷新带 ?path= 时保留 URL 派生的工作区目录（不覆盖成会话项目根）；
      // 点侧栏入口已由 enterSidebar 清掉 path，此处让工作区回到默认目录。
      if (!pathQueryFromLocation()) setWorkbenchDirectory(undefined)
      setFileRequest(undefined)
    }
    setSession(info)
    if (switching && workbenchOpen()) {
      restoreWorkbenchFor(workbenchKeyOf(selectedProject()?.id, info.id))
    }
    resetEsc()
    setMessages([])
    resetMessageHistory()
    void restoreAttachments(info.id)
    setPermissions([])
    setForms([])
    setSending(false)
    loadDraft(info.id)
    if (info.agent) {
      const agent = agents().find((item) => item.id === info.agent)
      setSelectedAgent(agent ?? defaultAgent() ?? null)
    } else {
      setSelectedAgent(defaultAgent() ?? null)
    }
    if (info.model) {
      const match = catalog().models.find(
        (model) =>
          model.providerID === info.model!.providerID &&
          (model.modelID ?? model.id) === info.model!.id,
      )
      if (match) {
        setSelected(match)
        setSelectedVariant(info.model.variant)
        saveModel(match, info.model.variant)
      }
    }
    try {
      await refreshSession(info.id)
      void refreshInbox(info.id)
      void syncShellStatus(directory)
      const busy = (info.time.busy ?? 0) > (info.time.idle ?? 0)
      setSending(busy)
    } catch (error) {
      if (isMissingSession(error)) {
        setAllSessions((list) => list.filter((item) => item.id !== info.id))
        newSession()
        toast("这个会话已经不在了，可能已被删除。")
        void refreshSessions()
        return
      }
      toast(friendlyError(error, "会话加载失败"))
    }
  }

  const CONFIG_AGENT_CHOICE: AgentChoice = { id: CONFIG_AGENT, name: CONFIG_AGENT, mode: "primary" }

  /** 能力中心统一暴露四类配置；入口合并后不再按两组拆分标签。 */
  const configTabs = (
    _section: ConfigSection,
  ): readonly { readonly section: ConfigSection; readonly label: string }[] => [
    { section: "agents", label: "专家" },
    { section: "skills", label: "技能" },
    { section: "plugins", label: "插件" },
    { section: "mcps", label: "连接器" },
  ]

  /** 同组 tab 切换：只换管理面板与 URL，不新建会话。 */
  const switchConfigSection = (section: ConfigSection): void => {
    if (activePanel() === section) return
    setCapabilityQuery("")
    setActivePanel(section)
    writeConfigURL(section, session()?.id)
  }

  const configTabIndex = (): number => {
    const section = activePanel()
    if (!isConfigSection(section)) return 0
    return Math.max(0, configTabs(section).findIndex((tab) => tab.section === section))
  }

  const toggleConfigPanel = (): void => {
    if (configPanelOpen()) {
      setConfigPanelOpen(false)
      return
    }
    closeWorkbench()
    setConfigPanelOpen(true)
  }

  /** 配置页空白态：只保留预设（目录/专家/面板），不建会话，发消息时才建。 */
  const resetToConfigPreset = (section: ConfigSection, root: string | null): void => {
    const agent = agents().find((item) => item.id === CONFIG_AGENT) ?? CONFIG_AGENT_CHOICE
    if (root) {
      startFreshChat({
        panel: section,
        agent,
        directory: root,
        writeURL: () => writeConfigURL(section),
      })
      return
    }
    startFreshChat({ panel: section, agent, writeURL: () => writeConfigURL(section) })
  }

  /** 进入应用中心（与定时任务同构）：设置预设，会话按落地目录恢复；工作区开合由 /work 决定。 */
  const enterConfig = async (section: ConfigSection = "agents"): Promise<void> => {
    setScene("app")
    const current = session()
    if (current && current.agent !== CONFIG_AGENT) dailySessionSnapshot = current
    setConfigPanelOpen(false)
    setCapabilityQuery("")
    setSelectedProject(null)
    setSelectedAgent(agents().find((item) => item.id === CONFIG_AGENT) ?? CONFIG_AGENT_CHOICE)
    let root = configRoot()
    if (!root) {
      try {
        root = (await loadRuntimeInfo()).configRoot
      } catch {
        root = null
      }
    }
    if (!root) {
      toast("没有拿到应用配置根目录，请重启应用")
      return
    }
    setApiDirectory(root)
    // 入口只做预设，不替用户选会话：既不创建，也不自动加载最近一条。
    // 会话由落地路径 / 用户的显式操作（历史面板、发消息）决定。
    resetToConfigPreset(section, root)
  }

  /** 离开配置页：恢复进入前的日常会话。 */
  const leaveConfig = (): void => {
    const daily = dailySessionSnapshot
    dailySessionSnapshot = null
    flushDraft()
    setDraft("")
    if (daily) void openSession(daily)
    else newSession()
  }

  // 默认 agent：列表第一个 primary（接口顺序 + refreshAgents 排序保证默认在前），不写死。
  const defaultAgent = (): AgentChoice | undefined =>
    agents().find((item) => item.mode === "primary" || item.mode === "all") ?? agents()[0]

  const TASK_AGENT: AgentChoice = { id: "任务管理", name: "任务管理", mode: "primary" }

  /** 定时任务：进入跨项目任务总览，输入区沿用「任务管理」代理与当前项目目录。 */
  const openTaskCenter = (): void => {
    setScene("task")
    const agent = agents().find((item) => item.id === "任务管理") ?? TASK_AGENT
    startFreshChat({ panel: "task", agent, writeURL: () => writeTasksURL(undefined, "replace") })
  }

  const applyTaskPrompt = (prompt: string): void => {
    updateDraft(prompt)
    queueMicrotask(() => composerInput?.focus())
  }

  /** 空态 MDX 用的引导卡片：点击只填充输入框，不自动发送。 */
  interface PresetCardProps {
    readonly title: string
    readonly prompt: string
    readonly children?: unknown
  }
  const presetComponents = {
    PromptCard: (props: PresetCardProps) => (
      <button type="button" class="preset-card" onClick={() => applyTaskPrompt(props.prompt)}>
        <strong>{props.title}</strong>
        <span>{props.children as JSX.Element}</span>
      </button>
    ),
  }

  const openTaskRun = async (task: AutomationInfo): Promise<void> => {
    if (task.runCount <= 0 || task.action.to?.subagent === undefined) {
      toast("这个任务还没有独立运行记录")
      return
    }
    const runID = `ses_${task.id}_${task.runCount}`
    try {
      const info = await api.sessionInfo(runID)
      setActivePanel("chat")
      await openSession(info)
    } catch (error) {
      toast(friendlyError(error, "运行记录暂时不可用"))
    }
  }

  const historySessions = createMemo(() => {
    const directory = historyDirectory()
    // 数据源按历史面板的工作目录决定，不依赖当前 activePanel：
    // 删除当前配置会话会切回 chat，但历史面板仍应继续列出 config 目录会话。
    // 没有明确工作目录就没有历史根，不返回跨项目的全部会话。
    if (!directory) return []
    const source = directory === configRoot() ? configSessions() : sessions()
    return source.filter((info) => sessionDirectory(info) === directory)
  })

  const openHistory = (directory?: string) => {
    setHistoryDirectory(directory)
    setSessionOpen(true)
    void refreshSessions()
  }

  /** 历史会话必须有明确工作目录：不选项目、没有会话时没有「根」可看。 */
  const openCurrentHistory = (): void => {
    const directory = currentWorkDirectory()
    if (directory === undefined) return
    openHistory(directory)
  }

  /** 历史里打开配置会话时，保持 /{section}/* 路由，不跳到裸 session URL。 */
  const openSessionFromHistory = (info: SessionInfo): void => {
    const directory = historyDirectory()
    if (directory !== undefined && directory === configRoot()) {
      const section: ConfigSection = isConfigSection(activePanel())
        ? (activePanel() as ConfigSection)
        : "agents"
      void openSession(info, { writeURL: false }).then(() => writeConfigURL(section))
      return
    }
    void openSession(info)
  }

  /**
   * 对齐 TUI 的 rewind：只 stage 不 commit（消息从界面隐藏但没真删），下次发送
   * prompt 时服务端自动 commit。这样 /redo 用 clear 能真正恢复被回退的消息。
   * stage 忙会话会 409，所以先 interrupt + wait 等执行 settle。
   */
  const revertTo = async (messageID: string, restoreFiles = false) => {
    const current = session()
    if (!current) return
    // 被回退的用户消息文本，stage 成功后放回输入框（对齐 TUI 的 draft.restoreMessage）。
    const target = messages().find((message) => message.id === messageID && message.type === "user")
    const restoredText = target?.type === "user" ? (target.text ?? "") : ""
    try {
      if (sending()) {
        await api.interrupt(current.id)
        await api.waitSession(current.id)
      }
      await api.stageRevert(current.id, messageID, restoreFiles)
      // 拉 session info 更新 revert 边界（UI 用它隐藏边界后的消息）。
      const info = await api.sessionInfo(current.id).catch(() => null)
      if (info && session()?.id === current.id) setSession(withRevert(session()!, info.revert))
      setPermissions([])
      setForms([])
      await refreshSession(current.id)
      await refreshInbox(current.id)
      // 草稿还原：把被回退的提问放回输入框，用户可改完重发。
      if (restoredText) {
        updateDraft(restoredText)
        queueMicrotask(() => composerInput?.focus())
      }
    } catch (error) {
      toast(friendlyError(error, "回退失败"))
    }
  }

  const onEvent = (event: ServerEvent) => {
    // Agent -> UI commands arrive on this shared SSE stream. Consume them here
    // so they never fall through to session/message handling.
    if (handleAgentEvent(event, uiActions)) return
    if (event.type === "stream.oversized") {
      scheduleRefresh()
      return
    }
    recordSessionEvent(event)
    if (event.type.startsWith("project.")) {
      void refreshProjects()
      scheduleSessionsRefresh()
      scheduleWorkspaceAutoRefresh()
    }
    if (event.type === "agent.updated") void refreshAgents()
    if (event.type === "skill.updated") void refreshSkills()
    if (
      event.type === "session.execution.succeeded" ||
      event.type === "session.execution.failed" ||
      event.type === "session.execution.interrupted"
    ) {
      scheduleWorkspaceAutoRefresh()
    }
    if (event.type.startsWith("session.inbox.")) {
      // 官方做法：inbox 投递后从服务端拉真实消息渲染，不前端伪造。
      if (event.type === "session.inbox.delivered") scheduleRefresh()
      void refreshInbox()
    }
    if (
      event.type === "session.created" ||
      event.type === "session.updated" ||
      event.type === "session.renamed" ||
      event.type === "session.idle" ||
      event.type.startsWith("session.execution.")
    ) {
      scheduleSessionsRefresh()
    }
    const sessionID = (event.data as { sessionID?: string } | undefined)?.sessionID
    // 自动重命名（title agent）只触发列表刷新；顶栏读的是单会话快照，需按事件回写 title。
    if (event.type === "session.renamed") {
      const renamedTitle = (event.data as { title?: unknown } | undefined)?.title
      if (
        typeof renamedTitle === "string" &&
        sessionID !== undefined &&
        sessionID === session()?.id
      ) {
        setSession((current) => (current && current.id === sessionID ? { ...current, title: renamedTitle } : current))
      }
    }
    if (
      sessionID !== undefined &&
      sessionID !== session()?.id &&
      (event.type === "session.execution.succeeded" ||
        event.type === "session.execution.failed" ||
        event.type === "session.execution.interrupted")
    ) {
      markSessionUnread(sessionID)
    }
    // Ignore session-scoped events when no session is active (for example after
    // clicking 新会话 while the previous run is still streaming).
    if (sessionID !== undefined && sessionID !== session()?.id) return
    // 执行过程中持续更新上下文用量（节流合并，避免流式事件请求风暴）。
    if (sessionID !== undefined && event.type.startsWith("session.")) {
      scheduleContextUsageRefresh()
    }

    // revert 边界由事件流同步（发送 prompt 后服务端自动 commit，本地需随之更新 UI 过滤）。
    if (event.type === "session.revert.staged" || event.type === "session.revert.cleared" || event.type === "session.revert.committed") {
      const staged = event.type === "session.revert.staged" ? (event.data?.revert as SessionInfo["revert"]) : undefined
      setSession((current) => (current && current.id === sessionID ? withRevert(current, staged) : current))
      if (event.type === "session.revert.committed") {
        // commit 真删了 boundary 及之后的消息；先清空本地避免 mergeMessages 把被删的 user 消息当 pending 保留。
        setMessages([])
        resetMessageHistory()
        scheduleRefresh()
      } else if (event.type === "session.revert.cleared") {
        scheduleRefresh()
      }
    }

    // SDK 原生失败事件 → 输入框外层的错误条（引导式交互 question/permission 不在此）。
    if (event.type === "session.execution.failed") {
      const error = event.data?.error
      const message =
        error && typeof error === "object" && "message" in error && typeof error.message === "string"
          ? error.message
          : "运行失败"
      setErrorNotice(message)
    } else if (event.type === "session.execution.succeeded") {
      setErrorNotice("")
      flashMascot("happy")
    } else if (event.type === "session.execution.started" || event.type === "session.message.content.updated") {
      setErrorNotice("")
    }

    // AI 改完文件后通知工作区自动刷新预览/列表；只跟随当前会话，
    // 避免其他项目的编辑打断当前阅读。
    if (event.type === "session.tool.success") {
      // 没有 sessionID 的工具事件无法判断归属，不能驱动当前工作区。
      if (sessionID === undefined) return
      const metadata = (event.data as { metadata?: Record<string, unknown> } | undefined)?.metadata
      const files = metadata?.["files"]
      if (Array.isArray(files)) {
        const current = session()
        const base = current ? sessionDirectory(current) : undefined
        const created: string[] = []
        const paths = files.flatMap((item) => {
          if (item === null || typeof item !== "object") return []
          const file = (item as Record<string, unknown>)["file"]
          if (typeof file !== "string" || file.length === 0) return []
          const absolute = isAbsolutePath(file)
            ? file
            : base === undefined
              ? undefined
              : resolveWorkspacePath(base, file)
          if (absolute === undefined) return []
          if ((item as Record<string, unknown>)["status"] === "added") created.push(absolute)
          return [absolute]
        })
        if (paths.length > 0) {
          const open = created.find((file) => {
            const unified = file.replace(/\\/g, "/")
            return !unified.includes("/.tmp/") && !unified.includes("/node_modules/")
          })
          notifyFilesChanged(paths, open)
        }
      }
    }

    if (event.type === "session.status") {
      const status = (event.data as { status?: { type?: string } } | undefined)?.status
      if (status?.type === "busy") {
        setSending(true)
        return
      }
    }

    // The snapshot and the deltas have slightly different part ordering; using
    // both while the model is streaming makes text jump inside the bubble. The
    // authoritative snapshot is pulled once when the run finishes.
    if (event.type === "session.message.content.updated" && sending()) return

    const model = selected()
    const result = applyStreamEvent(messages(), event, {
      agent: selectedAgent()?.id ?? defaultAgent()?.id ?? "",
      model: model
        ? { id: model.modelID ?? model.id, providerID: model.providerID }
        : { id: "unknown", providerID: "unknown" },
    })
    if (result.touched) setMessages(result.messages)
    if (result.finished) {
      finishRun()
      scheduleRefresh()
      return
    }
    // 只有权限/表单事件需要额外快照；session.* 的大量过程事件由 SSE
    // 自身增量处理，不能每个事件都回拉 message/permission/form。
    if (event.type.startsWith("permission.") || event.type.startsWith("form.")) {
      scheduleRefresh()
    }
  }

  const finishRun = () => {
    resetEsc()
    setSending(false)
    refreshContextUsage()
  }

  onMount(() => {
    restorePersistedSessionStatuses()
    void restoreAttachments(attachmentKey())
    const bootMinTimer = window.setTimeout(() => setBootMinElapsed(true), 500)
    const bootDeadlineTimer = window.setTimeout(() => setBootForce(true), 2800)
    onCleanup(() => {
      window.clearTimeout(bootMinTimer)
      window.clearTimeout(bootDeadlineTimer)
    })
    // ?path= 是工作区唯一真相源：URL 每次写入后重新解析一次。
    const onRouteChange = (): void => {
      setRouteTick((value) => value + 1)
    }
    window.addEventListener(ROUTE_CHANGE_EVENT, onRouteChange)
    onCleanup(() => window.removeEventListener(ROUTE_CHANGE_EVENT, onRouteChange))
    if (!session()) loadDraft(NEW_SESSION_KEY)
    void refreshCatalog()
    void api
      .commands()
      .then(setCommands)
      .catch(() => undefined)
    void api
      .skills()
      .then(setSkills)
      .catch(() => undefined)
    void loadRuntimeInfo()
      .then((info) => {
        if (info.dataRoot !== null) setWorkspace(info.dataRoot)
        setConfigRoot(info.configRoot)
      })
      .catch(() => undefined)
      .finally(() => void refreshProjects())
    void refreshSessions().then(() => {
      // /tasks deep link: enter a fresh task conversation on refresh.
      if (isTasksRoute()) {
        openTaskCenter()
        return
      }
      // /video deep link：收起侧栏 + 展开工作区，并按 URL 里的会话切过去。
      if (isVideoRoute()) {
        setScene("video")
        const videoID = videoLocationFromURL().sessionID
        if (videoID) {
          const match = sessions().find((info) => info.id === videoID)
          if (match && session()?.id !== videoID) void openSession(match, { writeURL: false })
        }
        return
      }
      // /coding deep link：进入编程开发场景，并按 URL 里的会话切过去。
      if (isCodingRoute()) {
        setScene("coding")
        const codingID = codingLocationFromURL().sessionID
        if (codingID) {
          const match = sessions().find((info) => info.id === codingID)
          if (match && session()?.id !== codingID) void openSession(match, { writeURL: false })
        } else {
          setSelectedAgent(agents().find((item) => item.id === "全栈开发") ?? CODING_AGENT)
        }
        return
      }
      if (isGameRoute()) {
        setScene("game")
        const gameID = gameLocationFromURL().sessionID
        if (gameID) {
          const match = sessions().find((info) => info.id === gameID)
          if (match && session()?.id !== gameID) void openSession(match, { writeURL: false })
        } else {
          setSelectedAgent(agents().find((item) => item.id === "游戏制作") ?? GAME_AGENT)
        }
        return
      }
      if (isCreativeRoute()) {
        setScene("creative")
        const creativeID = creativeLocationFromURL().sessionID
        if (creativeID) {
          const match = sessions().find((info) => info.id === creativeID)
          if (match && session()?.id !== creativeID) void openSession(match, { writeURL: false })
        } else {
          setSelectedAgent(agents().find((item) => item.id === "创意大师") ?? CREATIVE_AGENT)
        }
        return
      }
      if (isTestingRoute()) {
        setScene("testing")
        const testingID = testingLocationFromURL().sessionID
        if (testingID) {
          const match = sessions().find((info) => info.id === testingID)
          if (match && session()?.id !== testingID) void openSession(match, { writeURL: false })
        } else {
          setSelectedAgent(agents().find((item) => item.id === "自动化测试") ?? TESTING_AGENT)
        }
        return
      }
      // /app deep link: open the requested config section on refresh.
      if (isConfigRoute()) {
        const section = configSectionFromLocation() ?? "agents"
        setActivePanel(section)
        void enterConfig(section).then(() => {
          const configID = configSessionFromLocation()
          if (configID) {
            const match = sessions().find((info) => info.id === configID)
            if (match && session()?.id !== configID) void openSession(match, { writeURL: false })
          }
        })
        return
      }
      // Deep link / refresh: restore the session encoded in the URL once the
      // session list is available. `openSession` writes the canonical URL back.
      const target = sessionFromLocation()
      if (!target || session()?.id === target) return
      setScene("session")
      const match = sessions().find((info) => info.id === target)
      if (match) void openSession(match)
      else writeSessionURL(undefined, "replace")
    })
    const offURL = onSessionURLChange((_routeState) => {
      // URL 的 /work 段驱动右侧工作区布局；sessionID 从当前 URL 解析。
      const sessionID = sessionFromLocation()
      syncWorkbenchFromLocation()
      // ?path= 显式指定时同步工作区根；未指定时跟随当前项目/会话目录。
      const routePath = pathQueryFromLocation()
      if (routePath) {
        setWorkbenchDirectory(isAbsolutePath(routePath) ? resolveWorkspacePath("/", routePath) : undefined)
      }
      // 视频创作路由：进入视频创作会话，工作区保持默认形态，聊天跟随 URL 里的会话。
      if (isVideoRoute()) {
        setScene("video")
        const videoID = videoLocationFromURL().sessionID
        if (videoID) {
          const match = sessions().find((info) => info.id === videoID)
          if (match && session()?.id !== videoID) void openSession(match, { writeURL: false })
        }
        return
      }
      // 编程开发路由：聊天跟随 URL 里的会话。
      if (isCodingRoute()) {
        setScene("coding")
        const codingID = codingLocationFromURL().sessionID
        if (codingID) {
          const match = sessions().find((info) => info.id === codingID)
          if (match && session()?.id !== codingID) void openSession(match, { writeURL: false })
        }
        return
      }
      if (isGameRoute()) {
        setScene("game")
        const gameID = gameLocationFromURL().sessionID
        if (gameID) {
          const match = sessions().find((info) => info.id === gameID)
          if (match && session()?.id !== gameID) void openSession(match, { writeURL: false })
        }
        return
      }
      if (isCreativeRoute()) {
        setScene("creative")
        const creativeID = creativeLocationFromURL().sessionID
        if (creativeID) {
          const match = sessions().find((info) => info.id === creativeID)
          if (match && session()?.id !== creativeID) void openSession(match, { writeURL: false })
        }
        return
      }
      if (isTestingRoute()) {
        setScene("testing")
        const testingID = testingLocationFromURL().sessionID
        if (testingID) {
          const match = sessions().find((info) => info.id === testingID)
          if (match && session()?.id !== testingID) void openSession(match, { writeURL: false })
        }
        return
      }
      // /tasks/<sessionId> 是任务页会话；/tasks 才是空的工作台入口。
      if (isTasksRoute()) {
        openTaskCenter()
        return
      }
      // 应用中心是工作区路由，不是会话路由；保持分类面板打开并恢复会话。
      if (isConfigRoute()) {
        const section = configSectionFromLocation() ?? "agents"
        if (activePanel() !== section) {
          setActivePanel(section)
          void enterConfig(section)
        }
        const configID = configSessionFromLocation()
        if (configID) {
          const match = sessions().find((info) => info.id === configID)
          if (match && session()?.id !== configID) void openSession(match, { writeURL: false })
        }
        return
      }
      // Leaving /app via back/forward: restore the daily session.
      if (isConfigSection(activePanel())) leaveConfig()
      if (!sessionID) {
        setScene("session")
        newSession()
        return
      }
      if (session()?.id === sessionID) return
      setScene("session")
      const match = sessions().find((info) => info.id === sessionID)
      if (match) {
        void openSession(match)
        return
      }
      // Unknown deep link: ask the server directly (covers sessions outside the
      // recent list, e.g. a task-run child session).
      api
        .sessionInfo(sessionID)
        .then((info) => void openSession(info))
        .catch(() => writeSessionURL(undefined, "replace"))
    })
    onCleanup(() => {
      offURL()
    })
    void refreshAgents()
    const controller = new AbortController()
    const onShortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return
      if (event.key === "Escape" && contextOpen()) {
        setContextOpen(false)
        return
      }
      // ESC 中断只在对话输入框内处理（见 textarea 的 onKeyDown），
      // 避免与 modal / 菜单的 ESC 取消叠加。
      const meta = event.metaKey || event.ctrlKey
      if (!meta || event.altKey || event.shiftKey) return
      const key = event.key.toLowerCase()
      if (key === "k") {
        event.preventDefault()
        composerInput?.focus()
        return
      }
      if (key === "n") {
        event.preventDefault()
        newSession()
        return
      }
      if (key === "b") {
        event.preventDefault()
        backgroundCurrent()
        return
      }
      if (event.key === "ArrowDown" && activePanel() === "chat" && children().length > 0) {
        event.preventDefault()
        setChildMenuOpen((open) => !open)
        return
      }
      if (
        event.key === "ArrowUp" &&
        activePanel() === "chat" &&
        session()?.parentID !== undefined
      ) {
        event.preventDefault()
        setChildMenuOpen(false)
        void backToParent()
      }
    }
    window.addEventListener("keydown", onShortcut)
    onCleanup(() => {
      window.clearTimeout(escTimer)
      window.removeEventListener("keydown", onShortcut)
    })
    void subscribeEvents(
      {
        onEvent,
        onState: (state) => {
          if (state === "open") {
            void refreshCatalog()
            void refreshSession()
            void refreshInbox()
            if (sessionOpen()) void refreshSessions()
          }
        },
      },
      controller.signal,
    )
    onCleanup(() => controller.abort())
  })

  const scrollContent = (): HTMLElement | null =>
    (scrollEl?.firstElementChild as HTMLElement | undefined) ?? null

  const followBottom = () => {
    if (!stickToBottom || !scrollEl) return
    autoScrolling = true
    window.clearTimeout(autoScrollTimer)
    window.cancelAnimationFrame(scrollFrame ?? 0)
    let velocity = 0
    const tick = () => {
      if (!stickToBottom || !scrollEl) {
        autoScrolling = false
        return
      }
      const target = scrollEl.scrollHeight - scrollEl.clientHeight
      const diff = target - scrollEl.scrollTop
      velocity += diff * 0.14
      velocity *= 0.76
      scrollEl.scrollTop += velocity
      if (Math.abs(diff) < 0.6 && Math.abs(velocity) < 0.6) {
        scrollEl.scrollTop = target
        autoScrollTimer = window.setTimeout(() => {
          autoScrolling = false
        }, 80)
        return
      }
      scrollFrame = window.requestAnimationFrame(tick)
    }
    scrollFrame = window.requestAnimationFrame(tick)
  }

  /** 取上一页更早的消息并贴到列表顶部；保持当前阅读位置不跳动。 */
  const loadOlderMessages = async (): Promise<void> => {
    if (historyScrollLock) return
    const id = session()?.id
    const cursor = historyPageCursor()
    if (!id || cursor === undefined || !historyHasMore()) return
    const epoch = historyEpoch
    historyScrollLock = true
    setHistoryLoading(true)
    setHistoryError("")
    const previousHeight = scrollEl?.scrollHeight ?? 0
    const previousTop = scrollEl?.scrollTop ?? 0
    try {
      const page = await api.messages(id, { limit: MESSAGE_PAGE_SIZE, cursor })
      if (epoch !== historyEpoch || session()?.id !== id) return
      setMessages((current) => {
        const known = new Set(current.map((message) => message.id))
        const older = page.data.filter((message) => !known.has(message.id))
        return [...older, ...current].sort(compareMessages)
      })
      historyPagesLoaded = true
      const next = page.cursor?.next ?? undefined
      const hasMore = next !== undefined && page.data.length >= MESSAGE_PAGE_SIZE
      setHistoryPageCursor(next)
      setHistoryHasMore(hasMore)
      if (!hasMore) setHistoryExhausted(true)
      if (scrollEl && previousHeight > 0) {
        // 等一帧让新插入的历史块先布局，再补偿滚动位置；部分内容（代码高亮等）
        // 会在随后几十毫秒里继续撑高，用户没有继续滚动时再校正一次。
        await new Promise<void>((resolve) => {
          requestAnimationFrame(() => resolve())
        })
        if (epoch === historyEpoch && scrollEl) {
          stickToBottom = false
          let settled = previousTop + (scrollEl.scrollHeight - previousHeight)
          if (settled > 0) scrollEl.scrollTop = settled
          const refine = (): void => {
            if (epoch !== historyEpoch || !scrollEl) return
            // 用户已经自己滚动过就不再抢滚动条。
            if (Math.abs(scrollEl.scrollTop - settled) > 2) return
            const target = previousTop + (scrollEl.scrollHeight - previousHeight)
            if (Math.abs(target - settled) > 1) {
              settled = target
              stickToBottom = false
              scrollEl.scrollTop = target
            }
          }
          // 高亮、公式等可能在随后几百毫秒里继续撑高，分几次校正阅读位置。
          for (const delay of [120, 300, 650, 1200]) window.setTimeout(refine, delay)
        }
      }
    } catch (error) {
      if (epoch === historyEpoch) {
        setHistoryError(error instanceof Error ? error.message : "加载历史消息失败")
      }
    } finally {
      if (epoch === historyEpoch) {
        setHistoryLoading(false)
        historyScrollLock = false
      }
    }
  }

  const onChatScroll = () => {
    if (!scrollEl || autoScrolling || jumpingToLatest) return
    stickToBottom =
      scrollEl.scrollHeight - scrollEl.scrollTop - scrollEl.clientHeight < 56
    setJumpVisible(!stickToBottom)
    // 滚到顶部自动续上一页；加载失败后不反复自动重试，交给顶部按钮手动重试。
    if (
      !historyScrollLock &&
      scrollEl.scrollTop <= 72 &&
      historyHasMore() &&
      !historyLoading() &&
      historyError().length === 0
    ) {
      void loadOlderMessages()
    }
  }

  /** 一键回到最新消息：抢回自动跟随并平滑滚到底。 */
  const jumpToLatest = () => {
    if (!scrollEl) return
    stickToBottom = true
    autoScrolling = false
    window.clearTimeout(autoScrollTimer)
    window.cancelAnimationFrame(scrollFrame ?? 0)
    jumpingToLatest = true
    setJumpVisible(false)
    scrollEl.scrollTo({ top: scrollEl.scrollHeight, behavior: "smooth" })
    window.clearTimeout(jumpTimer)
    jumpTimer = window.setTimeout(() => {
      jumpingToLatest = false
    }, 520)
  }

  const releaseBounce = () => {
    window.cancelAnimationFrame(bounceFrame ?? 0)
    bounceVelocity = 0
    const tick = () => {
      const content = scrollContent()
      bounceVelocity += (0 - overscroll) * 0.2
      bounceVelocity *= 0.74
      overscroll += bounceVelocity
      if (Math.abs(overscroll) < 0.2 && Math.abs(bounceVelocity) < 0.2) {
        overscroll = 0
        if (content) content.style.transform = ""
        return
      }
      if (content) content.style.transform = `translateY(${-overscroll}px)`
      bounceFrame = window.requestAnimationFrame(tick)
    }
    tick()
  }

  const onChatWheel = (event: WheelEvent) => {
    if (!scrollEl) return
    if (scrollEl.scrollHeight <= scrollEl.clientHeight + 1) return
    const atTop = scrollEl.scrollTop <= 0
    const atBottom =
      scrollEl.scrollHeight - scrollEl.scrollTop - scrollEl.clientHeight <= 1
    if (event.deltaY < 0) {
      stickToBottom = false
      autoScrolling = false
      window.clearTimeout(autoScrollTimer)
    } else if (atBottom) {
      stickToBottom = true
    }
    if ((!atBottom || event.deltaY <= 0) && (!atTop || event.deltaY >= 0)) return
    event.preventDefault()
    overscroll = Math.max(-36, Math.min(36, overscroll + event.deltaY * 0.32))
    const content = scrollContent()
    if (content) content.style.transform = `translateY(${-overscroll}px)`
    window.clearTimeout(bounceTimer)
    bounceTimer = window.setTimeout(releaseBounce, 90)
  }

  createEffect(() => {
    session()?.id
    messageCount()
    // Re-observe when a message is added (new user/assistant row), not on every
    // streamed token; ResizeObserver then follows content growth.
    queueMicrotask(() => {
      contentObserver?.disconnect()
      const content = scrollContent()
      if (!content) {
        contentObserver = undefined
        return
      }
      contentObserver = new ResizeObserver(() => followBottom())
      contentObserver.observe(content)
      followBottom()
    })
  })

  onCleanup(() => {
    contentObserver?.disconnect()
    window.clearTimeout(toastTimer)
    window.clearTimeout(toastExitTimer)
    window.clearTimeout(toastCopyTimer)
    window.clearTimeout(refreshTimer)
    window.clearTimeout(sendTimer)
    window.clearTimeout(bounceTimer)
    window.clearTimeout(autoScrollTimer)
    window.cancelAnimationFrame(scrollFrame ?? 0)
    window.cancelAnimationFrame(bounceFrame ?? 0)
  })

  const chooseModel = (model: ModelInfo, variant?: string) => {
    // 默认走官方的 default：不指定变体，由模型决定。
    const nextVariant = normalizeVariant(variant)
    setSelected(model)
    setSelectedVariant(nextVariant)
    saveModel(model, nextVariant)
    const current = session()
    if (current) {
      void api.switchModel(current.id, modelRef(model, nextVariant)).then(
        () => undefined,
        (error) => toast(friendlyError(error, "切换模型失败")),
      )
    }
  }

  const openVariants = () => {
    const model = selected()
    if (!model) {
      toast("请先选择模型")
      return
    }
    if ((model.variants?.length ?? 0) === 0) {
      toast("当前模型没有可切换变体")
      return
    }
    setVariantOpen(true)
  }

  const applyVariant = (variant: string) => {
    const model = selected()
    if (!model) return
    const next = normalizeVariant(variant)
    setSelectedVariant(next)
    saveModel(model, next)
    const current = session()
    if (current) {
      void api.switchModel(current.id, modelRef(model, next)).then(
        () => undefined,
        (error) => toast(friendlyError(error, "切换变体失败")),
      )
    }
  }

  /** 由 uuid + 时间种子生成 8 位十六进制短 ID（docker image 风格）。 */
  const shortHash = (): string => {
    const seed = `${crypto.randomUUID()}-${Date.now()}-${Math.floor(Math.random() * 0xffffffff)}`
    // FNV-1a 32 位，输出 8 位十六进制。
    let hash = 0x811c9dc5
    for (let i = 0; i < seed.length; i += 1) {
      hash ^= seed.charCodeAt(i)
      hash = Math.imul(hash, 0x01000193)
    }
    return (hash >>> 0).toString(16).padStart(8, "0")
  }

  /** 未选项目时在 projects 下建 <8位短hash> 子目录。 */
  const nextWorkspaceDirectory = async (): Promise<string> => {
    const root = workspace()
    if (!root) throw new Error("还没有拿到数据根目录，请稍后重试")
    const base = root.replace(/\/+$/, "")
    let directory = `${base}/${shortHash()}`
    while (await api.statFile(directory).then(() => true).catch(() => false)) {
      directory = `${base}/${shortHash()}`
    }
    await api.createDirectory(directory)
    return directory
  }

  const ensureSession = async (model: ModelInfo): Promise<SessionInfo> => {
    const existing = session()
    if (!existing) {
      const chosen = selectedProject()
      const explicit = chosen?.canonical?.trim() ? chosen.canonical : undefined
      // 未选项目时自动建短 hash 工作区目录作为本次对话的工作目录。
      const directory = explicit ?? (await nextWorkspaceDirectory())
      const workspaceChoice: ProjectChoice = explicit && chosen
        ? chosen
        : { id: `local:${directory}`, canonical: directory, label: projectLabelFor(directory), created: Date.now(), updated: Date.now() }
      setApiDirectory(workspaceChoice.canonical)
      void reloadProjectConfig(workspaceChoice.canonical)
      // 不传 title：SDK 用默认 fallback 标题（"New session - <时间戳>"），
      // 首条消息处理后 title agent 会自动生成贴切标题（isUntitled 判定成立）。
      const created = await api.createSession({
        model: modelRef(model, selectedVariant()),
        ...(selectedAgent() ? { agent: selectedAgent()!.id } : {}),
        location: { directory: workspaceChoice.canonical },
        metadata: { scene: scene() },
      })
      if (
        created.projectID &&
        created.projectID !== "global" &&
        created.projectID !== workspaceChoice.id
      ) {
        setSelectedProject({ ...workspaceChoice, id: created.projectID })
        // 自动建的目录立即成为当前项目并持久化，工作区按钮随后可正常展开。
        if (explicit === undefined) savePreference(PROJECT_STORAGE_KEY, created.projectID)
      }
      // 新建会话后，附件从“新对话”草稿转移到这条消息，清空新对话附件。
      setAttachments([])
      setSession(created)
      writeSessionURLForRoute(created.id)
      if (scene() === "video") {
        const createdDir = created.location?.directory ?? workspaceChoice.canonical
        openVideoWorkspace(createdDir)
      }
      void refreshProjects()
      setDrafts((current) => {
        if (!(NEW_SESSION_KEY in current)) return current
        const next = { ...current }
        delete next[NEW_SESSION_KEY]
        writeDrafts(next)
        return next
      })
      setMessages([])
      resetMessageHistory()
      scheduleSessionsRefresh()
      return created
    }
    const existingDirectory = sessionDirectory(existing)
    if (existingDirectory) {
      setApiDirectory(existingDirectory)
      // The composer must show the directory the run will actually use. A
      // stale project selection here is what made sends look like the project
      // working directory was swapped at send time.
      if (selectedProject()?.canonical !== existingDirectory) {
        const match = projects().find((project) => project.canonical === existingDirectory)
        setSelectedProject(
          match ?? {
            id: existing.projectID,
            canonical: existingDirectory,
            label: projectLabelFor(existingDirectory),
            created: existing.time?.created ?? Date.now(),
            updated: existing.time?.updated ?? Date.now(),
          },
        )
      }
    }
    if (
      existing.model?.id !== (model.modelID ?? model.id) ||
      existing.model?.providerID !== model.providerID ||
      existing.model?.variant !== selectedVariant()
    ) {
      await api.switchModel(existing.id, modelRef(model, selectedVariant()))
    }
    const agent = selectedAgent()
    if (agent && existing.agent !== agent.id) {
      await api.switchAgent(existing.id, agent.id)
    }
    return existing
  }

  /** 用服务端返回的 Session.Inbox.User 渲染真实用户消息（按 id 去重）。 */
  const appendRealUser = (item: PromptInboxUser) => {
    const text = item.payload?.text ?? ""
    const message: SessionMessageInfo = {
      type: "user",
      id: item.id,
      text,
      ...(item.payload?.files && item.payload.files.length > 0
        ? { files: item.payload.files.map((file) => ({ ...file })) }
        : {}),
      time: { created: item.time?.created ?? Date.now() },
    }
    stickToBottom = true
    setJumpVisible(false)
    setMessages((current) =>
      current.some((m) => m.id === message.id) ? current : [...current, message],
    )
  }

  const addAttachments = async (files: readonly File[]) => {
    if (files.length === 0) return
    const element = composerInput
    const insertion =
      element && document.activeElement === element
        ? { start: element.selectionStart, end: element.selectionEnd }
        : { start: draft().length, end: draft().length }
    const oversized = files.filter((file) => file.size > MAX_ATTACHMENT_BYTES)
    if (oversized.length > 0) {
      toast(`附件超过 20MB，已跳过：${oversized.map((file) => file.name || "图片").join("、")}`)
    }
    const current = attachments()
    let budget = MAX_ATTACHMENT_TOTAL_BYTES - current.reduce((total, file) => total + file.size, 0)
    const skipped: string[] = []
    const readable = files.filter((file) => {
      if (file.size > MAX_ATTACHMENT_BYTES) return false
      if (file.size > budget) {
        skipped.push(file.name || "图片")
        return false
      }
      budget -= file.size
      return true
    })
    if (skipped.length > 0) {
      toast(`附件总量超过 40MB，已跳过：${skipped.join("、")}`)
    }
    const loaded = (await Promise.all(readable.map(readAttachment))).filter(
      (file): file is ComposerAttachment => file !== null,
    )
    if (loaded.length === 0) return
    const known = new Set(current.map((file) => `${file.name}:${file.size}`))
    const additions = loaded.filter((file) => !known.has(`${file.name}:${file.size}`))
    if (additions.length === 0) return
    const next = labelAttachments([...current, ...additions])
    const added = next.filter((file) => additions.some((item) => item.id === file.id))
    const tokens = added.map((file) => file.token).join(" ")
    const text = draft()
    const before = text.slice(0, insertion.start)
    const after = text.slice(insertion.end)
    const lead = before.length > 0 && !/[\s\n]$/.test(before) ? " " : ""
    const trail = after.length > 0 && !/^[\s\n]/.test(after) ? " " : ""
    const nextText = `${before}${lead}${tokens}${trail}${after}`
    setAttachments(next)
    updateDraft(nextText)
    const cursor = (before + lead + tokens).length
    requestAnimationFrame(() => {
      element?.focus()
      element?.setSelectionRange(cursor, cursor)
    })
  }

  const removeAttachment = (id: string) => {
    const current = attachments()
    const removed = current.find((file) => file.id === id)
    if (!removed) return
    const remaining = labelAttachments(current.filter((file) => file.id !== id))
    let text = draft()
    if (removed.token.length > 0) text = text.replace(removed.token, "")
    for (const file of remaining) {
      const previous = current.find((item) => item.id === file.id)
      if (previous && previous.token !== file.token && previous.token.length > 0) {
        text = text.replace(previous.token, file.token)
      }
    }
    text = text.replace(/[ \t]+\n/g, "\n").trimEnd()
    setAttachments(remaining)
    updateDraft(text)
  }

  const rememberPrompt = (text: string) => {
    const value = text.trim()
    if (value.length === 0) return
    const next = [value, ...promptHistory().filter((item) => item !== value)].slice(0, 50)
    setPromptHistory(next)
    writePromptHistory(next)
    historyCursor = -1
  }

  onMount(() => {
    const flush = (): void => flushDraft()
    const onVisibility = (): void => {
      if (document.visibilityState === "hidden") flush()
      else markTabActive()
    }
    window.addEventListener("pagehide", flush)
    window.addEventListener("focus", markTabActive)
    document.addEventListener("visibilitychange", onVisibility)
    markTabActive()
    // 心跳让其它标签页知道本标签页仍打开、当前展示哪个会话（ui-command 定向用）。
    tabHeartbeat(session()?.id)
    const heartbeat = window.setInterval(() => tabHeartbeat(session()?.id), 10_000)
    onCleanup(() => {
      window.clearInterval(heartbeat)
      window.removeEventListener("pagehide", flush)
      window.removeEventListener("focus", markTabActive)
      document.removeEventListener("visibilitychange", onVisibility)
      flushDraft()
    })
  })

  /** 把工作区文件插入对话输入框，作为可发送的文件提及。 */
  const sendFileToChat = (relative: string, directory?: string): void => {
    const base =
      directory ??
      workbenchDirectory() ??
      (session() ? sessionDirectory(session()!) : selectedProject()?.canonical)
    if (!base) {
      toast("尚未选择工作目录")
      return
    }
    const value = relative.replace(/^\/+/, "")
    if (value.length === 0) return
    let uri: string | undefined
    try {
      uri = new URL(`file://${base.replace(/\/$/, "")}/${value}`).href
    } catch {
      uri = `file://${base.replace(/\/$/, "")}/${encodeURI(value)}`
    }
    const item: MentionItem = {
      kind: "file",
      id: `file:${value}`,
      label: value.split("/").filter(Boolean).pop() ?? value,
      detail: value,
      value,
      ...(uri ? { uri } : {}),
    }
    setKnownFiles((current) =>
      current.some((file) => file.value === value) ? current : [...current, item],
    )
    updateDraft((current) => {
      const token = `@${value}`
      // 保留用户已有的空白（尤其是换行），只在需要时补一个空格。
      const separator = current.length === 0 || /\s$/.test(current) ? "" : " "
      return `${current}${separator}${token} `
    })
    setActivePanel("chat")
    queueMicrotask(() => composerInput?.focus())
  }

  const clearDraft = () => {
    updateDraft("")
  }

  /** 引用消息作为上下文：只取文本正文并截断，减少 token；以 markdown 引用块插入草稿。 */
  const QUOTE_LIMIT = 400
  /** 在光标处插入文本（不覆盖已有内容），并把光标放到插入内容之后。 */
  const insertIntoDraft = (insertion: string) => {
    const element = composerInput
    const atFocus =
      element && document.activeElement === element
        ? { start: element.selectionStart, end: element.selectionEnd }
        : { start: draft().length, end: draft().length }
    const current = draft()
    const next = `${current.slice(0, atFocus.start)}${insertion}${current.slice(atFocus.end)}`
    updateDraft(next)
    queueMicrotask(() => {
      composerInput?.focus()
      const pos = atFocus.start + insertion.length
      composerInput?.setSelectionRange(pos, pos)
    })
  }
  const quoteAsContext = (text: string) => {
    const clean = text.trim()
    if (clean.length === 0) return
    const clipped =
      clean.length > QUOTE_LIMIT ? `${clean.slice(0, QUOTE_LIMIT - 1)}…` : clean
    const quoted = clipped
      .split("\n")
      .map((line) => `> ${line}`)
      .join("\n")
    insertIntoDraft(`${quoted}\n\n`)
  }

  const send = async (mode: "steer" | "queue" = "steer") => {
    const rawText = draft().trim()
    // 工作区引用卡片并入本条消息，输入框本身只保留用户自己的文字。
    // 每条引用带 [Quote N] 占位符与语义头，模型能区分引用类型与来源。
    const chipText = contextChips()
      .map((chip) => `${chip.token} ${chip.content}`)
      .join("\n\n")
    const merged = [chipText, rawText].filter((part) => part.length > 0).join("\n\n")
    if (!merged && attachments().length === 0) return
    const text = ensureAttachmentTokens(merged, attachments())

    // 只有匹配到已知命令（内置或已加载的自定义指令）才按命令发送；
    // 未知的 /xxx 一律当普通文本交给 AI，避免 SDK 隐式当作命令处理。
    const slashMatch =
      attachments().length === 0
        ? /^\/([a-zA-Z0-9_-]+)(?:\s+[\s\S]*)?$/.exec(text)
        : null
    const isKnownCommand = (name: string): boolean =>
      localCommands().some((command) => command.name === name) ||
      commands().some((command) => command.name === name)
    const local = slashMatch && isKnownCommand(slashMatch[1]!) ? slashMatch : null
    const builtin = local ? localCommands().find((command) => command.name === local[1]) : undefined
    if (builtin) {
      builtin.run()
      clearDraft()
      setCommandDismissed(false)
      return
    }

    const model = selected()
    if (!model) {
      setModelsOpen(true)
      toast("请先选择模型")
      return
    }

    rememberPrompt(text)
    // Let the agent perceive user interaction through the official RPC report.
    void reportInteraction({ kind: "prompt", sessionID: session()?.id ?? null, length: text.length }).catch(
      () => undefined,
    )
    // 必须先取附件快照：ensureSession 新建会话时会清空 composer 的附件（草稿转移到本条消息），
    // 若在其后再读 attachments() 会得到空数组，导致首条消息只留下 [Image N] 文本、图片丢失。
    const attached = attachments()

    // 发送期间无论继续输入、切会话还是接口失败，都不能把用户输入弄丢：
    // 捕获发送瞬间的草稿 / 引用快照，失败时按原会话键放回。
    const sentDraft = draft()
    const sentChips = contextChips()
    const clearSentDraft = (): void => {
      if (draft() === sentDraft) {
        updateDraft("")
        return
      }
      // 等待创建会话 / 校验附件期间用户又输入了新内容：保留新输入，只清掉旧缓存。
      const key = draftKey()
      if ((drafts()[key] ?? "") === sentDraft) saveDraftForKey(key, "")
    }

    const busy = sending()
    const current = busy ? session() : await ensureSession(model).catch((error) => {
      finishRun()
      toast(friendlyError(error, "创建会话失败"))
      return null
    })
    if (!current) return

    const restoreFailedSend = (): void => {
      if (draftKey() === current.id && draft().length === 0 && sentDraft.length > 0) {
        updateDraft(sentDraft)
      } else if (draftKey() !== current.id && sentDraft.length > 0) {
        saveDraftForKey(current.id, sentDraft)
      }
      if (sentChips.length > 0 && contextChips().length === 0) setContextChips(sentChips)
      if (attached.length > 0 && attachments().length === 0) setAttachments(attached)
    }

    const files = attached.map((file) => ({
      uri: file.uri,
      name: file.name,
      mime: file.mime,
    }))
    const agentMentions = agents().flatMap((agent) => {
      const token = `@${agent.name}`
      const start = text.indexOf(token)
      return start < 0
        ? []
        : [{ name: agent.name, mention: { start, end: start + token.length, text: token } }]
    })
    // 工作区文件被 @ 提及时，只有小文件才走附件通道；超过宿主上限的（视频等）
    // 只保留 `@路径` 文本，由 AI 自己按路径读取，避免被宿主以 20MB 上限整条拒掉。
    const mentionedFiles = knownFiles().flatMap((file) => {
      const token = `@${file.value}`
      const start = text.indexOf(token)
      if (start < 0 || !file.uri) return []
      return [{ value: file.value, uri: file.uri, token, start }]
    })
    const attachable = await Promise.all(
      mentionedFiles.map(async (item) => {
        const path = fileUriToPath(item.uri)
        if (!path) return false
        try {
          const info = await api.statFile(path)
          return info.type === "file" && info.size <= MAX_ATTACHMENT_BYTES
        } catch {
          return false
        }
      }),
    )
    const fileMentions = mentionedFiles.flatMap((item, index) =>
      attachable[index]
        ? [{
            uri: item.uri,
            name: item.value,
            mention: { start: item.start, end: item.start + item.token.length, text: item.token },
          }]
        : [],
    )
    const skillMentions = skills().flatMap((skill) => {
      const token = `@${skill.id}`
      const start = text.indexOf(token)
      return start < 0
        ? []
        : [{
            id: skill.id,
            name: skill.name,
            mention: { start, end: start + token.length, text: token },
          }]
    })
    const promptFiles = [...files, ...fileMentions]
    const delivery = busy ? mode : undefined
    clearSentDraft()
    setContextChips([])
    window.clearTimeout(sendTimer)

    try {
      if (delivery) {
        if (text.startsWith("!") && delivery === "queue") {
          restoreFailedSend()
          toast("Shell 命令不能排队，请等当前回复结束")
          return
        }
        if (local) {
          await api.runCommand(current.id, local[1]!, local[2] ?? "", delivery)
        } else if (text.startsWith("!")) {
          await api.runShell(current.id, text.replace(/^!\s*/, ""))
        } else {
          const sent = await api.prompt(current.id, text, {
            ...(promptFiles.length > 0 ? { files: promptFiles } : {}),
            ...(agentMentions.length > 0 ? { agents: agentMentions } : {}),
            ...(skillMentions.length > 0 ? { skills: skillMentions } : {}),
            delivery,
          })
          recordCommandOrigin(current.id)
          if (sent.delivery === "steer") appendRealUser(sent)
        }
        if (session()?.id === current.id) setAttachments([])
        await refreshSession()
        await refreshInbox(current.id)
        return
      }

      setSending(true)
      if (local) {
        await api.runCommand(current.id, local[1]!, local[2] ?? "")
        // A local command does not start a model run; no session.idle event
        // will arrive to clear the stop button.
        finishRun()
      } else if (/^!\s*[\s\S]+$/.test(text)) {
        await api.runShell(current.id, text.replace(/^!\s*/, ""))
        // The shell operation is one-shot; it does not emit a model idle event.
        finishRun()
      } else {
        const sent = await api.prompt(
          current.id,
          text,
          promptFiles.length > 0 || agentMentions.length > 0 || skillMentions.length > 0
            ? {
                ...(promptFiles.length > 0 ? { files: promptFiles } : {}),
                ...(agentMentions.length > 0 ? { agents: agentMentions } : {}),
                ...(skillMentions.length > 0 ? { skills: skillMentions } : {}),
              }
            : undefined,
        )
        recordCommandOrigin(current.id)
        appendRealUser(sent)
        if (session()?.id === current.id) setAttachments([])
      }

      await refreshSession()
    } catch (error) {
      if (session()?.id === current.id) {
        finishRun()
        restoreFailedSend()
        toast(friendlyError(error, "发送失败"))
      } else {
        restoreFailedSend()
      }
    }
  }

  const sendFromComposer = (mode: "steer" | "queue" = "steer") => {
    // 应用中心的 session() 已是配置会话（应用管理 agent + configRoot 目录），
    // 直接用原生 send 即可，消息气泡/命令菜单全部复用主 chatbot。
    void send(mode)
  }

  const newSession = (options?: { readonly writeURL?: boolean }) => {
    setConfigPanelOpen(false)
    const agent = selectedAgent()
    if (
      agent &&
      (agent.id === "任务管理" || agent.id === "任务执行" || agent.id === "应用管理")
    ) {
      setSelectedAgent(defaultAgent() ?? null)
      savePreference(AGENT_STORAGE_KEY, defaultAgent()?.id ?? "")
    }
    stickToBottom = true
    setJumpVisible(false)
    if (options?.writeURL !== false) writeSessionURL(undefined)
    flushDraft()
    setActivePanel("chat")
    setApiDirectory(selectedProject()?.canonical)
    setWorkbenchDirectory(undefined)
    setFileRequest(undefined)
    if (workbenchOpen()) writeWorkbenchState({ open: true })
    setSession(null)
    resetEsc()
    setMessages([])
    resetMessageHistory()
    setInbox([])
    setPermissions([])
    setForms([])
    setSending(false)
    loadDraft(NEW_SESSION_KEY)
    setAttachments([])
    setCommandDismissed(false)
    setMentionOpen(false)
    setMentionQuery("")
    setMentionFiles([])
    setMentionIndex(0)
    setModelsOpen(false)
    setAgentOpen(false)
    setProjectOpen(false)
    setVariantOpen(false)
  }

  /** 当前工作目录：优先当前会话目录，其次当前项目。 */
  const currentWorkDirectory = (): string | undefined => {
    const current = session()
    return current ? sessionDirectory(current) : selectedProject()?.canonical
  }

  /** 页面桥调起 AI：默认发起一个独立新会话并把最终文本结果返回给页面。 */
  const runPageAI = async (input: string, options?: unknown): Promise<string> => {
    const text = typeof input === "string" ? input.trim() : ""
    if (text.length === 0) throw new Error("提示词不能为空")
    const record =
      typeof options === "object" && options !== null
        ? (options as Record<string, unknown>)
        : {}
    let sessionID =
      typeof record.sessionID === "string" && record.sessionID.trim().length > 0
        ? record.sessionID.trim()
        : undefined
    if (sessionID === undefined) {
      const directory = currentWorkDirectory() ?? workspaceDirectory()
      if (!directory) throw new Error("尚未选择工作目录")
      const model = selected()
      if (!model) throw new Error("请先选择模型")
      const created = await api.createSession({
        model: modelRef(model, selectedVariant()),
        ...(selectedAgent() ? { agent: selectedAgent()!.id } : {}),
        location: { directory },
        metadata: { scene: scene(), source: "page-bridge" },
      })
      sessionID = created.id
      void refreshProjects()
      scheduleSessionsRefresh()
    }
    const targetID = sessionID
    const existing = await api
      .messages(targetID, { limit: 100, order: "desc" })
      .then((page) => new Set(page.data.map((message) => message.id)))
      .catch(() => new Set<string>())
    await api.prompt(targetID, text)
    await api.waitSession(targetID)
    const page = await api.messages(targetID, { limit: 200, order: "asc" })
    const fresh = page.data.filter((message) => !existing.has(message.id))
    const relevant = fresh.length > 0 ? fresh : page.data.slice(-8)
    const replies: string[] = []
    let failure = ""
    for (const message of relevant) {
      if (message.type !== "assistant") continue
      if (message.error?.message) failure = message.error.message
      for (const part of message.content) {
        if (part.type !== "text") continue
        const value = typeof part.text === "string" ? part.text.trim() : ""
        if (value.length > 0) replies.push(value)
      }
    }
    const reply = replies.join("\n\n").trim()
    if (reply.length === 0) throw new Error(failure || "AI 没有返回文本结果")
    return reply
  }



  /** 新会话：保留工作目录、专家和模型，只清空当前对话。 */
  const newChatKeepingContext = () => {
    const directory = currentWorkDirectory()
    newSession()
    // 新会话从空白开始，不继承“新对话”草稿。
    setDraft("")
    saveDraftForKey(NEW_SESSION_KEY, "")
    flushDraft()
    setAttachments([])
    if (!directory) return
    setApiDirectory(directory)
    const project = projects().find((item) => item.canonical === directory)
    if (project) {
      setSelectedProject(project)
      savePreference(PROJECT_STORAGE_KEY, project.id)
      void reloadProjectConfig(directory, true)
      return
    }
    setSelectedProject({
      id: `local:${directory}`,
      canonical: directory,
      label: projectLabelFor(directory),
      created: Date.now(),
      updated: Date.now(),
    })
    void reloadProjectConfig(directory, true)
  }

  /**
   * 所有入口（新对话 / 配置 / 定时任务）共用的重置逻辑：
   * 本质就是「新对话」——清空会话回到空白态，不做任何会话选择/创建；
   * 差异仅在预设的工作目录、专家和落地面板。
   */
  const startFreshChat = (options: {
    readonly panel: SidebarPanel
    readonly agent: AgentChoice | null
    readonly directory?: string
    readonly writeURL: () => void
  }): void => {
    // 进入任务场景时保留工作区与 /work（刷新 /task/.../work 不能丢工作区状态）。
    // 进入任务或应用中心时保留工作区与 /work（刷新不能丢工作区状态）。
    if (workbenchOpen() && options.panel !== "task" && !isConfigSection(options.panel)) {
      setWorkbenchOpen(false)
      setSidebarOpen(sidebarBeforeWorkbench)
      writeWorkbenchHash(false)
    }
    setSelectedProject(null)
    savePreference(PROJECT_STORAGE_KEY, null)
    newSession({ writeURL: false })
    setActivePanel(options.panel)
    setSelectedAgent(options.agent)
    setApiDirectory(options.directory)
    void reloadProjectConfig(options.directory, true)
    options.writeURL()
  }

  const startNewChat = () => {
    setScene("session")
    startFreshChat({
      panel: "chat",
      agent: defaultAgent() ?? null,
      writeURL: () => writeSessionURL(undefined),
    })
    setDraft("")
    saveDraftForKey(NEW_SESSION_KEY, "")
    flushDraft()
    setAttachments([])
    setMentionOpen(false)

    setSelectedAgent(null)
    savePreference(AGENT_STORAGE_KEY, null)

    const chosen = resolveModelByPriority(catalog().models, bootModel(), catalog().defaultModel)
    setSelected(chosen)
    setSelectedVariant(undefined)
    if (chosen) saveModel(chosen)
    else savePreference(MODEL_STORAGE_KEY, null)
  }

  /** 开始对话：纯功能按钮，在当前场景开新对话并把 URL 重置回 /{场景}。 */
  const startChatInScene = (): void => {
    const target = scene()
    if (target === "video") {
      openVideoCenter()
      return
    }
    if (target === "coding") {
      openCodingCenter()
      return
    }
    if (target === "game") {
      openGameCenter()
      return
    }
    if (target === "creative") {
      openCreativeCenter()
      return
    }
    if (target === "testing") {
      openTestingCenter()
      return
    }
    if (target === "task") {
      openTaskCenter()
      return
    }
    // 普通对话：与顶栏「新会话」一致，保留项目、专家和模型，只清空当前对话。
    setScene("session")
    newChatKeepingContext()
  }

  /** Register a directory as an OpenCode project. Idempotent. */
  const registerProject = async (directory: string): Promise<ProjectChoice> => {
    const target = directory.trim()
    await refreshProjects()
    const known = projects().find((project) => project.canonical === target)
    if (known) return known
    // OpenCode resolves a project from the directory itself when there is no
    // VCS marker; a temporary session registers it, then is removed so
    // creating a project does not leave a chat. No git repo is created.
    const bootstrap = await api.createSession({
      title: "工作目录初始化",
      location: { directory: target },
    })
    // Registration is asynchronous inside the SDK; give it a moment instead of
    // returning a placeholder that would never render in the sidebar.
    let project = projects().find((item) => item.canonical === target)
    const deadline = Date.now() + 3_000
    while (!project && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100))
      await refreshProjects()
      project = projects().find((item) => item.canonical === target)
    }
    await api.deleteSession(bootstrap.id).catch(() => undefined)
    await refreshProjects()
    if (!project) throw new Error(`项目注册失败：${target}`)
    return project
  }

  /**
   * Pin a project to the sidebar. "Pinned" is the server-persisted project
   * name, so it survives browser switches and cache clears instead of living
   * in localStorage.
   */
  const pinProjectChoice = async (project: ProjectChoice): Promise<ProjectChoice> => {
    const next = project.label.trim()
    if (next.length === 0) throw new Error("项目名称不能为空")
    const updated = await api.renameProject(project.id, next)
    const label = updated.name ?? next
    const pinned: ProjectChoice = {
      ...project,
      label,
      named: true,
      updated: updated.time.updated,
    }
    setProjects((list) =>
      list.map((item) =>
        item.id === project.id
          ? { ...item, label, named: true, updated: updated.time.updated }
          : item,
      ),
    )
    setSelectedProject((current) => (current?.id === project.id ? pinned : current))
    return pinned
  }

  /** Resolve an agent-supplied directory against the configured project root. */
  const absoluteProjectPath = (directory: string): string => {
    const raw = stripDriveRoot(directory.trim())
    if (isAbsolutePath(raw)) return raw.replace(/[\\/]+$/, "") || "/"
    const root = workspace()
    if (!root) throw new Error("还没有配置项目根目录")
    return `${root.replace(/\/+$/, "")}/${raw.replace(/^\/+|\/+$/g, "")}`
  }

  /**
   * Agent-driven project creation (`ui.create_project`). The project is only
   * registered; it is NOT pinned to the sidebar. Pinning stays an explicit
   * user action ("加入项目"), so new chats and AI work never change the list.
   */
  const createProjectForAgent = async (
    args: CreateProjectArgs,
  ): Promise<CreateProjectResult> => {
    try {
      let target: string
      if (args.directory && args.directory.trim().length > 0) {
        target = absoluteProjectPath(args.directory)
        await api.createDirectory(target)
      } else {
        // 没有指定目录时用预设的 dataRoot，不创建子目录。
        const dataRoot = workspace()
        if (!dataRoot) throw new Error("还没有拿到数据根目录，请稍后重试")
        target = dataRoot
      }
      const project = await registerProject(target)
      // project.updated is not guaranteed for a freshly registered project;
      // refresh explicitly so the manage list is authoritative.
      await refreshProjects()
      return {
        ok: true,
        projectID: project.id,
        directory: project.canonical,
        name: project.label,
      }
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      }
    }
  }

  const selectProject = (project: SidebarProject) => {
    // 显式选择项目后，工作区根目录必须等于该项目：清掉可能残留的旧目录覆盖。
    setWorkbenchDirectory(undefined)
    if (activePanel() === "task") {
      // 任务页选项目只决定新任务的落点，停留在任务总览，不切到普通对话。
      setSelectedProject(project)
      savePreference(PROJECT_STORAGE_KEY, project.id)
      setApiDirectory(project.canonical)
      void reloadProjectConfig(project.canonical, true)
      return
    }

    const current = session()
    setSelectedProject(project)
    savePreference(PROJECT_STORAGE_KEY, project.id)
    setApiDirectory(project.canonical)
    void reloadProjectConfig(project.canonical, true)
    setActivePanel("chat")

    if (scene() === "video") {
      openVideoWorkspace(project.canonical)
      return
    }

    // 点击项目总是进入该目录下的新对话，不加载历史会话。
    if (current === null) return
    newSession()
  }

  const renameProject = async (project: SidebarProject, name: string) => {
    try {
      const updated = await api.renameProject(project.id, name)
      const label = updated.name ?? name
      setProjects((list) =>
        list.map((item) =>
          item.id === project.id
            ? { ...item, label, named: true, updated: updated.time.updated }
            : item,
        ),
      )
      setSelectedProject((current) =>
        current?.id === project.id
          ? { ...current, label, named: true, updated: updated.time.updated }
          : current,
      )
    } catch (error) {
      toast(friendlyError(error, "重命名失败"))
      throw error
    }
  }

  /** 加入项目（收藏）：给项目起一个名字，它就会常驻左侧栏。 */
  const pinProject = async (project: SidebarProject): Promise<void> => {
    try {
      await pinProjectChoice(project)
    } catch (error) {
      toast(friendlyError(error, "加入项目失败"))
      throw error
    }
  }

  /** 取消收藏：清空名字，项目回到“未收藏”状态，但目录和会话都不动。 */
  const unpinProject = async (project: SidebarProject): Promise<void> => {
    try {
      const updated = await api.renameProject(project.id, "")
      const label = projectLabelFor(project.canonical)
      setProjects((list) =>
        list.map((item) =>
          item.id === project.id
            ? { ...item, label, named: false, updated: updated.time.updated }
            : item,
        ),
      )
      setSelectedProject((current) =>
        current?.id === project.id
          ? { ...current, label, named: false, updated: updated.time.updated }
          : current,
      )
    } catch (error) {
      toast(friendlyError(error, "取消收藏失败"))
      throw error
    }
  }

  /** 最近工作：加载该项目最新的一条会话并按其场景还原；无会话时退回该项目的新对话。 */
  const openRecentProject = (project: RecentWorkProject): void => {
    const latest = sessions()
      .filter((info) => {
        const directory = sessionDirectory(info)
        return directory !== undefined && normalizeDir(directory) === normalizeDir(project.canonical)
      })
      .sort((left, right) =>
        (right.time.updated ?? right.time.created ?? 0) - (left.time.updated ?? left.time.created ?? 0),
      )[0]
    if (latest === undefined) {
      selectProject(project)
      return
    }
    const target = sceneOfSession(latest)
    setScene(target)
    setActivePanel(target === "app" ? "agents" : "chat")
    void openSession(latest)
  }

  /** 侧栏入口统一先清掉 ?path=：后续 writeRoute 读到的 current.path 为空，写出的 URL 不再带定位。 */
  const enterSidebar = (action: () => void): void => {
    writePathQuery(undefined)
    action()
  }

  /** 最近工作的重命名：把显示名写到该目录所有会话的 metadata。 */
  const renameRecentProject = async (project: RecentWorkProject, name: string): Promise<void> => {
    const targets = sessions().filter((info) => {
      const directory = sessionDirectory(info)
      return directory !== undefined && normalizeDir(directory) === normalizeDir(project.canonical)
    })
    try {
      await Promise.all(
        targets.map((info) =>
          api.updateSessionMetadata(info.id, {
            ...(info.metadata ?? {}),
            workLabel: name,
          }),
        ),
      )
      setAllSessions((list) =>
        list.map((info) =>
          targets.some((item) => item.id === info.id)
            ? { ...info, metadata: { ...(info.metadata ?? {}), workLabel: name } }
            : info,
        ),
      )
    } catch (error) {
      toast(friendlyError(error, "重命名失败"))
      throw error
    }
  }

  /** 回收站：归档/恢复父会话时，子会话一起跟随。 */
  const archiveSessionTree = async (info: SessionInfo, archived: boolean): Promise<void> => {
    setApiDirectory(sessionDirectory(info))
    await api.archiveSession(info.id, archived)
    const children = await api
      .sessions({ parentID: info.id, limit: 100, archived: !archived })
      .catch(() => [])
    for (const child of children) await archiveSessionTree(child, archived)
  }

  /** 最近列表的「删除」= 移入回收站，可从回收站恢复。 */
  const deleteRecentSession = async (info: SessionInfo) => {
    try {
      await archiveSessionTree(info, true)
      setAllSessions((list) => list.filter((item) => item.id !== info.id))
      // 移入回收站后回到“新对话”默认态：项目选择不能停留在已移除会话的工作目录。
      if (session()?.id === info.id) startNewChat()
    } catch (error) {
      toast(friendlyError(error, "移入回收站失败"))
      throw error
    }
  }

  /** 最近工作的移除：给该目录所有会话打隐藏标记；不删物理目录，会话仍可从历史访问。 */
  const deleteRecentProject = async (project: RecentWorkProject): Promise<void> => {
    const targets = sessions().filter((info) => {
      const directory = sessionDirectory(info)
      return directory !== undefined && normalizeDir(directory) === normalizeDir(project.canonical)
    })
    try {
      await Promise.all(
        targets.map((info) =>
          api.updateSessionMetadata(info.id, {
            ...(info.metadata ?? {}),
            workHidden: true,
          }),
        ),
      )
      setAllSessions((list) =>
        list.map((info) =>
          targets.some((item) => item.id === info.id)
            ? { ...info, metadata: { ...(info.metadata ?? {}), workHidden: true } }
            : info,
        ),
      )
    } catch (error) {
      toast(friendlyError(error, "移除失败"))
      throw error
    }
  }

  const restoreSession = async (info: SessionInfo): Promise<void> => {
    try {
      await archiveSessionTree(info, false)
      setRecycleSessions((list) => list.filter((item) => item.id !== info.id))
      await refreshSessions()
    } catch (error) {
      toast(friendlyError(error, "恢复失败"))
      throw error
    }
  }

  /** 回收站里的「彻底删除」才是硬删除。 */
  const purgeSession = async (info: SessionInfo): Promise<void> => {
    setApiDirectory(sessionDirectory(info))
    await api.deleteSession(info.id)
    setAllSessions((list) => list.filter((item) => item.id !== info.id))
    setRecycleSessions((list) => list.filter((item) => item.id !== info.id))
    if (session()?.id === info.id) startNewChat()
  }

  const emptyRecycleBin = async (): Promise<void> => {
    const archived = [...recycleSessions()]
    for (const info of archived) {
      setApiDirectory(sessionDirectory(info))
      await api.deleteSession(info.id)
    }
    setRecycleSessions([])
    setAllSessions((list) => list.filter((item) => !archived.some((info) => info.id === item.id)))
    if (session() && archived.some((info) => info.id === session()!.id)) startNewChat()
  }

  const lastUserMessage = () =>
    [...messages()].reverse().find((message) => message.type === "user")

  /**
   * 对齐 TUI 的 undo：取回退边界之前最后一条用户消息；边界即已 stage 的锚点，
   * 连续 undo 会逐条往前退。未送达（还在 inbox）的消息走撤回而非 revert。
   */
  const undoLast = async () => {
    const boundary = revertBoundary()
    const eligible = messages().filter(
      (message) => message.type === "user" && (!boundary || message.id < boundary),
    )
    const target = eligible.at(-1)
    if (!target) {
      toast("没有可撤销的消息")
      return
    }
    const current = session()
    if (!current) return
    // 未送达的 prompt 没有历史可回退：撤回 inbox + 把文本放回草稿。
    if (inbox().some((item) => item.id === target.id)) {
      try {
        await api.cancelInbox(current.id, target.id)
        const text = target.type === "user" ? (target.text ?? "") : ""
        if (text) {
          updateDraft(text)
        }
        await refreshInbox(current.id)
        queueMicrotask(() => composerInput?.focus())
      } catch (error) {
        toast(friendlyError(error, "撤回失败"))
      }
      return
    }
    void revertTo(target.id)
  }

  const lastAssistantText = () => {
    for (let index = messages().length - 1; index >= 0; index -= 1) {
      const message = messages()[index]
      if (message?.type !== "assistant") continue
      return message.content
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join("\n")
    }
    return ""
  }

  const exportSession = () => {
    const current = session()
    const title = current?.title ?? "会话"
    const parts: string[] = [`# ${title}`, ""]
    for (const message of messages()) {
      if (message.type === "user") {
        parts.push("## 你", "", message.text, "")
      } else if (message.type === "assistant") {
        const text = message.content
          .filter((part) => part.type === "text")
          .map((part) => part.text)
          .join("\n")
        if (text.trim().length > 0) {
          parts.push(`## ${message.agent} · ${message.model.id}`, "", text, "")
        }
      } else if (message.type === "shell") {
        parts.push("## Shell", "", "```bash", message.command, "```", "")
        if (message.output?.output) parts.push("```text", message.output.output, "```", "")
      }
    }
    const blob = new Blob([parts.join("\n")], { type: "text/markdown;charset=utf-8" })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement("a")
    anchor.href = url
    anchor.download = `${title.replace(/[\\/:*?"<>|]/g, "_") || "session"}.md`
    anchor.click()
    URL.revokeObjectURL(url)
  }

  const pickFiles = (): Promise<File[]> =>
    new Promise((resolve) => {
      const input = document.createElement("input")
      input.type = "file"
      input.multiple = true
      input.onchange = () => resolve(Array.from(input.files ?? []))
      input.click()
    })

  const exitApp = () => {
    if (props.onExit) {
      props.onExit()
      return
    }
    window.close()
    toast("浏览器阻止了自动关闭，请手动关闭标签页")
  }

  const localCommands = (): readonly PaletteCommand[] => [
    {
      name: "connect",
      description: "连接服务商",
      detail: "输入 API Key 连接",
      aliases: ["login", "auth"],
      builtin: true,
      run: () => {
        if (catalog().integrations.length === 0) void refreshCatalog()
        setModelsInitialView("manage")
        setModelsOpen(true)
      },
    },
    {
      name: "new",
      description: "新建会话",
      detail: "创建一个空白会话",
      builtin: true,
      run: newSession,
    },
    {
      name: "undo",
      description: "撤销上一轮",
      detail: "回退最近一条用户消息",
      builtin: true,
      run: () => void undoLast(),
    },
    {
      name: "redo",
      description: "恢复撤销",
      detail: "清除当前回退边界",
      builtin: true,
      run: () => {
        const current = session()
        if (!current) return
        void api.clearRevert(current.id).then(
          async () => {
            const info = await api.sessionInfo(current.id).catch(() => null)
            if (info && session()?.id === current.id) setSession(withRevert(session()!, info.revert))
            await refreshSession(current.id)
          },
          (error) => toast(friendlyError(error, "恢复失败")),
        )
      },
    },
    {
      name: "compact",
      description: "压缩上下文",
      detail: "生成摘要，腾出空间",
      builtin: true,
      run: () => {
        const current = session()
        if (!current) {
          toast("请先创建会话")
          return
        }
        void api.compactSession(current.id).then(
          () => {
            void refreshInbox(current.id)
          },
          (error) => toast(friendlyError(error, "压缩失败")),
        )
      },
    },
    {
      name: "context",
      description: "上下文明细",
      detail: "查看当前生效的上下文消息",
      builtin: true,
      run: () => {
        const current = session()
        if (!current) {
          toast("请先创建会话")
          return
        }
        setContextOpen(true)
        setContextMessagesOpen(true)
        loadContextMessages()
      },
    },
    {
      name: "fork",
      description: "Fork 会话",
      detail: "复制当前会话的全部历史",
      builtin: true,
      run: () => {
        const current = session()
        if (!current) {
          toast("请先创建会话")
          return
        }
        void api.forkSession(current.id).then(
          async (forked) => {
            await openSession(forked)
            await refreshSessions()
          },
          (error) => toast(friendlyError(error, "Fork 失败")),
        )
      },
    },
    {
      name: "export",
      description: "导出会话",
      detail: "下载为 Markdown",
      builtin: true,
      run: exportSession,
    },
    {
      name: "open",
      description: "打开会话或工作目录",
      detail: "选择会话 / 工作目录",
      builtin: true,
      run: () => openProjectPicker(),
    },
    {
      name: "mcp",
      description: "MCP 服务",
      detail: "连接 / 断开 MCP",
      builtin: true,
      run: () => openCommandPanel("mcp"),
    },
    {
      name: "settings",
      description: "设置",
      detail: "MCP、技能、专家与权限",
      builtin: true,
      run: () => openSettings("mcp"),
    },
    {
      name: "reload",
      description: "重载配置",
      detail: "刷新模型、专家、技能与指令",
      builtin: true,
      run: () => {
        const current = session()
        const directory = current ? sessionDirectory(current) : selectedProject()?.canonical
        toast("正在重载配置…")
        void reloadProjectConfig(directory, true).then(() => {
        })
      },
    },
    {
      name: "session",
      description: "切换会话",
      detail: "打开最近会话列表",
      builtin: true,
      run: openCurrentHistory,
    },
    {
      name: "sessions",
      description: "历史会话",
      detail: "打开会话列表",
      builtin: true,
      run: openCurrentHistory,
    },
    {
      name: "children",
      description: "子会话",
      detail: "查看或切换当前会话的子代理",
      aliases: ["subagents", "child"],
      builtin: true,
      run: () => {
        if (children().length === 0) {
          toast("当前没有子会话")
          return
        }
        setChildMenuOpen(true)
      },
    },
    {
      name: "parent",
      description: "返回主会话",
      detail: "从子会话回到所属主会话",
      aliases: ["back"],
      builtin: true,
      run: () => {
        if (session()?.parentID === undefined) {
          toast("当前已是主会话")
          return
        }
        void backToParent()
      },
    },
    {
      name: "status",
      description: "当前状态",
      detail: "查看会话、专家、模型、运行态",
      builtin: true,
      run: () => openInfo("status"),
    },
    {
      name: "copy",
      description: "复制最后回复",
      detail: "复制最后一条助手正文",
      builtin: true,
      run: () => {
        const text = lastAssistantText()
        if (text.trim().length === 0) {
          toast("没有可复制的回复")
          return
        }
        void navigator.clipboard.writeText(text).then(
          () => undefined,
          () => toast("复制失败：剪贴板不可用"),
        )
      },
    },
    {
      name: "agent",
      description: "选择专家",
      detail: "打开专家选择",
      aliases: ["agents"],
      builtin: true,
      run: openAgentPicker,
    },
    {
      name: "model",
      description: "选择模型",
      detail: "打开模型选择",
      aliases: ["models"],
      builtin: true,
      run: () => {
        setModelsInitialView("models")
        setModelsOpen(true)
      },
    },
    {
      name: "auth",
      description: "连接服务商",
      detail: "打开服务商凭据管理",
      builtin: true,
      run: () => {
        setModelsInitialView("manage")
        setModelsOpen(true)
      },
    },
    {
      name: "login",
      description: "登录 / 连接",
      detail: "打开服务商凭据管理",
      builtin: true,
      run: () => {
        setModelsInitialView("manage")
        setModelsOpen(true)
      },
    },
    {
      name: "cd",
      description: "切换工作目录",
      detail: "仅新对话时可切换",
      builtin: true,
      run: () => openProjectPicker(),
    },
    {
      name: "project",
      description: "打开工作目录",
      detail: "选择新对话的工作目录",
      builtin: true,
      run: () => openProjectPicker(),
    },
    {
      name: "projects",
      description: "打开工作目录",
      detail: "选择新对话的工作目录",
      builtin: true,
      run: () => openProjectPicker(),
    },
    {
      name: "clear",
      description: "清空会话",
      detail: "开始一个空白会话",
      builtin: true,
      run: () => {
        newSession()
      },
    },
    {
      name: "continue",
      description: "切换会话",
      detail: "打开最近会话列表",
      builtin: true,
      run: openCurrentHistory,
    },
    {
      name: "resume",
      description: "恢复会话",
      detail: "打开最近会话列表",
      builtin: true,
      run: openCurrentHistory,
    },
    {
      name: "editor",
      description: "打开文件",
      detail: "选择文件加入上下文",
      builtin: true,
      run: () => {
        void pickFiles().then((files) => void addAttachments(files))
      },
    },
    {
      name: "variants",
      description: "选择模型变体",
      detail: "打开变体选择",
      aliases: ["thinking", "effort"],
      builtin: true,
      run: openVariants,
    },
    {
      name: "skills",
      description: "技能",
      detail: "选择技能并填入输入框",
      aliases: ["skill"],
      builtin: true,
      run: () => setSkillPickerOpen(true),
    },
    {
      name: "mcps",
      description: "MCP 服务",
      detail: "连接 / 断开 MCP",
      builtin: true,
      run: () => openSettings("mcp"),
    },
    {
      name: "plugins",
      description: "插件",
      detail: "查看与管理已加载插件",
      builtin: true,
      run: () => openCommandPanel("plugins"),
    },
    {
      name: "stats",
      description: "使用统计",
      detail: "查看当前会话的消息、用量与成本",
      builtin: true,
      run: () => openInfo("stats"),
    },
    {
      name: "assets",
      description: "会话产物",
      detail: "查看当前会话的图片 / 视频 / 音频 / 文档",
      builtin: true,
      run: () => openInfo("assets"),
    },
    {
      name: "jobs",
      description: "后台任务",
      detail: "查看并取消当前会话的后台任务",
      builtin: true,
      run: () => openInfo("status"),
    },
    {
      name: "usage",
      description: "用量概览",
      detail: "查看本地会话的 token、成本与活跃度",
      builtin: true,
      run: () => openInfo("usage"),
    },
    {
      name: "help",
      description: "帮助",
      detail: "查看指令输入方式",
      builtin: true,
      run: () => toast("输入 / 打开指令，↑↓ 选择，Enter 执行；@ 提及专家/文件/技能"),
    },
    {
      name: "highlights",
      description: "版本亮点",
      detail: "查看当前版本要点",
      builtin: true,
      run: () => toast("多模型 · 对话分支 · 队列 · 表单 · 本地优先"),
    },
    {
      name: "btw",
      description: "BTW 一次性回答",
      detail: "不写入会话历史",
      builtin: true,
      run: () => toast("直接输入问题即可，不会写入当前会话"),
    },
    {
      name: "pair",
      description: "配对设备",
      detail: "当前设备已连接",
      builtin: true,
      run: () => toast("当前设备已连接，无需配对"),
    },
    {
      name: "exit",
      description: "退出应用",
      detail: "关闭当前标签页",
      builtin: true,
      run: exitApp,
    },
    {
      name: "q",
      description: "退出应用",
      detail: "关闭当前标签页",
      builtin: true,
      run: exitApp,
    },
    {
      name: "quit",
      description: "退出应用",
      detail: "关闭当前标签页",
      builtin: true,
      run: exitApp,
    },
  ]

  const allCommands = (): readonly PaletteCommand[] => [
    ...localCommands(),
    ...commands().map((command) => ({
      name: command.name,
      description: command.description ?? "自定义指令",
      run: () => {
        updateDraft(`/${command.name} `)
        setCommandDismissed(true)
        queueMicrotask(() => composerInput?.focus())
      },
    })),
  ]

  const commandMatch = createMemo(() => {
    const value = draft()
    if (!value.startsWith("/") || value.includes("\n")) return []
    const body = value.slice(1)
    if (body.includes(" ")) return []
    const needle = body.toLowerCase()
    return allCommands()
      .filter(
        (command) =>
          needle.length === 0 ||
          command.name.toLowerCase().includes(needle) ||
          (command.aliases ?? []).some((alias) => alias.toLowerCase().includes(needle)) ||
          command.description.toLowerCase().includes(needle),
      )
      .slice(0, 60)
  })

  const commandOpen = () => !commandDismissed() && commandMatch().length > 0

  const keepActiveVisible = (menu: HTMLDivElement | undefined) => {
    if (!menu) return
    const active = menu.querySelector<HTMLElement>(".command-item.is-active")
    if (!active) return
    const menuRect = menu.getBoundingClientRect()
    const activeRect = active.getBoundingClientRect()
    const pad = 6
    if (activeRect.top < menuRect.top + pad) {
      menu.scrollTop -= menuRect.top + pad - activeRect.top
    } else if (activeRect.bottom > menuRect.bottom - pad) {
      menu.scrollTop += activeRect.bottom - (menuRect.bottom - pad)
    }
  }

  createEffect(() => {
    const length = commandMatch().length
    if (length === 0) return
    setCommandIndex((current) => (current >= length ? 0 : current))
  })

  createEffect(() => {
    commandIndex()
    commandMatch().length
    if (!commandOpen()) return
    requestAnimationFrame(() => keepActiveVisible(commandMenuEl))
  })

  createEffect(() => {
    mentionIndex()
    mentionItems().length
    if (!mentionOpen()) return
    requestAnimationFrame(() => keepActiveVisible(mentionMenuEl))
  })

  const chooseCommand = (command: PaletteCommand) => {
    setCommandDismissed(false)
    command.run()
    if (command.builtin) clearDraft()
  }

  const openSettings = (
    tab: "mcp" | "skills" | "agents" | "permissions" | "plugins" = "mcp",
  ) => {
    setSettingsTab(tab)
    setSettingsOpen(true)
  }

  const openInfo = (mode: InfoMode) => {
    setInfoMode(mode)
    setInfoOpen(true)
    setCommandDismissed(true)
  }

  const openCommandPanel = (kind: CommandPanelKind) => {
    setCommandPanelKind(kind)
    setCommandPanelOpen(true)
    setCommandDismissed(true)
  }

  const mentionItems = createMemo<readonly MentionItem[]>(() => {
    const needle = mentionQuery().trim().toLowerCase()
    const matches = (text: string) => needle.length === 0 || text.toLowerCase().includes(needle)
    const items: MentionItem[] = []
    for (const agent of agents()) {
      if (!matches(`${agent.name} ${agent.description ?? ""}`)) continue
      items.push({
        kind: "agent",
        id: `agent:${agent.id}`,
        label: agent.name,
        ...(agent.description ? { detail: agent.description } : {}),
        value: agent.name,
      })
    }
    for (const file of mentionFiles()) {
      if (!matches(`${file.label} ${file.value}`)) continue
      items.push(file)
    }
    for (const skill of skills()) {
      if (!matches(`${skill.id} ${skill.name} ${skill.description ?? ""}`)) continue
      items.push({
        kind: "skill",
        id: `skill:${skill.id}`,
        label: skill.id,
        detail: skill.description ?? skill.name,
        value: skill.id,
      })
    }
    return items.slice(0, 10)
  })

  const syncMention = (value: string) => {
    const match = /(?:^|\s)@([^\s@]*)$/.exec(value)
    if (!match) {
      setMentionOpen(false)
      window.clearTimeout(mentionTimer)
      return
    }
    const query = match[1] ?? ""
    setMentionOpen(true)
    setMentionQuery(query)
    setMentionIndex(0)
    window.clearTimeout(mentionTimer)
    if (query.trim().length === 0) {
      setMentionFiles([])
      return
    }
    mentionTimer = window.setTimeout(() => {
      void api
        .findFiles(query.trim())
        .then((entries) => {
          const base = selectedProject()?.canonical ?? projects()[0]?.canonical ?? ""
          setMentionFiles(
            entries
              .filter((entry) => entry.type === "file")
              .slice(0, 8)
              .map((entry) => ({
                kind: "file" as const,
                id: `file:${entry.path}`,
                label: entry.path.split("/").filter(Boolean).pop() ?? entry.path,
                detail: entry.path,
                value: entry.path,
                ...(base
                  ? { uri: `file://${base.replace(/\/$/, "")}/${entry.path}` }
                  : {}),
              })),
          )
        })
        .catch(() => setMentionFiles([]))
    }, 160)
  }

  const chooseMention = (item: MentionItem) => {
    const value = draft()
    const query = mentionQuery()
    const at = value.lastIndexOf(`@${query}`)
    if (at < 0) return
    const next = `${value.slice(0, at)}@${item.value} ${value.slice(at + query.length + 1)}`
    updateDraft(next)
    setMentionOpen(false)
    if (item.kind === "file") {
      setKnownFiles((current) =>
        current.some((file) => file.value === item.value) ? current : [...current, item],
      )
    }
    queueMicrotask(() => composerInput?.focus())
  }

  const queueItems = createMemo(() =>
    inbox().filter(
      (item): item is Extract<SessionInboxInfo, { type: "user" }> => item.type === "user",
    ),
  )

  const runningChildren = createMemo<readonly SessionInfo[]>(() => {
    statusTick()
    return children().filter((child) => {
      const status = sessionStatusOf(child.id)
      return status === "working" || status === "asking"
    })
  })

  const statusOf = (sessionID: string): SessionStatus | null => {
    statusTick()
    return sessionStatusOf(sessionID)
  }

  /**
   * 对齐 TUI：只要本轮有运行中的工作（模型执行 / 工具调用 / 队列投递）就提供 Ctrl+B 后台入口；
   * 是否真的存在可后台化的前台工具由内核 `session.background` 判断，前端不裁剪能力。
   */
  const hasBlockingTool = createMemo(() => {
    for (const message of messages()) {
      if (message.type !== "assistant") continue
      for (const part of message.content) {
        if (part.type !== "tool") continue
        if (part.state.status !== "running" && part.state.status !== "streaming") continue
        const name = part.name.split(".").pop()?.toLowerCase() ?? ""
        if (
          name === "shell" ||
          name === "bash" ||
          name === "execute" ||
          name === "codemode" ||
          name === "image_generate" ||
          name === "video_generate" ||
          name === "generate_image" ||
          name === "generate_video"
        ) {
          return true
        }
      }
    }
    return false
  })
  const isRunningWork = (): boolean =>
    currentStatus() === "working" || sending() || hasBlockingTool()

  createEffect(() => {
    const current = session()
    statusTick()
    window.clearTimeout(childrenTimer)
    if (!current || current.parentID !== undefined) {
      setChildren([])
      return
    }
    childrenTimer = window.setTimeout(() => void refreshChildren(), 350)
  })

  const openChild = (child: SessionInfo): void => {
    setActivePanel("chat")
    void openSession(child)
  }

  const backToParent = async (): Promise<void> => {
    const parentID = session()?.parentID
    if (!parentID) return
    try {
      const parent = await api.sessionInfo(parentID)
      await openSession(parent)
    } catch (error) {
      toast(friendlyError(error, "主会话打开失败"))
    }
  }

  const stopChild = async (child: SessionInfo): Promise<void> => {
    try {
      await api.interrupt(child.id)
      window.setTimeout(() => void refreshChildren(), 300)
    } catch (error) {
      toast(friendlyError(error, "停止子代理失败"))
    }
  }

  /**
   * The active session's own status. Idle is deliberately `null`: the topbar
   * shows nothing when there is nothing to report instead of a meaningless
   * "对话空闲" badge.
   */
  const currentStatus = createMemo<SessionStatus | null>(() => {
    statusTick()
    const current = session()
    if (!current) return null
    const status = sessionStatusOf(current.id)
    if (forms().length > 0 || permissions().length > 0 || status === "asking") return "asking"
    if (sending() || status === "working") return "working"
    return null
  })

  /** 吉祥物情感：错误 > 成功闪现 > 等待 > 工作中 > 空闲。 */
  const mascotMood = createMemo<"idle" | "working" | "asking" | "happy" | "sad">(() => {
    if (errorNotice().length > 0) return "sad"
    if (mascotFlash() === "happy") return "happy"
    const status = currentStatus()
    if (status === "asking") return "asking"
    if (status === "working") return "working"
    return "idle"
  })

  /** token 数压缩显示：1.2M / 45.3K / 900。 */
  const compactTokens = (value: number): string => {
    if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
    if (value >= 100_000) return `${(value / 1_000).toFixed(0)}K`
    if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`
    return String(value)
  }

  // 上下文用量浮层：打开时按当前会话拉取一次，可手动刷新。
  const [contextOpen, setContextOpen] = createSignal(false)
  const [contextUsage, setContextUsage] = createSignal<ContextUsageInfo | null>(null)
  const [contextLoading, setContextLoading] = createSignal(false)
  const [contextError, setContextError] = createSignal("")
  const [contextMessagesOpen, setContextMessagesOpen] = createSignal(false)
  const [contextMessages, setContextMessages] = createSignal<readonly SessionMessageInfo[] | null>(null)
  const [contextMessagesLoading, setContextMessagesLoading] = createSignal(false)
  const [contextMessagesError, setContextMessagesError] = createSignal("")
  const loadContextMessages = (): void => {
    const current = session()
    if (!current) return
    setContextMessagesLoading(true)
    setContextMessagesError("")
    api
      .contextMessages(current.id)
      .then((list) => setContextMessages(list))
      .catch((cause: unknown) =>
        setContextMessagesError(cause instanceof Error ? cause.message : "加载上下文明细失败"),
      )
      .finally(() => setContextMessagesLoading(false))
  }
  const toggleContextMessages = (): void => {
    if (contextMessagesOpen()) {
      setContextMessagesOpen(false)
      return
    }
    setContextMessagesOpen(true)
    if (contextMessages() === null) loadContextMessages()
  }
  const loadContextUsage = (): void => {
    const current = session()
    if (!current) return
    setContextLoading(true)
    setContextError("")
    api
      .contextUsage(current.id)
      .then((info) => setContextUsage(info))
      .catch((cause: unknown) =>
        setContextError(cause instanceof Error ? cause.message : "加载上下文用量失败"),
      )
      .finally(() => setContextLoading(false))
  }
  let contextUsageTimer: number | undefined
  /** 静默刷新（徽标圆环用）：不触发浮层的加载态。 */
  const refreshContextUsage = (): void => {
    const current = session()
    if (!current) return
    api
      .contextUsage(current.id)
      .then((info) => setContextUsage(info))
      .catch(() => undefined)
  }
  /** AI 执行期间的上下文用量自动刷新：最多每 800ms 拉取一次。 */
  const scheduleContextUsageRefresh = (): void => {
    if (contextUsageTimer !== undefined) return
    contextUsageTimer = window.setTimeout(() => {
      contextUsageTimer = undefined
      refreshContextUsage()
    }, 800)
  }
  onCleanup(() => {
    window.clearTimeout(contextUsageTimer)
    window.clearTimeout(workspaceAutoRefreshTimer)
  })
  createEffect(() => {
    const current = session()?.id
    setContextUsage(null)
    setContextMessages(null)
    setContextMessagesOpen(false)
    setContextMessagesError("")
    if (current) refreshContextUsage()
  })
  let usageAnchor: HTMLDivElement | undefined
  let usagePopover: HTMLDivElement | undefined
  // 点击弹窗与触发按钮之外的任何位置都关闭（真实指针事件，不依赖遮罩层）。
  onMount(() => {
    const onPointerDown = (event: PointerEvent): void => {
      if (!contextOpen()) return
      const target = event.target
      if (!(target instanceof Node)) return
      if (usagePopover?.contains(target) || usageAnchor?.contains(target)) return
      setContextOpen(false)
    }
    document.addEventListener("pointerdown", onPointerDown, true)
    onCleanup(() => document.removeEventListener("pointerdown", onPointerDown, true))
  })
  const [compacting, setCompacting] = createSignal(false)
  /** 上下文压缩：与服务端 /compact 命令一致，生成摘要并腾出窗口空间。 */
  const compactContext = async (): Promise<void> => {
    const current = session()
    if (!current || compacting()) return
    setCompacting(true)
    try {
      await api.compactSession(current.id)
      setContextOpen(false)
      toast("已提交上下文压缩")
      void refreshInbox(current.id)
    } catch (error) {
      toast(friendlyError(error, "压缩失败"))
    } finally {
      setCompacting(false)
    }
  }
  const toggleContextPopover = (): void => {
    if (contextOpen()) {
      setContextOpen(false)
      return
    }
    setContextOpen(true)
    setContextUsage(null)
    loadContextUsage()
  }
  /** 上下文窗口上限：优先服务端测得值，缺失时回退到当前模型的配置上限。 */
  const contextLimit = (): number => {
    const limit = contextUsage()?.window.limit ?? 0
    if (limit > 0) return limit
    return selected()?.limit.context ?? 0
  }
  const CONTEXT_BUCKETS: Readonly<Record<string, { label: string; color: string }>> = {
    baseline: { label: "系统提示词", color: "#8b7cf6" },
    chat: { label: "对话消息", color: "#4f9cf9" },
    shell: { label: "Shell 命令", color: "#f59e0b" },
    files: { label: "文件内容", color: "#10b981" },
    media: { label: "媒体附件", color: "#ec4899" },
    reasoning: { label: "推理", color: "#a78bfa" },
    compaction: { label: "上下文压缩", color: "#94a3b8" },
    skills: { label: "技能", color: "#14b8a6" },
    agents: { label: "子智能体", color: "#f97316" },
    agents_global: { label: "全局智能体", color: "#fb923c" },
    agents_local: { label: "项目智能体", color: "#fdba74" },
    mcp: { label: "MCP 工具", color: "#e11d48" },
    cm_catalog: { label: "工具目录", color: "#64748b" },
    notices: { label: "提示信息", color: "#a1a1aa" },
    codemode: { label: "代码模式", color: "#0ea5e9" },
  }
  const bucketLabel = (id: string): string => CONTEXT_BUCKETS[id]?.label ?? id
  const bucketColor = (id: string): string => CONTEXT_BUCKETS[id]?.color ?? "#cbd5e1"
  /** 进度条分段：各分桶按窗口上限占比，分桶之外的已测差额归入「其它」。 */
  const contextSegments = createMemo(() => {
    const usage = contextUsage()
    const limit = contextLimit()
    if (!usage || limit <= 0) return []
    const buckets = usage.buckets.filter((bucket) => bucket.tokens > 0)
    const total = buckets.reduce((sum, bucket) => sum + bucket.tokens, 0)
    const segments = buckets
      .slice()
      .sort((left, right) => right.tokens - left.tokens)
      .map((bucket) => ({
        id: bucket.id,
        label: bucketLabel(bucket.id),
        color: bucketColor(bucket.id),
        tokens: bucket.tokens,
        width: Math.min(100, (bucket.tokens / limit) * 100),
      }))
    const other = Math.max(0, usage.window.measured - total)
    if (other > 0) {
      segments.push({ id: "other", label: "其它", color: "#cbd5e1", tokens: other, width: (other / limit) * 100 })
    }
    return segments
  })
  /** 上下文占用比例 0–1，用于顶栏圆环。 */
  const contextRatio = (): number => {
    const limit = contextLimit()
    if (limit <= 0) return 0
    return Math.min(1, (contextUsage()?.window.measured ?? 0) / limit)
  }
  const RING_RADIUS = 6
  const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS
  const ringColor = (): string => {
    const ratio = contextRatio()
    if (ratio >= 0.85) return "#ef4444"
    if (ratio >= 0.6) return "#f59e0b"
    return "var(--accent)"
  }
  /** 本次请求的缓存命中率：命中读取 /（命中读取 + 新增输入）。 */
  const cacheHitRate = (): number => {
    const last = contextUsage()?.cache.last
    if (!last) return 0
    const total = last.cacheRead + last.input
    return total > 0 ? last.cacheRead / total : 0
  }
  const contextBuckets = createMemo(() =>
    [...(contextUsage()?.buckets ?? [])]
      .filter((bucket) => bucket.tokens > 0)
      .sort((left, right) => right.tokens - left.tokens),
  )
  const contextPercent = (): string => {
    const limit = contextLimit()
    if (limit <= 0) return "—"
    return `${Math.min(100, ((contextUsage()?.window.measured ?? 0) / limit) * 100).toFixed(2)}%`
  }

  /** 当前会话本次运行的毫秒数；无运行返回 0。 */
  const elapsedMs = (): number => {
    const current = session()
    if (!current) return 0
    const started = runStarts().get(current.id)
    if (started === undefined) return 0
    return Math.max(0, clock() - started)
  }

  const elapsedLabel = (): string => formatElapsedFull(elapsedMs())

  createEffect(() => {
    const current = session()
    if (!current) return
    const active = currentStatus() !== null
    const busy = current.time?.busy
    const authoritative = typeof busy === "number" && busy > 0 ? busy : 0
    setRunStarts((previous) => {
      const existing = previous.get(current.id)
      if (active) {
        // A later run may have started while this session was in the
        // background; keep the newest authoritative busy timestamp.
        const start = Math.max(existing ?? 0, authoritative) || Date.now()
        if (existing === start) return previous
        const next = new Map(previous)
        next.set(current.id, start)
        return next
      }
      if (existing === undefined) return previous
      const next = new Map(previous)
      next.delete(current.id)
      return next
    })
  })

  onMount(() => {
    const stopStatus = subscribeSessionStatus(() => setStatusTick((value) => value + 1))
    onCleanup(stopStatus)
  })

  // The run clock is only read while a session is active; ticking every second
  // in the background kept the renderer awake for no visible output.
  createEffect(() => {
    if (currentStatus() === null) return
    setClock(Date.now())
    const timer = window.setInterval(() => setClock(Date.now()), 1000)
    onCleanup(() => window.clearInterval(timer))
  })

  const steerInbox = async (inboxID: string) => {
    const current = session()
    if (!current) return
    try {
      await api.updateInbox(current.id, inboxID, "steer")
    } catch {
      // 插队失败保持静默：排队项仍可用「取消」处理，不反复弹出错误。
    }
    // 无论成功与否都刷新，清掉已失效的排队项。
    await refreshInbox(current.id)
  }

  const cancelInbox = async (inboxID: string) => {
    const current = session()
    if (!current) return
    try {
      await api.cancelInbox(current.id, inboxID)
      await refreshInbox(current.id)
    } catch (error) {
      toast(friendlyError(error, "取消失败"))
    }
  }

  const stop = async () => {
    resetEsc()
    const current = session()
    window.clearTimeout(sendTimer)
    if (!current) {
      setSending(false)
      return
    }
    try {
      const result = await api.interrupt(current.id)
    } catch (error) {
      toast(friendlyError(error, "中断失败"))
    } finally {
      setSending(false)
      await refreshSession()
    }
  }

  /**
   * 对齐 OpenCode TUI：第一次 Esc 只 arm 并提示，5 秒内第二次 Esc 才真正中断；
   * 每次按键都重新 arm 5 秒窗口（不是固定起点），计数 ≥2 触发后归零。
   * 用 currentStatus 判断让后台运行的会话（sending=false 但仍 working）也能中断。
   */
  const requestInterrupt = (): void => {
    if (currentStatus() !== "working") return
    const next = escCount() + 1
    setEscCount(next)
    window.clearTimeout(escTimer)
    escTimer = window.setTimeout(() => {
      escTimer = undefined
      setEscCount(0)
    }, ESC_INTERRUPT_MS)
    if (next >= 2) {
      resetEsc()
      void stop()
      return
    }
    toast("再按一次 Esc 中断当前会话")
  }

  /**
   * 对齐 OpenCode 终端 Ctrl+B：把当前会话前台运行的可后台化工作转入后台。
   * 运行中按 Ctrl+B（或点提示条）即调用；是否实际移动由内核 session.background 决定。
   */
  const backgroundCurrent = (): void => {
    const current = session()
    if (!current) {
      toast("没有可转入后台的会话")
      return
    }
    if (!isRunningWork()) {
      toast("当前没有运行中的工作")
      return
    }
    void api
      .backgroundSession(current.id)
      .then(() => {
        toast("已请求把运行中的工作移到后台")
        window.setTimeout(() => {
          if (session()?.id === current.id) void refreshSession(current.id)
        }, 200)
      })
      .catch((error: unknown) =>
        toast(error instanceof Error ? error.message : "转入后台失败"),
      )
  }

  /** Keep the switcher next to the title so the hover edit button has a fixed slot. */
  /** 顶栏标题就地编辑：Enter 保存、Esc 取消，走官方 renameSession。 */
  const startTitleEdit = () => {
    const current = session()
    if (!current || activePanel() !== "chat") return
    setTitleDraft(current.title ?? "")
    setTitleEditing(true)
    queueMicrotask(() => {
      titleInput?.focus()
      titleInput?.select()
    })
  }
  const commitTitleEdit = async () => {
    const current = session()
    const next = titleDraft().trim()
    setTitleEditing(false)
    if (!current || next.length === 0 || next === (current.title ?? "")) return
    try {
      await api.renameSession(current.id, next)
      setAllSessions((list) =>
        list.map((item) => (item.id === current.id ? { ...item, title: next } : item)),
      )
      setSession({ ...current, title: next })
      toast("已重命名会话")
    } catch (error) {
      toast(error instanceof Error ? error.message : "重命名失败")
    }
  }
  let titleInput: HTMLInputElement | undefined

  const renderSessionViewSwitcher = () => (
    <Show when={activePanel() === "chat" || activePanel() === "task"}>
      <SessionViewSwitcher
        session={session()}
        childSessions={children()}
        statusOf={statusOf}
        onOpenChild={openChild}
        onBackToParent={() => void backToParent()}
        onStop={(target) => {
          if (target.id === session()?.id) void stop()
          else void stopChild(target)
        }}
        menuOpen={childMenuOpen()}
        onMenuOpenChange={setChildMenuOpen}
      />
    </Show>
  )

  return (
    <>
      <div
        class="app"
        classList={{
          "app--workbench": workbenchOpen(),
          "is-resizing": splitResizing(),
          "app--workbench-fullscreen": workbenchFullscreen(),
        }}
        style={splitStyle()}
      >
        <aside class="sidebar" classList={{ "is-collapsed": !sidebarOpen() }} aria-hidden={!sidebarOpen()}>
          <div class="sidebar__silk" aria-hidden="true" />
          <div class="sidebar__inner">
            <header class="sidebar__head">
              <div class="brand">
                <img class="brand-logo" src="/favicon.png" alt="" aria-hidden="true" />
                <span class="brand-name">橙子AI</span>
              </div>
              <button
                type="button"
                class="brand-version"
                classList={{ "has-update": updateInfo() !== null }}
                title={updateInfo() ? `发现新版本 v${updateInfo()!.version}` : "检查更新"}
                onClick={handleVersionClick}
              >
                {updateInfo()
                  ? `v${appVersion()} → v${updateInfo()!.version}`
                  : `v${appVersion()}`}
              </button>
            </header>
            <Sidebar
              scene={scene() as SidebarScene}
              projects={sidebarProjects()}
              selectedProjectID={selectedProject()?.id}
              activePanel={activePanel()}
              recentProjects={recentWorkProjects()}
              currentWorkDirectory={currentWorkDirectory()}
              onNewChat={() => enterSidebar(startChatInScene)}
              onOpenWork={() => enterSidebar(startNewChat)}
              onOpenCoding={() => enterSidebar(() => openCodingCenter())}
              onOpenVideo={() => enterSidebar(() => openVideoCenter())}
              onOpenGame={() => enterSidebar(() => openGameCenter())}
              onOpenCreative={() => enterSidebar(() => openCreativeCenter())}
              onOpenTesting={() => enterSidebar(() => openTestingCenter())}
              onSelectPanel={(panel) => {
                enterSidebar(() => {})
                if (panel === "task") {
                  openTaskCenter()
                  // 侧栏入场的展示效果：隐藏侧栏、展开工作区并写入 /work。
                  sidebarBeforeWorkbench = sidebarOpen()
                  setSidebarOpen(false)
                  setWorkbenchOpen(true)
                  writeWorkbenchHash(true)
                  return
                }
                if (panel === "agents" || panel === "skills" || panel === "plugins" || panel === "mcps") {
                  void enterConfig(panel)
                  // 与定时任务同构的入场：隐藏侧栏、展开工作区并写入 /work。
                  sidebarBeforeWorkbench = sidebarOpen()
                  setSidebarOpen(false)
                  setWorkbenchOpen(true)
                  writeWorkbenchHash(true)
                  return
                }
                // Leaving config: restore the daily session and its URL.
                if (isConfigSection(activePanel())) leaveConfig()
                setActivePanel(panel)
              }}
              onCreateProject={() => openProjectPicker()}
              onSelectProject={(project) => enterSidebar(() => selectProject(project))}
              onRenameProject={renameProject}
              onUnpinProject={unpinProject}
              onManageProjects={() => {
                setProjectsManagerOpen(true)
                void refreshProjects()
              }}
              onOpenRecentProject={(project) => enterSidebar(() => openRecentProject(project))}
              onRenameRecentProject={renameRecentProject}
              onDeleteRecentProject={deleteRecentProject}
            />
          </div>
        </aside>

        <div class="app__main">
        <header class="topbar">
          <button
            class="topbar__sidebar-toggle"
            classList={{ "is-collapsed": !sidebarOpen() }}
            aria-label={sidebarOpen() ? "收起侧栏" : "展开侧栏"}
            aria-expanded={sidebarOpen()}
            title={sidebarOpen() ? "收起侧栏" : "展开侧栏"}
            onClick={() => {
              const next = !sidebarOpen()
              setSidebarOpen(next)
              // 工作区打开时，左侧栏开合即三栏标记：写回 ?nav=1，刷新/分享可复现。
              if (workbenchOpen()) writeWorkbenchState({ open: true, nav: next })
            }}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <rect x="3" y="4" width="18" height="16" rx="3" />
              <g class="topbar__sidebar-line">
                <path d="M9 4v16" />
              </g>
            </svg>
          </button>
          <div class="topbar__title-wrap">
              <Show
                when={titleEditing() && activePanel() === "chat" && session()}
                fallback={
                  <div class="topbar__session" classList={{ "is-editable": activePanel() === "chat" && session() !== null }}>
                    <button
                      type="button"
                      class="topbar__title"
                      classList={{ "is-editable": activePanel() === "chat" && session() !== null }}
                      title={activePanel() === "chat" && session() ? "点击编辑会话标题（Enter 保存 · Esc 取消）" : undefined}
                      onClick={() => {
                        if (activePanel() === "chat" && session()) startTitleEdit()
                      }}
                    >
                      {isConfigSection(activePanel())
                        ? "应用管理"
                        : sessionDisplayTitle() ??
                          (scene() === "video"
                            ? "视频创作"
                            : scene() === "coding"
                              ? "编程开发"
                              : scene() === "game"
                                ? "游戏制作"
                                : scene() === "creative"
                                  ? "创意制造"
                                  : scene() === "testing"
                                    ? "功能测试"
                                  : scene() === "task"
                                    ? "定时任务"
                                    : "开始对话")}
                    </button>
                    <Show when={activePanel() === "chat" && session()}>
                      <button
                        type="button"
                        class="topbar__title-edit"
                        title="重命名会话"
                        aria-label="重命名会话"
                        onClick={() => startTitleEdit()}
                      >
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                          <path d="M4 20h4l10.2-10.2a2 2 0 0 0-2.8-2.8L5.2 17.2 4 20Z" />
                          <path d="m13.2 8.2 2.6 2.6" />
                        </svg>
                      </button>
                    </Show>
                  </div>
                }
              >
                <div class="topbar__title-editor">
                  <span class="topbar__title-field">
                    <span class="topbar__title-mirror" aria-hidden="true">{titleDraft() || " "}</span>
                    <input
                      ref={titleInput}
                      class="topbar__title-input"
                      value={titleDraft()}
                      placeholder="输入会话标题"
                      aria-label="会话标题"
                      spellcheck={false}
                      onInput={(event) => setTitleDraft(event.currentTarget.value)}
                      onBlur={() => void commitTitleEdit()}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && !event.isComposing) {
                          event.preventDefault()
                          void commitTitleEdit()
                        } else if (event.key === "Escape") {
                          event.preventDefault()
                          setTitleDraft(session()?.title ?? "")
                          setTitleEditing(false)
                        }
                      }}
                    />
                  </span>
                  <span class="topbar__title-hint" aria-hidden="true">Enter 保存 · Esc 取消</span>
                </div>
              </Show>
          </div>
          <div class="topbar__right">
          <Show when={activePanel() === "chat" || activePanel() === "task"}>
            <button
              type="button"
              class="topbar__info topbar__info--status"
              classList={{ "is-live": currentStatus() !== null }}
              title="查看当前状态（/status）"
              aria-label="当前状态"
              onClick={() => openInfo("status")}
            >
              <span class="topbar__info-dot" aria-hidden="true" />
              <span class="topbar__info-label">
                {currentStatus() === "asking"
                  ? "等待确认"
                  : currentStatus() === "working"
                    ? "运行中"
                    : "空闲"}
              </span>
              <span class="topbar__info-time">{elapsedLabel()}</span>
            </button>
            <div class="topbar__usage" ref={(element) => (usageAnchor = element)}>
              <button
                type="button"
                class="topbar__info topbar__info--usage"
                classList={{ "is-open": contextOpen() }}
                title="查看上下文用量"
                aria-label={`上下文用量 ${contextPercent()}`}
                aria-expanded={contextOpen()}
                onClick={toggleContextPopover}
              >
                <svg class="topbar__ring" viewBox="0 0 16 16" aria-hidden="true">
                  <circle class="topbar__ring-track" cx="8" cy="8" r={RING_RADIUS} />
                  <circle
                    class="topbar__ring-fill"
                    cx="8"
                    cy="8"
                    r={RING_RADIUS}
                    transform="rotate(-90 8 8)"
                    style={{
                      "stroke-dasharray": `${RING_CIRCUMFERENCE}`,
                      "stroke-dashoffset": `${RING_CIRCUMFERENCE * (1 - contextRatio())}`,
                      stroke: ringColor(),
                    }}
                  />
                </svg>
                <Show
                  when={contextUsage()}
                  fallback={<span class="topbar__usage-window">…</span>}
                >
                  <span class="topbar__usage-pct" title="上下文已用占比">
                    {contextPercent()}
                  </span>
                  <span class="topbar__usage-window" title="已使用 / 窗口大小">
                    {compactTokens(contextUsage()!.window.measured)} /{" "}
                    {contextLimit() > 0 ? compactTokens(contextLimit()) : "?"}
                  </span>
                </Show>
              </button>
              <Show when={contextOpen()}>
                <div
                  class="topbar__usage-pop"
                  role="dialog"
                  aria-label="上下文用量"
                  ref={(element) => (usagePopover = element)}
                >
                  <header class="topbar__usage-head">
                    <strong>上下文用量</strong>
                    <span class="grow" />
                    <button
                      type="button"
                      class="topbar__usage-action"
                      disabled={contextLoading()}
                      onClick={() => loadContextUsage()}
                    >
                      {contextLoading() ? "统计中…" : "刷新"}
                    </button>
                    <button type="button" class="topbar__usage-action" onClick={() => setContextOpen(false)}>
                      关闭
                    </button>
                  </header>
                  <Show
                    when={contextUsage()}
                    fallback={
                      <div class="topbar__usage-empty">
                        {contextLoading() ? "正在统计上下文…" : contextError() || "暂无上下文数据"}
                      </div>
                    }
                  >
                    {(usage) => (
                      <>
                        <div class="topbar__usage-summary">
                          <strong class="topbar__usage-percent">{contextPercent()}</strong>
                          <span class="topbar__usage-count">
                            已使用 {compactTokens(usage().window.measured)} /{" "}
                            {contextLimit() > 0 ? compactTokens(contextLimit()) : "未知上限"}
                          </span>
                        </div>
                        <div class="topbar__usage-bar" role="img" aria-label="上下文占用分桶">
                          <For each={contextSegments()}>
                            {(segment) => (
                              <span
                                class="topbar__usage-seg"
                                style={{ width: `${segment.width}%`, background: segment.color }}
                                title={`${segment.label} ${compactTokens(segment.tokens)}`}
                              />
                            )}
                          </For>
                        </div>
                        <div class="topbar__usage-group">本轮请求</div>
                        <ul class="topbar__usage-legend">
                          <li class="topbar__usage-item">
                            <span class="topbar__usage-dot" style={{ background: "#4f9cf9" }} />
                            <span class="topbar__usage-label">输入</span>
                            <span class="topbar__usage-value">
                              {compactTokens(usage().cache.last.input)}
                            </span>
                          </li>
                          <li class="topbar__usage-item">
                            <span class="topbar__usage-dot" style={{ background: "#22c55e" }} />
                            <span class="topbar__usage-label">缓存</span>
                            <span class="topbar__usage-value">
                              {compactTokens(usage().cache.last.cacheRead)}
                            </span>
                          </li>
                          <Show when={usage().cache.last.cacheWrite > 0}>
                            <li class="topbar__usage-item">
                              <span class="topbar__usage-dot" style={{ background: "#f59e0b" }} />
                              <span class="topbar__usage-label">缓存写入</span>
                              <span class="topbar__usage-value">
                                {compactTokens(usage().cache.last.cacheWrite)}
                              </span>
                            </li>
                          </Show>
                          <li class="topbar__usage-item">
                            <span class="topbar__usage-dot" style={{ background: "#10b981" }} />
                            <span class="topbar__usage-label">输出</span>
                            <span class="topbar__usage-value">
                              {compactTokens(usage().window.lastOutput)}
                            </span>
                          </li>
                          <li class="topbar__usage-item">
                            <span class="topbar__usage-dot" style={{ background: "#a78bfa" }} />
                            <span class="topbar__usage-label">推理</span>
                            <span class="topbar__usage-value">
                              {compactTokens(usage().window.lastReasoning)}
                            </span>
                          </li>
                          <li class="topbar__usage-item topbar__usage-item--ratio">
                            <span class="topbar__usage-dot" style={{ background: "#22c55e" }} />
                            <span class="topbar__usage-label">缓存命中</span>
                            <span
                              class="topbar__usage-ratio"
                              role="img"
                              aria-label={`缓存命中 ${(cacheHitRate() * 100).toFixed(2)}%`}
                            >
                              <span style={{ width: `${cacheHitRate() * 100}%` }} />
                            </span>
                            <span class="topbar__usage-value">
                              {(cacheHitRate() * 100).toFixed(2)}%
                            </span>
                          </li>
                        </ul>
                        <div class="topbar__usage-group">上下文构成</div>
                        <ul class="topbar__usage-legend">
                          <For each={contextBuckets()}>
                            {(bucket) => (
                              <li class="topbar__usage-item">
                                <span
                                  class="topbar__usage-dot"
                                  style={{ background: bucketColor(bucket.id) }}
                                />
                                <span class="topbar__usage-label">{bucketLabel(bucket.id)}</span>
                                <span class="topbar__usage-value">~{compactTokens(bucket.tokens)}</span>
                              </li>
                            )}
                          </For>
                        </ul>
                        <Show when={contextRatio() >= 0.5}>
                          <p class="topbar__usage-hint">
                            当前上下文已占 {contextPercent()}。每一步都会重新读取这段历史，响应会更慢；建议压缩上下文或 Fork 新会话继续。
                          </p>
                        </Show>
                        <div class="topbar__usage-detail-head">
                          <span class="topbar__usage-group">上下文明细</span>
                          <button
                            type="button"
                            class="topbar__usage-action"
                            aria-expanded={contextMessagesOpen()}
                            onClick={toggleContextMessages}
                          >
                            {contextMessagesOpen() ? "收起" : "查看消息"}
                          </button>
                        </div>
                        <Show when={contextMessagesOpen()}>
                          <div class="topbar__usage-context" aria-label="当前生效的上下文消息">
                            <Show when={contextMessagesLoading()}>
                              <p class="topbar__usage-context-empty">正在读取上下文…</p>
                            </Show>
                            <Show when={!contextMessagesLoading() && contextMessagesError().length > 0}>
                              <p class="topbar__usage-context-empty">{contextMessagesError()}</p>
                            </Show>
                            <Show when={!contextMessagesLoading() && contextMessagesError().length === 0}>
                              <Show
                                when={(contextMessages()?.length ?? 0) > 0}
                                fallback={<p class="topbar__usage-context-empty">当前上下文暂无消息</p>}
                              >
                                <p class="topbar__usage-context-count">
                                  最后一次压缩后的生效消息共 {contextMessages()!.length} 条
                                </p>
                                <ol class="topbar__usage-context-list">
                                  <For each={contextMessages()}>
                                    {(message) => (
                                      <li class="topbar__usage-context-item" data-role={message.type}>
                                        <span class="topbar__usage-context-role">
                                          {contextMessageRole(message)}
                                        </span>
                                        <span class="topbar__usage-context-text">
                                          {contextMessagePreview(message)}
                                        </span>
                                      </li>
                                    )}
                                  </For>
                                </ol>
                              </Show>
                            </Show>
                          </div>
                        </Show>
                        <footer class="topbar__usage-foot">
                          <button
                            type="button"
                            class="topbar__usage-action topbar__usage-action--primary"
                            title="生成摘要并压缩上下文，腾出窗口空间"
                            disabled={compacting()}
                            onClick={() => void compactContext()}
                          >
                            {compacting() ? "压缩中…" : "立即压缩"}
                          </button>
                          <button
                            type="button"
                            class="topbar__usage-action"
                            onClick={() => {
                              setContextOpen(false)
                              openInfo("usage")
                            }}
                          >
                            用量概览 →
                          </button>
                        </footer>
                      </>
                    )}
                  </Show>
                </div>
              </Show>
            </div>
          </Show>
          <Show
            when={
              activePanel() === "chat" ||
              activePanel() === "task" ||
              isConfigSection(activePanel())
            }
          >
            <Show when={activePanel() === "chat" || activePanel() === "task"}>
              <button
                type="button"
                class="topbar__workbench-toggle"
                aria-label="新会话"
                title="新会话（⌘/Ctrl+N）"
                onClick={activePanel() === "task" ? openTaskCenter : newChatKeepingContext}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M12 4.2a7.8 7.8 0 1 1-4.2 14.37L4.2 19.8l1.2-3.62A7.8 7.8 0 0 1 12 4.2Z" />
                  <path d="M12 8.5v7M8.5 12h7" />
                </svg>
              </button>
              <Show when={currentWorkDirectory() !== undefined}>
                <button
                  type="button"
                  class="topbar__workbench-toggle"
                  aria-label="历史会话"
                  title="历史会话（当前工作目录，/sessions）"
                  onClick={openCurrentHistory}
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M4 12a8 8 0 1 0 2.34-5.66" />
                    <path d="M4 4v4h4" />
                    <path d="M12 8v4l3 2" />
                  </svg>
                </button>
              </Show>
            </Show>
            <Show when={(activePanel() === "chat" || activePanel() === "task" || isConfigSection(activePanel())) && !workbenchOpen()}>
            <button
              type="button"
              class="topbar__workbench-toggle"
              aria-label="打开工作区"
              aria-pressed={false}
              title="打开工作区"
              onClick={toggleWorkbench}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <rect x="3" y="4" width="18" height="16" rx="3" />
                <path d="M15 4v16" />
                <path d="M7.5 9h4.5M7.5 12h4.5M7.5 15h3" />
              </svg>
            </button>
            </Show>
          </Show>
          </div>
        </header>

        <main class="workspace">
        <Show
          when={
            activePanel() === "chat" ||
            activePanel() === "task" ||
            isConfigSection(activePanel())
          }
          fallback={
            <div class="chat-scroll">
              <PanelHost panel={activePanel() as Exclude<SidebarPanel, "chat">} />
            </div>
          }
        >
          <div class="chat-pane">
          <div
            class="chat-scroll"
            ref={scrollEl}
            onScroll={onChatScroll}
            onWheel={onChatWheel}
          >
            <Chat
              messages={visibleMessages()}
              sending={sending()}
              base={currentWorkDirectory()}
              historyHasMore={historyHasMore()}
              historyLoading={historyLoading()}
              historyError={historyError()}
              historyExhausted={historyExhausted()}
              onLoadHistory={() => void loadOlderMessages()}
              onOpenImage={(src, name) => openImagePreview(src, name)}
              onOpenFile={(path) => uiActions.openFile(path, undefined)}
              onOpenURL={(url) => openBrowser(url)}
              empty={
                messages().length === 0 && presetMdx() ? (
                  <div class="empty-state__content message__text preset-doc">
                    <Mdx source={presetMdx()!} components={presetComponents} />
                  </div>
                ) : isConfigSection(activePanel()) && messages().length === 0 ? (
                  <ConfigWelcome
                    section={activePanel() as ConfigSection}
                    onPick={applyTaskPrompt}
                  />
                ) : emptyContent() ?? (
                  <Welcome
                    onPick={applyTaskPrompt}
                    onOpenTasks={openTaskCenter}
                  />
                )
              }
              onRevert={(id, restoreFiles) => void revertTo(id, restoreFiles)}
              onQuote={quoteAsContext}
            />
          </div>
          <Show when={jumpVisible()}>
            <button
              type="button"
              class="jump-latest"
              onClick={jumpToLatest}
              aria-label="回到最新消息"
              title="回到最新消息"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M12 5v13" />
                <path d="m6 11.5 6 6 6-6" />
              </svg>
            </button>
          </Show>
          </div>

          <Show when={session()}>
            <DynamicRequests
              sessionID={session()!.id}
              permissions={permissions()}
              forms={forms()}
              onRefresh={() => void refreshSession()}
              onToast={toast}
            />
          </Show>
        </Show>

        <div
          class="composer-wrap"
          classList={{ "has-requests": forms().length > 0 || permissions().length > 0 }}
          hidden={
            activePanel() !== "chat" &&
            activePanel() !== "task" &&
            !isConfigSection(activePanel())
          }
        >
          <Show when={mentionOpen() && mentionItems().length > 0}>
            <div class="command-menu mention-menu" role="listbox" aria-label="提及" ref={(el) => (mentionMenuEl = el)}>
              <For each={mentionItems()}>
                {(item, index) => (
                  <button
                    class="command-item"
                    classList={{ "is-active": index() === mentionIndex() }}
                    role="option"
                    aria-selected={index() === mentionIndex()}
                    onPointerDown={(event) => {
                      event.preventDefault()
                      chooseMention(item)
                    }}
                  >
                    <span class="command-item__head">
                      <span class="mention-badge">
                        {item.kind === "agent" ? "专家" : item.kind === "file" ? "文件" : "技能"}
                      </span>
                      <strong>@{item.label}</strong>
                    </span>
                    <Show when={item.detail}>
                      <span class="command-item__desc">{item.detail}</span>
                    </Show>
                  </button>
                )}
              </For>
            </div>
          </Show>
          <Show when={commandOpen()}>
            <div class="command-menu" role="listbox" aria-label="指令" ref={(el) => (commandMenuEl = el)}>
              <For each={commandMatch()}>
                {(command, index) => (
                  <button
                    class="command-item"
                    classList={{ "is-active": index() === commandIndex() }}
                    role="option"
                    aria-selected={index() === commandIndex()}
                    onPointerDown={(event) => {
                      event.preventDefault()
                      chooseCommand(command)
                    }}
                  >
                    <span class="command-item__head">
                      <strong>/{command.name}</strong>
                      <Show when={command.builtin}>
                        <span class="command-item__badge">内置</span>
                      </Show>
                    </span>
                    <span class="command-item__desc">{command.description}</span>
                    <Show when={command.detail}>
                      <span class="command-item__detail">{command.detail}</span>
                    </Show>
                  </button>
                )}
              </For>
            </div>
          </Show>
          <Show when={errorNotice().length > 0}>
            <div
              class="composer-error"
              role="alert"
              onPointerEnter={() => setErrorPaused(true)}
              onPointerLeave={() => setErrorPaused(false)}
            >
              <span class="composer-error__icon" aria-hidden="true">!</span>
              <div class="composer-error__viewport" ref={(el) => (errorViewportEl = el)}>
                <span
                  class="composer-error__text"
                  classList={{ "is-scrolling": errorOverflow() }}
                  title={errorNotice()}
                >
                  {errorNotice()}
                </span>
              </div>
              <button
                type="button"
                class="composer-error__copy"
                title="复制错误信息"
                aria-label="复制错误信息"
                onClick={() => {
                  void navigator.clipboard
                    .writeText(errorNotice())
                    .then(() => toast("已复制错误信息"))
                    .catch(() => toast("复制失败"))
                }}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <rect x="9" y="9" width="10" height="10" rx="2" />
                  <path d="M15 9V7a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2" />
                </svg>
              </button>
              <button
                type="button"
                class="composer-error__dismiss"
                title="关闭"
                aria-label="关闭错误提示"
                onClick={() => setErrorNotice("")}
              >
                ×
              </button>
            </div>
          </Show>
          <Show when={session() && isRunningWork()}>
            <button
              type="button"
              class="running-hint"
              title="Ctrl+B / ⌘B 把运行中的工作移到后台"
              onClick={() => backgroundCurrent()}
            >
              <span>按</span>
              <kbd>Ctrl+B</kbd>
              <span>将运行中的工作移到后台</span>
            </button>
          </Show>
          <div class="composer-stage">
          <button
            type="button"
            class="composer-hints"
            title="换一条提示"
            onClick={() => setMascotTip((value) => value + 1)}
          >
            {/* keyed：整句换掉时重建字符节点，蹦字动画从头播放 */}
            <Show when={MASCOT_TIPS[mascotTip() % MASCOT_TIPS.length]} keyed>
              {(tip) =>
                tipClusters(tip).map((char, index) => (
                  <span
                    class="composer-hints__char"
                    style={{ "animation-delay": `${Math.min(index * 18, 540)}ms` }}
                  >
                    {char}
                  </span>
                ))
              }
            </Show>
            <svg
              class="composer-hints__tail"
              viewBox="0 0 8 16"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <path class="composer-hints__tail-fill" d="M0 0 L8 8 L0 16 Z" />
              <path class="composer-hints__tail-edge" d="M0 0 L8 8 L0 16" />
            </svg>
          </button>
          <OrangeMascot
            mood={mascotMood()}
            outputSeq={messageCount()}
            onFrame={(index) => setMascotTip(index)}
          />
          <div
            class="composer"
            classList={{ "is-loading": sending() }}
            onDragOver={(event) => {
              if (event.dataTransfer?.types.includes("Files")) event.preventDefault()
            }}
            onDrop={(event) => {
              const files = Array.from(event.dataTransfer?.files ?? [])
              if (files.length === 0) return
              event.preventDefault()
              void addAttachments(files)
            }}
          >
            <Show when={contextChips().length > 0}>
              <div class="composer__attachments composer__contexts">
                <For each={contextChips()}>
                  {(chip) => (
                    <div
                      class="context-chip"
                      data-kind={chip.kind}
                      title={`${chip.token} ${contextChipSummary(chip)}\n${chip.detail}\n${chip.title}`}
                    >
                      <span class="context-chip__icon" aria-hidden="true">引</span>
                      <span class="context-chip__body">
                        <strong class="context-chip__token">{chip.token}</strong>
                        <span class="context-chip__summary">{contextChipSummary(chip)}</span>
                      </span>
                      <button
                        type="button"
                        class="context-chip__remove"
                        aria-label="移除引用"
                        onClick={() => removeContextChip(chip.id)}
                      >
                        ×
                      </button>
                    </div>
                  )}
                </For>
              </div>
            </Show>
            <Show when={attachments().length > 0}>
              <div class="composer__attachments">
                <For each={attachments()}>
                  {(file) => (
                    <div class="attachment-chip">
                      <Show
                        when={file.mime.startsWith("image/")}
                        fallback={<span class="attachment-chip__icon">文件</span>}
                      >
                        <button
                          type="button"
                          class="attachment-chip__preview"
                          title="点击预览大图"
                          onClick={() => openImagePreview(file.uri, file.name)}
                        >
                          <img class="attachment-chip__thumb" src={file.uri} alt={file.name} />
                        </button>
                      </Show>
                      <span class="attachment-chip__body">
                        <strong class="attachment-chip__token">{file.token}</strong>
                        <span class="attachment-chip__name">{file.name}</span>
                      </span>
                      <button
                        type="button"
                        class="attachment-chip__remove"
                        aria-label="移除附件"
                        title={`移除 ${file.token}`}
                        onClick={() => removeAttachment(file.id)}
                      >
                        ×
                      </button>
                    </div>
                  )}
                </For>
              </div>
            </Show>
            <textarea
              ref={(el) => {
                composerInput = el
                resizeComposerInput()
              }}
              class="composer__input"
              rows={4}
              value={draft()}
              placeholder={
                sending()
                  ? "Enter 追加指令…  ⌘/Ctrl+B 转入后台"
                  : forms().length > 0
                    ? "直接输入你的回答…"
                    : isConfigSection(activePanel())
                      ? "让 AI 创建或调整专家、技能、插件、连接器…"
                      : (props.placeholder ?? "直接告诉 AI，你想做什么…  / 指令  ! Shell")
              }
              onPaste={(event) => {
                const data = event.clipboardData
                if (!data) return
                const files = Array.from(data.files)
                if (files.length === 0) {
                  for (const item of Array.from(data.items)) {
                    if (item.kind !== "file") continue
                    const file = item.getAsFile()
                    if (file) files.push(file)
                  }
                }
                if (files.length > 0) {
                  event.preventDefault()
                  void addAttachments(files)
                  return
                }
                // 富文本粘贴转成 Markdown，保留标题、列表、加粗等结构。
                const html = data.getData("text/html")
                if (html.length === 0) return
                const markdown = tidyMarkdown(
                  markdownFromHtml(new DOMParser().parseFromString(html, "text/html").body),
                )
                if (markdown.length === 0) return
                // 转换没有带来任何结构时保持浏览器原生粘贴。
                const plain = data.getData("text/plain")
                if (markdown.replace(/\s+/g, "") === plain.replace(/\s+/g, "")) return
                event.preventDefault()
                insertIntoDraft(markdown)
              }}
              onInput={(event) => {
                updateDraft(event.currentTarget.value)
                setCommandIndex(0)
                setCommandDismissed(false)
                historyCursor = -1
                syncMention(event.currentTarget.value)
              }}
              onKeyDown={(event) => {
                if (!commandOpen() && !mentionOpen()) {
                  // 后台运行的会话 sending 为 false，但状态仍是 working；
                  // 按 working 判断让后台任务也能两次 Esc 中断。asking 时交给
                  // modal 自己的 Esc 取消处理，避免与权限/表单弹窗叠加。
                  if (event.key === "Escape" && currentStatus() === "working") {
                    event.preventDefault()
                    event.stopPropagation()
                    requestInterrupt()
                    return
                  }
                  if (
                    !event.shiftKey &&
                    !event.altKey &&
                    !event.ctrlKey &&
                    !event.metaKey &&
                    (event.key === "ArrowUp" || event.key === "ArrowDown")
                  ) {
                    const items = promptHistory()
                    if (event.key === "ArrowUp" && (draft().length === 0 || historyCursor >= 0)) {
                      if (items.length > 0) {
                        event.preventDefault()
                        historyCursor =
                          historyCursor < 0
                            ? 0
                            : Math.min(items.length - 1, historyCursor + 1)
                        updateDraft(items[historyCursor] ?? "")
                      }
                      return
                    }
                    if (event.key === "ArrowDown" && historyCursor >= 0) {
                      event.preventDefault()
                      historyCursor -= 1
                      updateDraft(historyCursor < 0 ? "" : (items[historyCursor] ?? ""))
                      return
                    }
                  }
                }
                if (mentionOpen() && mentionItems().length > 0) {
                  if (event.key === "ArrowDown") {
                    event.preventDefault()
                    setMentionIndex((current) => (current + 1) % mentionItems().length)
                    return
                  }
                  if (event.key === "ArrowUp") {
                    event.preventDefault()
                    setMentionIndex(
                      (current) =>
                        (current - 1 + mentionItems().length) % mentionItems().length,
                    )
                    return
                  }
                  if (event.key === "Escape") {
                    event.preventDefault()
                    setMentionOpen(false)
                    return
                  }
                  if (
                    (event.key === "Enter" || event.key === "Tab") &&
                    !event.isComposing &&
                    !event.shiftKey &&
                    !event.altKey
                  ) {
                    event.preventDefault()
                    const item = mentionItems()[mentionIndex()]
                    if (item) chooseMention(item)
                    return
                  }
                }
                if (commandOpen()) {
                  if (event.key === "ArrowDown") {
                    event.preventDefault()
                    setCommandIndex((current) => (current + 1) % commandMatch().length)
                    return
                  }
                  if (event.key === "ArrowUp") {
                    event.preventDefault()
                    setCommandIndex(
                      (current) => (current - 1 + commandMatch().length) % commandMatch().length,
                    )
                    return
                  }
                  if (event.key === "Escape") {
                    event.preventDefault()
                    setCommandDismissed(true)
                    return
                  }
                  if (event.key === "Enter" && !event.isComposing && !event.shiftKey && !event.altKey) {
                    event.preventDefault()
                    const command = commandMatch()[commandIndex()]
                    if (command) chooseCommand(command)
                    return
                  }
                }
                if (event.key !== "Enter" || event.isComposing) return
                // Enter 直接发送；Shift/Alt(Option)+Enter 换行。
                if (event.shiftKey || event.altKey) {
                  event.preventDefault()
                  const area = event.currentTarget
                  const value = area.value
                  const start = area.selectionStart ?? value.length
                  const end = area.selectionEnd ?? start
                  const next = `${value.slice(0, start)}\n${value.slice(end)}`
                  updateDraft(next)
                  requestAnimationFrame(() => {
                    area.selectionStart = start + 1
                    area.selectionEnd = start + 1
                  })
                  return
                }
                event.preventDefault()
                void sendFromComposer()
              }}
            />
            <div class="composer__bar">
              <div class="composer__tools">
                <Show when={!isPresetPanel(activePanel()) || isConfigSection(activePanel())}>
                <button class="context-button" title={selectedAgent()?.name ?? "召唤专家"} onClick={openAgentPicker} aria-haspopup="dialog">
                  <svg class="context-icon" viewBox="0 0 24 24" aria-hidden="true">
                    <circle cx="12" cy="8.4" r="3.1" />
                    <path d="M5.7 19.1c.4-3 2.8-4.9 6.3-4.9s5.9 1.9 6.3 4.9" />
                  </svg>
                  <span>{selectedAgent()?.name ?? "召唤专家"}</span>
                  <svg class="chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5" /></svg>
                </button>
                </Show>
                <button class="context-button context-button--model" title={selected() ? modelName(selected()!) : "选择模型"} onClick={() => setModelsOpen(true)} aria-haspopup="dialog">
                  <Show
                    when={selected()}
                    fallback={<img class="provider-logo" src="/providers/_generic.svg" alt="" />}
                  >
                    <ProviderLogo id={selected()!.providerID} size={18} />
                  </Show>
                  <span>{selected() ? modelName(selected()!) : "选择模型"}</span>
                  <Show when={selectedVariant() !== undefined && selectedVariant() !== "default"}>
                    <span class="context-badge">{selectedVariant()}</span>
                  </Show>
                  <svg class="chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5" /></svg>
                </button>
                {renderSessionViewSwitcher()}
              </div>
              <span class="grow" />
              <button
                class="send-button"
                classList={{ "is-stop": currentStatus() === "working" }}
                disabled={
                  currentStatus() !== "working" &&
                  draft().trim().length === 0 &&
                  attachments().length === 0
                }
                onClick={() =>
                  currentStatus() === "working" ? void stop() : void sendFromComposer()
                }
                aria-label={currentStatus() === "working" ? "停止生成" : "发送"}
                title={currentStatus() === "working" ? "停止生成（Esc）" : "发送（Enter）"}
              >
                <Show
                  when={currentStatus() !== "working"}
                  fallback={<span class="stop-icon" aria-hidden="true" />}
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="m22 2-7 20-4-9-9-4Z" />
                    <path d="M22 2 11 13" />
                  </svg>
                </Show>
              </button>
            </div>
          </div>
          </div>
        </div>
      </main>

      <Portal>
        <Show when={toastText()}>
        <div
          class="toast"
          classList={{ "is-closing": toastClosing() }}
          role="status"
          aria-live="polite"
          onPointerEnter={() => {
            window.clearTimeout(toastTimer)
            window.clearTimeout(toastExitTimer)
            setToastClosing(false)
          }}
          onPointerLeave={scheduleToastDismiss}
        >
          <span
            ref={toastTextEl}
            class="toast__text"
            classList={{ "is-marquee": toastMarquee() }}
          >{toastText()}</span>
          <button
            type="button"
            class="toast__copy"
            aria-label={toastCopied() ? "已复制" : "复制提示内容"}
            title={toastCopied() ? "已复制" : "复制"}
            onClick={() => void copyToast()}
          >
            <Show
              when={toastCopied()}
              fallback={
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <rect x="9" y="9" width="10" height="10" rx="2" />
                  <path d="M15 9V7a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2" />
                </svg>
              }
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="m5 12 4.5 4.5L19 7" />
              </svg>
            </Show>
          </button>
        </div>
        </Show>
      </Portal>
      </div>

      <Show when={workbenchOpen()}>
        <>
          <div
            class="app__splitter"
            classList={{ "is-active": splitResizing() }}
            role="separator"
            aria-orientation="vertical"
            aria-label="调整对话与工作区宽度"
            title="拖动调整宽度，单击恢复 4:6"
            tabIndex={0}
            onPointerDown={startSplit}
            onPointerMove={moveSplit}
            onPointerUp={endSplit}
            onPointerCancel={endSplit}
            onDblClick={resetSplit}
            onKeyDown={nudgeSplit}
          />
          <Workbench
            project={selectedProject()?.label ?? "当前工作目录"}
            session={session()?.title || "新会话"}
            sessionKey={session()?.id ?? "__new_session__"}
            mode={scene() === "task" ? "task"
              : scene() === "app" ? "app"
              : "default"}
            appSection={isConfigSection(activePanel()) ? activePanel() as ConfigSection : "agents"}
            appAgents={agents()}
            appSkills={skills()}
            onAppSection={(section) => switchConfigSection(section)}
            onOpenConfigFile={(path) => openConfigPath(path)}
            onOpenConfigPlugin={(id) => openConfigPlugin(id)}
            directory={urlWorkRoot() ?? workbenchDirectory() ?? workspaceDirectory()}
            routePath={routePath()}
            onToast={toast}
            onOpenRun={openTaskRun}
            onSelectProject={openProjectPicker}
            onClose={toggleWorkbench}
            fullscreen={workbenchFullscreen()}
            onToggleFullscreen={() => setWorkbenchFullscreen((value) => !value)}
            onSendToChat={sendFileToChat}
            onAskAI={addContextChip}
            onFillPrompt={applyTaskPrompt}
            onRunAI={runPageAI}
            onAttachImage={(file) => void addAttachments([file])}
            fileRequest={fileRequest()}
            externalRefresh={workspaceRefreshNonce()}
            browser={browserURL()}
            agentOpenRequest={agentOpenRequest()}
            onBrowserNavigate={(url) => writeWorkbenchState({ open: true, browser: url })}
            onBrowserOpenFile={(path) => {
              // 本地文件不在浏览器里渲染：关掉浏览器面板，交给工作区文件预览。
              writeWorkbenchState({ browser: null })
              uiActions.openFile(path)
            }}
            onBrowserClose={() => writeWorkbenchState({ browser: null })}
          />
        </>
      </Show>

      <Show when={updateOpen() && updateInfo()}>
        <UpdateModal
          info={updateInfo()!}
          onClose={() => setUpdateOpen(false)}
          onOpenExternal={(url) => window.open(url, "_blank", "noopener,noreferrer")}
        />
      </Show>

      <Show when={projectsManagerOpen()}>
        <ProjectManager
          projects={projects()}
          selectedProjectID={selectedProject()?.id}
          onPin={pinProject}
          onUnpin={unpinProject}
          onRename={renameProject}
          onCreate={() => {
            setProjectsManagerOpen(false)
            openProjectPicker()
          }}
          onClose={() => setProjectsManagerOpen(false)}
        />
      </Show>

      <Show when={projectOpen()}>
        <ProjectCreateModal
          initialPath={selectedProject()?.canonical ?? workspace() ?? "/Users"}
          onConfirm={(directory) => {
            if (!directory) return
            // 纯本地选择：不注册项目、不创建目录。切换项目 = 新开一条该目录的对话；
            // 正在运行的会话留在原项目后台继续，不中断。
            const local: ProjectChoice = {
              id: `local:${directory}`,
              canonical: directory,
              label: projectLabelFor(directory),
              created: Date.now(),
              updated: Date.now(),
            }
            const current = session()
            // 切换项目必须清掉旧的 ?path=：否则 URL 定位仍指向上一个项目目录，
            // 工作区根会被旧路径劫持，切项目等于没切。
            writePathQuery(undefined)
            setWorkbenchDirectory(undefined)
            setSelectedProject(local)
            savePreference(PROJECT_STORAGE_KEY, directory)
            setApiDirectory(directory)
            void reloadProjectConfig(directory, true)
            setActivePanel("chat")
            if (scene() === "video") {
              openVideoWorkspace(directory)
              return
            }
            if (current !== null) newSession()
          }}
          onClose={() => setProjectOpen(false)}
        />
      </Show>

      <Show when={agentOpen()}>
        <AgentModal
          agents={agents()}
          selected={selectedAgent()?.id ?? null}
          onSelect={(agent) => {
            const found = agents().find((entry) => entry.id === agent.id) ?? null
            setSelectedAgent(found)
            savePreference(AGENT_STORAGE_KEY, found?.id ?? null)
          }}
          onClose={() => setAgentOpen(false)}
        />
      </Show>

      <Show when={variantOpen()}>
        <ChoiceModal
          title="选择变体"
          items={variantItems()}
          selected={selectedVariant() ?? null}
          onSelect={(item) => applyVariant(item.id)}
          onClose={() => setVariantOpen(false)}
        />
      </Show>

      <Show when={sessionOpen()}>
        <SessionHistory
          sessions={historySessions()}
          scope={historyDirectory()}
          current={session()?.id ?? null}
          loading={sessionsLoading()}
          onOpen={(info) => openSessionFromHistory(info)}
          onRename={async (info, title) => {
            setApiDirectory(sessionDirectory(info))
            await api.renameSession(info.id, title)
            setAllSessions((current) =>
              current.map((item) => (item.id === info.id ? { ...item, title } : item)),
            )
            if (session()?.id === info.id) setSession({ ...session()!, title })
          }}
          onArchive={deleteRecentSession}
          onRefresh={() => refreshSessions()}
          onOpenRecycleBin={() => {
            setSessionOpen(false)
            openRecycleBin(historyDirectory())
          }}
          onClose={() => setSessionOpen(false)}
        />
      </Show>

      <Show when={recycleOpen()}>
        <RecycleBin
          sessions={recycleSessions()}
          loading={recycleLoading()}
          onRestore={restoreSession}
          onPurge={purgeSession}
          onEmpty={emptyRecycleBin}
          onRefresh={refreshRecycleBin}
          onClose={() => setRecycleOpen(false)}
        />
      </Show>

      <Show when={settingsOpen()}>
        <SettingsModal
          initialTab={settingsTab()}
          onClose={() => setSettingsOpen(false)}
          onToast={toast}
        />
      </Show>

      <Show when={infoOpen()}>
        <InfoModal
          mode={infoMode()}
          directory={workspaceDirectory()}
          projectID={session()?.projectID}
          context={{
            sessionID: session()?.id ?? "—",
            title: session()?.title ?? "新会话",
            agent: selectedAgent()?.name ?? defaultAgent()?.name ?? "",
            model: selected() ? modelName(selected()!) : "默认模型",
            running: currentStatus() === "working",
            elapsed: elapsedLabel(),
            messages: messages().length,
            ...(session()?.tokens
              ? {
                  tokens: {
                    input: session()!.tokens?.input ?? 0,
                    output: session()!.tokens?.output ?? 0,
                    reasoning: session()!.tokens?.reasoning ?? 0,
                  },
                }
              : {}),
            ...(typeof session()?.cost === "number" ? { cost: session()!.cost } : {}),
          }}
          onClose={() => setInfoOpen(false)}
          onToast={toast}
          onOpenFile={(path) => uiActions.openFile(path)}
        />
      </Show>

      <Show when={skillPickerOpen()}>
        <SkillPickerModal
          skills={skills()}
          onPick={(skillID) => {
            updateDraft((current) => `${current}@${skillID} `)
            queueMicrotask(() => composerInput?.focus())
          }}
          onClose={() => setSkillPickerOpen(false)}
        />
      </Show>

      <Show when={commandPanelOpen()}>
        <CommandPanelModal
          kind={commandPanelKind()}
          onClose={() => setCommandPanelOpen(false)}
          onToast={toast}
        />
      </Show>

      <Show when={modelsOpen()}>
        <ModelPicker
          catalog={catalog()}
          selected={selected()}
          selectedVariant={selectedVariant()}
          initialView={modelsInitialView()}
          onSelect={chooseModel}
          onClose={() => {
            setModelsOpen(false)
            setModelsInitialView("models")
          }}
          onReload={refreshCatalog}
          onToast={toast}
        />
      </Show>

      </div>

      <Show when={bootVisible()}>
        <div
          class="boot"
          classList={{ "is-ready": bootDone(), "is-leaving": bootLeaving() }}
          role="status"
          aria-live="polite"
          aria-busy={!bootDone()}
        >
          <div class="boot__mist" />
          <div class="boot__mist boot__mist--b" />
          <div class="boot__glow" />
          <div class="boot__vignette" />
          <div class="boot__grain" />
          <div class="boot__status">
            <div class="boot__track"><i /></div>
            <div class="boot__label">
              <span>{bootLabel()}</span>
              <span class="boot__dots"><i /><i /><i /></span>
            </div>
          </div>
        </div>
      </Show>
    </>
  )
}


