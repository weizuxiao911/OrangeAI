import { For, Show, createEffect, createMemo, createSignal, onCleanup, onMount } from "solid-js"
import type { ModelInfo } from "@opencode/client"
import { ApiError, api } from "../../services/api"
import "./ModelPicker.css"
import {
  DEFAULT_VARIANT,
  groupModels,
  modelName,
  providerConfigured,
  providerIntegrationID,
  providerLogo,
  providerName,
  type Catalog,
} from "../../services/catalog"

interface ModelPickerProps {
  readonly catalog: Catalog
  readonly selected: ModelInfo | null
  readonly selectedVariant: string | undefined
  readonly initialView?: "models" | "manage"
  readonly onSelect: (model: ModelInfo, variant?: string) => void
  readonly onClose: () => void
  readonly onReload: () => Promise<void>
  readonly onToast: (message: string) => void
}

type View = "models" | "manage" | "key" | "pick-model" | "pick-variant"

interface CredentialView {
  readonly id: string
  readonly integrationID: string
  readonly label: string
  readonly active: boolean
}

export const ProviderLogo = (props: { readonly id: string; readonly size?: number }) => (
  <img
    class="provider-logo"
    style={{ "--logo-size": `${props.size ?? 20}px` }}
    src={providerLogo(props.id)}
    alt=""
    decoding="async"
    onError={(event) => {
      event.currentTarget.src = "/providers/_generic.svg"
    }}
  />
)

export const ModelPicker = (props: ModelPickerProps) => {
  const [query, setQuery] = createSignal("")
  const [manageQuery, setManageQuery] = createSignal("")
  const [modelQuery, setModelQuery] = createSignal("")
  const [view, setView] = createSignal<View>(props.initialView ?? "models")
  const [keyProvider, setKeyProvider] = createSignal<string | null>(null)
  const [keyValue, setKeyValue] = createSignal("")
  const [keyError, setKeyError] = createSignal("")
  const [saving, setSaving] = createSignal(false)
  const [oauthBusy, setOauthBusy] = createSignal(false)
  const [oauthAttempt, setOauthAttempt] = createSignal<{
    attemptID: string
    url: string
    instructions: string
    mode: "auto" | "code"
    paste?: true
  } | null>(null)
  const [oauthCode, setOauthCode] = createSignal("")
  const [oauthError, setOauthError] = createSignal("")
  let oauthTimer: number | undefined
  const [returnView, setReturnView] = createSignal<View>("models")
  const [credentials, setCredentials] = createSignal<readonly CredentialView[]>([])
  const [loadingCredentials, setLoadingCredentials] = createSignal(false)
  const [pendingModel, setPendingModel] = createSignal<ModelInfo | null>(null)
  const [variantReturnView, setVariantReturnView] = createSignal<View>("models")
  const [closing, setClosing] = createSignal(false)
  let closeTimer: number | undefined
  let searchInput: HTMLInputElement | undefined
  let modelSearchInput: HTMLInputElement | undefined

  const close = () => {
    if (closing()) return
    setClosing(true)
    closeTimer = window.setTimeout(props.onClose, 160)
  }

  onCleanup(() => {
    window.clearTimeout(closeTimer)
    window.clearTimeout(oauthTimer)
  })

  const groups = createMemo(() => groupModels(props.catalog, query()))
  const keyAvailable = createMemo(() => {
    const providerID = keyProvider()
    if (!providerID) return true
    const integrationID = providerIntegrationID(props.catalog, providerID)
    const integration = props.catalog.integrations.find((item) => item.id === integrationID)
    return integration ? integration.methods.some((method) => method.type === "key") : true
  })
  const oauthMethods = createMemo(() => {
    const providerID = keyProvider()
    if (!providerID) return []
    const integrationID = providerIntegrationID(props.catalog, providerID)
    const integration = props.catalog.integrations.find((item) => item.id === integrationID)
    return (integration?.methods ?? []).filter(
      (method): method is Extract<typeof method, { type: "oauth" }> => method.type === "oauth",
    )
  })
  const providers = createMemo(() => {
    const map = new Map<string, { id: string; name: string; hasKey: boolean }>()
    for (const integration of props.catalog.integrations) {
      map.set(integration.id, {
        id: integration.id,
        name: providerName(props.catalog, integration.id),
        hasKey: integration.methods.some((method) => method.type === "key"),
      })
    }
    for (const provider of props.catalog.providers) {
      if (!map.has(provider.id)) {
        map.set(provider.id, {
          id: provider.id,
          name: providerName(props.catalog, provider.id),
          hasKey: true,
        })
      }
    }
    for (const model of props.catalog.models) {
      if (!map.has(model.providerID)) {
        map.set(model.providerID, {
          id: model.providerID,
          name: providerName(props.catalog, model.providerID),
          hasKey: false,
        })
      }
    }
    const needle = manageQuery().trim().toLowerCase()
    return [...map.values()]
      .filter((provider) => !needle || `${provider.name} ${provider.id}`.toLowerCase().includes(needle))
      .sort((a, b) => a.name.localeCompare(b.name))
  })

  const keyModels = createMemo(() => {
    const providerID = keyProvider()
    if (!providerID) return []
    const integrationID = providerIntegrationID(props.catalog, providerID)
    return props.catalog.models
      .filter(
        (model) =>
          model.providerID === providerID ||
          providerIntegrationID(props.catalog, model.providerID) === integrationID,
      )
      .sort((a, b) => modelName(a).localeCompare(modelName(b)))
  })

  const filteredKeyModels = createMemo(() => {
    const needle = modelQuery().trim().toLowerCase()
    if (!needle) return keyModels()
    return keyModels().filter((model) =>
      `${modelName(model)} ${model.id} ${model.modelID ?? ""}`.toLowerCase().includes(needle),
    )
  })

  createEffect(() => {
    if (view() !== "pick-model") return
    queueMicrotask(() => modelSearchInput?.focus())
  })

  const openKey = (providerID: string, from: View) => {
    setReturnView(from)
    setKeyProvider(providerID)
    setPendingModel(null)
    setKeyValue("")
    setKeyError("")
    setOauthAttempt(null)
    setOauthCode("")
    setOauthError("")
    setOauthBusy(false)
    setView("key")
    void refreshCredentials(providerID)
  }

  const refreshCredentials = async (providerID: string) => {
    setLoadingCredentials(true)
    try {
      const integrationID = providerIntegrationID(props.catalog, providerID)
      const list = await api.credentials()
      setCredentials(
        list
          .filter((credential) => credential.integrationID === integrationID)
          .map((credential) => ({
            id: credential.id,
            integrationID: credential.integrationID,
            label: credential.label,
            active: credential.active,
          })),
      )
    } catch {
      setCredentials([])
    } finally {
      setLoadingCredentials(false)
    }
  }

  const removeCredential = async (credentialID: string) => {
    const providerID = keyProvider()
    setCredentials((current) => current.filter((credential) => credential.id !== credentialID))
    if (providerID) await refreshCredentials(providerID)
    await props.onReload()
    try {
      await api.deleteCredential(credentialID)
      props.onToast("账户已删除")
    } catch (error) {
      const status = error instanceof ApiError ? error.status : 0
      if (status === 404) props.onToast("账户已不存在")
      else props.onToast(error instanceof Error ? error.message : "删除失败")
    } finally {
      if (providerID) await refreshCredentials(providerID)
      await props.onReload()
    }
  }

  const activateCredential = async (credentialID: string) => {
    try {
      await api.activateCredential(credentialID)
      const providerID = keyProvider()
      if (providerID) await refreshCredentials(providerID)
      await props.onReload()
      props.onToast("已切换当前账户")
    } catch (error) {
      props.onToast(error instanceof Error ? error.message : "切换失败")
    }
  }

  const submitKey = async () => {
    const providerID = keyProvider()
    if (!providerID) return
    const value = keyValue().trim()
    if (!value) {
      setKeyError("请输入 API Key")
      return
    }
    setSaving(true)
    setKeyError("")
    try {
      const integrationID = providerIntegrationID(props.catalog, providerID)
      await api.connectKey(integrationID, value)
      setKeyValue("")
      await props.onReload()
      await refreshCredentials(providerID)
      props.onToast("账户已连接")
      setView("pick-model")
    } catch (error) {
      setKeyError(error instanceof Error ? error.message : "保存失败")
    } finally {
      setSaving(false)
    }
  }

  const chooseProviderModel = (model: ModelInfo) => {
    setPendingModel(model)
    if ((model.variants?.length ?? 0) > 0) {
      setVariantReturnView("pick-model")
      setView("pick-variant")
      return
    }
    props.onSelect(model)
    close()
  }

  const chooseVariant = (variant: string) => {
    const model = pendingModel()
    if (!model) return
    props.onSelect(model, variant === DEFAULT_VARIANT ? undefined : variant)
    close()
  }

  const pollOAuth = (integrationID: string, attemptID: string) => {
    window.clearTimeout(oauthTimer)
    const tick = async () => {
      try {
        const status = await api.oauthStatus(integrationID, attemptID)
        if (status.status === "complete") {
          await api.completeOAuth(integrationID, attemptID, oauthCode().trim() || undefined)
          const providerID = keyProvider()
          setOauthAttempt(null)
          setOauthBusy(false)
          setOauthCode("")
          await props.onReload()
          if (providerID) await refreshCredentials(providerID)
          props.onToast("账户已连接")
          return
        }
        if (status.status === "failed" || status.status === "expired") {
          setOauthError(status.message ?? "OAuth 登录失败")
          setOauthBusy(false)
          return
        }
      } catch (error) {
        setOauthError(error instanceof Error ? error.message : "OAuth 状态查询失败")
        setOauthBusy(false)
        return
      }
      oauthTimer = window.setTimeout(tick, 1500)
    }
    oauthTimer = window.setTimeout(tick, 900)
  }

  const startOAuth = async (methodID: string) => {
    const providerID = keyProvider()
    if (!providerID) return
    setOauthBusy(true)
    setOauthError("")
    setOauthCode("")
    try {
      const integrationID = providerIntegrationID(props.catalog, providerID)
      const attempt = await api.connectOAuth(integrationID, methodID)
      setOauthAttempt(attempt)
      if (attempt.url.length > 0) {
        window.open(attempt.url, "_blank", "noopener,noreferrer")
      }
      pollOAuth(integrationID, attempt.attemptID)
    } catch (error) {
      setOauthBusy(false)
      setOauthError(error instanceof Error ? error.message : "OAuth 连接失败")
    }
  }

  const finishOAuth = async () => {
    const attempt = oauthAttempt()
    const providerID = keyProvider()
    if (!attempt || !providerID) return
    setOauthBusy(true)
    setOauthError("")
    try {
      const integrationID = providerIntegrationID(props.catalog, providerID)
      await api.completeOAuth(integrationID, attempt.attemptID, oauthCode().trim() || undefined)
      setOauthAttempt(null)
      setOauthCode("")
      await props.onReload()
      await refreshCredentials(providerID)
      props.onToast("账户已连接")
    } catch (error) {
      setOauthError(error instanceof Error ? error.message : "OAuth 完成失败")
    } finally {
      setOauthBusy(false)
    }
  }

  onMount(() => {
    searchInput?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  })

  return (
    <div class="modal-layer" classList={{ "is-closing": closing() }} role="presentation" onPointerDown={close}>
      <section
        class="model-modal model-picker"
        role="dialog"
        aria-modal="true"
        aria-label="选择模型"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <Show when={view() === "models"}>
          <header class="model-modal__head">
            <strong>选择模型</strong>
            <span class="grow" />
            <button class="model-manage" onClick={() => setView("manage")}>模型管理</button>
          </header>
          <div class="model-modal__toolbar">
            <label class="model-search">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="11" cy="11" r="6.2" />
                <path d="m16 16 4 4" />
              </svg>
              <input
                ref={searchInput}
                value={query()}
                onInput={(event) => setQuery(event.currentTarget.value)}
                placeholder="搜索模型"
                autocomplete="off"
                spellcheck={false}
              />
            </label>
          </div>
        </Show>

        <Show when={view() === "manage"}>
          <header class="model-modal__head model-modal__head--sub">
            <button class="icon-button" aria-label="返回" onClick={() => setView("models")}>
              <svg viewBox="0 0 24 24"><path d="m14 6-6 6 6 6" /></svg>
            </button>
            <strong>模型管理</strong>
            <span class="grow" />
          </header>
          <div class="model-modal__toolbar">
            <label class="model-search">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="11" cy="11" r="6.2" />
                <path d="m16 16 4 4" />
              </svg>
              <input
                value={manageQuery()}
                onInput={(event) => setManageQuery(event.currentTarget.value)}
                placeholder="搜索服务商"
                autocomplete="off"
                spellcheck={false}
              />
            </label>
          </div>
        </Show>

        <Show when={view() === "key"}>
          <header class="model-modal__head model-modal__head--sub">
            <button class="icon-button" aria-label="返回" onClick={() => setView(returnView())}>
              <svg viewBox="0 0 24 24"><path d="m14 6-6 6 6 6" /></svg>
            </button>
            <strong>连接 {providerName(props.catalog, keyProvider() ?? "")}</strong>
            <span class="grow" />
          </header>
        </Show>

        <Show when={view() === "pick-model"}>
          <header class="model-modal__head model-modal__head--sub">
            <button class="icon-button" aria-label="返回" onClick={() => setView("key")}>
              <svg viewBox="0 0 24 24"><path d="m14 6-6 6 6 6" /></svg>
            </button>
            <strong>选择模型</strong>
            <span class="model-modal__hint">
              {providerName(props.catalog, keyProvider() ?? "")}
            </span>
            <span class="grow" />
            <button class="model-manage" onClick={() => void props.onReload()}>刷新</button>
          </header>
          <Show when={keyModels().length > 0}>
            <div class="model-modal__toolbar">
              <label class="model-search">
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <circle cx="11" cy="11" r="6.2" />
                  <path d="m16 16 4 4" />
                </svg>
                <input
                  ref={modelSearchInput}
                  value={modelQuery()}
                  onInput={(event) => setModelQuery(event.currentTarget.value)}
                  placeholder="搜索模型"
                  autocomplete="off"
                  spellcheck={false}
                />
              </label>
            </div>
          </Show>
        </Show>

        <Show when={view() === "pick-variant"}>
          <header class="model-modal__head model-modal__head--sub">
            <button class="icon-button" aria-label="返回" onClick={() => setView(variantReturnView())}>
              <svg viewBox="0 0 24 24"><path d="m14 6-6 6 6 6" /></svg>
            </button>
            <strong>选择变体</strong>
            <span class="grow" />
          </header>
        </Show>

        <div class="model-modal__body">
          <Show when={view() === "models"}>
            <Show when={props.catalog.status === "loading"}>
              <div class="model-state">正在加载模型…</div>
            </Show>
            <Show when={props.catalog.status === "error"}>
              <div class="model-state model-state--error">{props.catalog.error}</div>
            </Show>
            <Show when={props.catalog.status === "ready" && groups().length === 0}>
              <div class="model-state">没有匹配的模型</div>
            </Show>
            <For each={groups()}>
              {(group) => (
                <section class="model-group">
                  <header class="model-group__head">
                    <ProviderLogo id={group.providerID} />
                    <span class="model-group__name">{group.providerName}</span>
                  </header>
                  <For each={group.models}>
                    {(model) => (
                      <button
                        class="model-item"
                        classList={{
                          "is-selected":
                            props.selected?.id === model.id &&
                            props.selected?.providerID === model.providerID,
                        }}
                        onClick={() => {
                          if ((model.variants?.length ?? 0) > 0) {
                            setPendingModel(model)
                            setVariantReturnView("models")
                            setView("pick-variant")
                            return
                          }
                          props.onSelect(model)
                          close()
                        }}
                      >
                        <span class="model-item__body">
                          <span class="model-item__name">{modelName(model)}</span>
                        </span>
                        <Show when={/free/i.test(`${model.name ?? ""} ${model.modelID ?? model.id}`)}>
                          <span class="model-item__free">免费</span>
                        </Show>
                        <svg class="model-item__check" viewBox="0 0 24 24" aria-hidden="true">
                          <path d="m4.5 12.5 4.8 4.8L19.5 7" />
                        </svg>
                      </button>
                    )}
                  </For>
                </section>
              )}
            </For>
          </Show>

          <Show when={view() === "manage"}>
            <Show when={props.catalog.status === "loading"}>
              <div class="model-state">正在加载服务商…</div>
            </Show>
            <Show when={props.catalog.status === "error"}>
              <div class="model-state model-state--error">{props.catalog.error}</div>
            </Show>
            <Show when={props.catalog.status === "ready" && providers().length === 0}>
              <div class="model-state">没有匹配的服务商</div>
            </Show>
            <For each={providers()}>
              {(provider) => (
                <button class="provider-row" onClick={() => openKey(provider.id, "manage")}>
                  <ProviderLogo id={provider.id} size={22} />
                  <span class="provider-row__body">
                    <strong>{provider.name}</strong>
                    <small>{provider.id}</small>
                  </span>
                  <Show
                    when={providerConfigured(props.catalog, provider.id)}
                    fallback={
                      <span class="provider-action">
                        {provider.hasKey ? "设置 Key" : "环境变量"}
                      </span>
                    }
                  >
                    <span class="provider-status">已配置</span>
                  </Show>
                </button>
              )}
            </For>
          </Show>

          <Show when={view() === "key"}>
            <div class="key-view">
              <div class="key-provider">
                <ProviderLogo id={keyProvider() ?? ""} size={28} />
                <span>
                  <strong>{providerName(props.catalog, keyProvider() ?? "")}</strong>
                  <small>{providerIntegrationID(props.catalog, keyProvider() ?? "")}</small>
                </span>
              </div>

              <Show when={loadingCredentials()}>
                <div class="model-state">正在加载账户…</div>
              </Show>
              <Show when={!loadingCredentials() && credentials().length > 0}>
                <div class="key-section-title">已连接账户</div>
                <For each={credentials()}>
                  {(credential) => (
                    <div class="account-row">
                      <span class="account-dot" classList={{ "is-active": credential.active }} />
                      <span class="account-label">{credential.label}</span>
                      <Show when={credential.active}>
                        <span class="account-current">当前</span>
                      </Show>
                      <Show when={!credential.active}>
                        <button class="text-link" onClick={() => void activateCredential(credential.id)}>
                          设为当前
                        </button>
                      </Show>
                      <button
                        class="text-link text-link--danger"
                        onClick={() => void removeCredential(credential.id)}
                      >
                        删除
                      </button>
                    </div>
                  )}
                </For>
              </Show>

              <Show when={keyModels().length > 0}>
                <button class="key-model-entry" onClick={() => setView("pick-model")}>
                  <span>选择该服务商的模型</span>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
                </button>
              </Show>

              <Show when={oauthMethods().length > 0}>
                <div class="key-section-title">OAuth 登录</div>
                <div class="oauth-methods">
                  <For each={oauthMethods()}>
                    {(method) => (
                      <button
                        class="button button--ghost"
                        disabled={oauthBusy()}
                        onClick={() => void startOAuth(method.id)}
                      >
                        {method.label || "OAuth 登录"}
                      </button>
                    )}
                  </For>
                </div>
                <Show when={oauthAttempt()}>
                  <p class="key-hint">
                    {oauthAttempt()!.instructions ||
                      "已打开授权页面，完成授权后会自动刷新账户。"}
                  </p>
                  <Show when={oauthAttempt()!.mode === "code" || oauthAttempt()!.paste}>
                    <label class="key-field">
                      <span>授权码</span>
                      <input
                        class="text-input"
                        value={oauthCode()}
                        onInput={(event) => setOauthCode(event.currentTarget.value)}
                        placeholder="粘贴授权码"
                        autocomplete="off"
                        spellcheck={false}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" && !event.isComposing) void finishOAuth()
                        }}
                      />
                    </label>
                  </Show>
                </Show>
                <Show when={oauthError()}>
                  <p class="key-error">{oauthError()}</p>
                </Show>
              </Show>

              <Show when={keyAvailable()}>
                <div class="key-section-title">添加账户</div>
                <p class="key-hint">
                  输入你的 {providerName(props.catalog, keyProvider() ?? "")} API 密钥以连接账户。
                </p>
                <label class="key-field">
                  <span>API 密钥</span>
                  <input
                    type="password"
                    value={keyValue()}
                    onInput={(event) => setKeyValue(event.currentTarget.value)}
                    placeholder="API 密钥"
                    autocomplete="off"
                    spellcheck={false}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && !event.isComposing) void submitKey()
                    }}
                  />
                </label>
                <Show when={keyError()}>
                  <p class="key-error">{keyError()}</p>
                </Show>
              </Show>
              <Show when={!keyAvailable() && oauthMethods().length === 0}>
                <p class="key-hint">
                  该服务商通过环境变量或其他方式连接，暂不支持在此添加 API 密钥。
                </p>
              </Show>
            </div>
          </Show>

          <Show when={view() === "pick-model"}>
            <div class="key-view">
              <Show when={keyModels().length === 0}>
                <div class="model-state">
                  {props.catalog.status === "loading" ? "正在加载模型…" : "该服务商暂无可用模型"}
                </div>
              </Show>

              <Show when={keyModels().length > 0}>
                <div class="key-section-title">可用模型 · {filteredKeyModels().length}</div>
                <Show when={filteredKeyModels().length === 0}>
                  <div class="model-state">没有匹配的模型</div>
                </Show>
                <div class="key-model-list">
                  <For each={filteredKeyModels()}>
                    {(model) => {
                      const selected = () =>
                        props.selected?.id === model.id &&
                        props.selected?.providerID === model.providerID
                      return (
                        <button
                          class="model-item key-model-item"
                          classList={{ "is-selected": selected() }}
                          onClick={() => chooseProviderModel(model)}
                        >
                          <span class="model-item__body">
                            <span class="model-item__name">{modelName(model)}</span>
                          </span>
                          <Show when={(model.variants?.length ?? 0) > 0}>
                            <span class="model-item__free">变体</span>
                          </Show>
                          <Show when={selected()}>
                            <svg class="model-item__check" viewBox="0 0 24 24" aria-hidden="true">
                              <path d="m4.5 12.5 4.8 4.8L19.5 7" />
                            </svg>
                          </Show>
                          <Show when={(model.variants?.length ?? 0) > 0}>
                            <svg class="key-model-arrow" viewBox="0 0 24 24" aria-hidden="true">
                              <path d="m9 6 6 6-6 6" />
                            </svg>
                          </Show>
                        </button>
                      )
                    }}
                  </For>
                </div>
              </Show>
            </div>
          </Show>

          <Show when={view() === "pick-variant"}>
            <div class="key-view">
              <div class="key-provider">
                <ProviderLogo id={pendingModel()?.providerID ?? ""} size={28} />
                <span>
                  <strong>{pendingModel() ? modelName(pendingModel()!) : "选择变体"}</strong>
                  <small>{pendingModel()?.modelID ?? ""}</small>
                </span>
              </div>

              <div class="key-section-title">可用变体</div>
              <div class="key-model-list">
                <button
                  class="model-item key-model-item"
                  classList={{
                    "is-selected":
                      props.selected?.id === pendingModel()?.id &&
                      (props.selectedVariant === undefined ||
                        props.selectedVariant === DEFAULT_VARIANT),
                  }}
                  onClick={() => chooseVariant(DEFAULT_VARIANT)}
                >
                  <span class="model-item__body">
                    <span class="model-item__name">default</span>
                  </span>
                </button>
                <For each={pendingModel()?.variants ?? []}>
                  {(variant) => {
                    const selected = () =>
                      props.selected?.id === pendingModel()?.id &&
                      props.selectedVariant === variant.id
                    return (
                      <button
                        class="model-item key-model-item"
                        classList={{ "is-selected": selected() }}
                        onClick={() => chooseVariant(variant.id)}
                      >
                        <span class="model-item__body">
                          <span class="model-item__name">{variant.id}</span>
                        </span>
                        <Show when={selected()}>
                          <svg class="model-item__check" viewBox="0 0 24 24" aria-hidden="true">
                            <path d="m4.5 12.5 4.8 4.8L19.5 7" />
                          </svg>
                        </Show>
                      </button>
                    )
                  }}
                </For>
              </div>
              <p class="key-hint">选择后立即切换当前模型。</p>
            </div>
          </Show>
        </div>

        <Show when={view() === "key"}>
          <footer class="model-modal__footer">
            <button class="button button--ghost" onClick={() => setView(returnView())}>
              取消
            </button>
            <Show
              when={oauthAttempt() && (oauthAttempt()!.mode === "code" || oauthAttempt()!.paste)}
              fallback={
                <Show when={keyAvailable()}>
                  <button class="button button--primary" disabled={saving()} onClick={() => void submitKey()}>
                    {saving() ? "连接中…" : "继续"}
                  </button>
                </Show>
              }
            >
              <button class="button button--primary" disabled={oauthBusy()} onClick={() => void finishOAuth()}>
                {oauthBusy() ? "完成中…" : "完成登录"}
              </button>
            </Show>
          </footer>
        </Show>
      </section>
    </div>
  )
}
