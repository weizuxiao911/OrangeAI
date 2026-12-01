import type { IntegrationInfo, ModelInfo, ProviderInfo } from "@opencode/client"
import { api } from "./api"
import { CACHED_PROVIDER_LOGOS } from "./providerLogos"

export interface Catalog {
  readonly status: "loading" | "ready" | "error"
  readonly models: readonly ModelInfo[]
  readonly providers: readonly ProviderInfo[]
  readonly integrations: readonly IntegrationInfo[]
  readonly defaultModel: ModelInfo | null
  readonly error?: string
}

const PROVIDER_LOGOS: Readonly<Record<string, string>> = {
  ollama: "/providers/_generic.svg",
}

const PROVIDER_NAMES: Readonly<Record<string, string>> = {
  opencode: "OpenCode",
  "opencode-go": "OpenCode Go",
  zenmux: "ZenMux",
  "volcengine-coding-plan": "火山引擎 Coding Plan",
  deepseek: "DeepSeek",
  moonshotai: "Moonshot AI",
  minimax: "MiniMax",
}

export const loadCatalog = async (): Promise<Catalog> => {
  const [models, providers, defaultModel, integrations] = await Promise.allSettled([
    api.models(),
    api.providers(),
    api.defaultModel(),
    api.integrations(),
  ])

  const modelList = models.status === "fulfilled" ? models.value : []
  const providerList = providers.status === "fulfilled" ? providers.value : []
  const integrationList = integrations.status === "fulfilled" ? integrations.value : []
  const fallback = defaultModel.status === "fulfilled" ? defaultModel.value : null

  // The authoritative signal is the connection state reported by OpenCode:
  // a provider is usable only when its integration has at least one connected
  // credential. Built-in free providers and localhost auto-discovery therefore
  // disappear as soon as they are disconnected, without a hardcoded ID list.
  const connected = new Set(
    integrationList
      .filter((integration) => (integration.connections?.length ?? 0) > 0)
      .map((integration) => integration.id),
  )
  const integrationOf = new Map(
    providerList.map((provider) => [provider.id, provider.integrationID ?? provider.id]),
  )
  const visible = (providerID: string): boolean =>
    connected.has(integrationOf.get(providerID) ?? providerID)

  const visibleModels = modelList.filter((model) => visible(model.providerID))
  const visibleProviders = providerList.filter((provider) => visible(provider.id))
  const visibleDefault = fallback && visible(fallback.providerID) ? fallback : null
  const resolvedModels =
    visibleModels.length > 0 ? visibleModels : visibleDefault ? [visibleDefault] : []
  const error =
    models.status === "rejected" && providers.status === "rejected"
      ? "无法连接本地服务，请确认服务已启动。"
      : integrations.status === "rejected"
        ? "无法加载服务商目录，请稍后重试。"
        : undefined

  return {
    status: error ? "error" : "ready",
    models: resolvedModels,
    providers: visibleProviders,
    integrations: integrationList,
    defaultModel: visibleDefault,
    ...(error ? { error } : {}),
  }
}

export const providerFor = (catalog: Catalog, providerID: string): ProviderInfo | undefined =>
  catalog.providers.find(
    (provider) => provider.id === providerID || provider.integrationID === providerID,
  )

export const providerName = (catalog: Catalog, providerID: string): string =>
  providerFor(catalog, providerID)?.name ??
  catalog.integrations.find((integration) => integration.id === providerID)?.name ??
  PROVIDER_NAMES[providerID] ??
  providerID

// models.dev 全量图标已缓存到 public/providers；优先本地，未缓存的 provider
// 再走 models.dev，两者都不可用时由 ProviderLogo 回退到本地通用图标。
export const providerLogo = (providerID: string): string =>
  PROVIDER_LOGOS[providerID] ??
  (CACHED_PROVIDER_LOGOS.has(providerID)
    ? `/providers/${encodeURIComponent(providerID)}.svg`
    : `https://models.dev/logos/${encodeURIComponent(providerID)}.svg`)

export const providerIntegrationID = (catalog: Catalog, providerID: string): string => {
  const provider = providerFor(catalog, providerID)
  return provider?.integrationID ?? provider?.id ?? providerID
}

export const providerConfigured = (catalog: Catalog, providerID: string): boolean => {
  const integrationID = providerIntegrationID(catalog, providerID)
  const integration = catalog.integrations.find((item) => item.id === integrationID)
  return (integration?.connections?.length ?? 0) > 0
}

export interface ModelGroup {
  readonly providerID: string
  readonly providerName: string
  readonly models: readonly ModelInfo[]
}

export const groupModels = (catalog: Catalog, query: string): readonly ModelGroup[] => {
  const needle = query.trim().toLowerCase()
  const groups = new Map<string, ModelInfo[]>()

  for (const model of catalog.models) {
    const providerID = model.providerID
    const name = providerName(catalog, providerID)
    const haystack = `${name} ${providerID} ${model.name ?? ""} ${model.id}`.toLowerCase()
    if (needle && !haystack.includes(needle)) continue
    const list = groups.get(providerID)
    if (list) list.push(model)
    else groups.set(providerID, [model])
  }

  return [...groups.entries()]
    .map(([providerID, models]) => ({
      providerID,
      providerName: providerName(catalog, providerID),
      models,
    }))
    .sort((a, b) => a.providerName.localeCompare(b.providerName))
}

export const modelName = (model: ModelInfo): string => model.name ?? model.modelID ?? model.id

export const modelRef = (
  model: ModelInfo,
  variant?: string,
): { id: string; providerID: string; variant?: string } => ({
  id: model.modelID ?? model.id,
  providerID: model.providerID,
  ...(variant ? { variant } : {}),
})

/** Sentinel for the official "default" variant: no variant, model default settings. */
export const DEFAULT_VARIANT = ""
export const normalizeVariant = (variant: string | undefined): string | undefined =>
  variant === DEFAULT_VARIANT || (variant?.length ?? 0) === 0 ? undefined : variant
