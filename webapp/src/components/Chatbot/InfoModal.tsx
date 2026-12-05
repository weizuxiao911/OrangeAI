import { For, Show, createSignal, onCleanup, onMount } from "solid-js"
import { api, type SessionStatsInfo } from "../../services/api"
import "./InfoModal.css"

export type InfoMode = "usage" | "status" | "stats"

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
  readonly onClose: () => void
  readonly onToast: (message: string) => void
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

export const InfoModal = (props: InfoModalProps) => {
  const [stats, setStats] = createSignal<SessionStatsInfo | null>(null)
  const [loading, setLoading] = createSignal(false)

  const loadStats = async () => {
    setLoading(true)
    try {
      setStats(await api.sessionStats({ tools: "summary" }))
    } catch (error) {
      props.onToast(error instanceof Error ? error.message : "加载用量失败")
    } finally {
      setLoading(false)
    }
  }

  onMount(() => {
    if (props.mode === "usage") void loadStats()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") props.onClose()
    }
    window.addEventListener("keydown", onKey)
    onCleanup(() => window.removeEventListener("keydown", onKey))
  })

  const title = () =>
    props.mode === "usage" ? "用量概览" : props.mode === "status" ? "当前状态" : "本会话统计"

  return (
    <div class="modal-layer" role="presentation" onPointerDown={props.onClose}>
      <section
        class="model-modal info-modal"
        role="dialog"
        aria-modal="true"
        aria-label={title()}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <header class="model-modal__head">
          <strong>{title()}</strong>
          <span class="grow" />
          <Show when={props.mode === "usage" || props.mode === "stats"}>
            <button class="info-refresh info-refresh--head" onClick={() => void loadStats()} disabled={loading()}>
              {loading() ? "刷新中…" : props.mode === "usage" ? "刷新用量" : "刷新统计"}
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
            </div>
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
            <Show
              when={stats()}
              fallback={
                <div class="info-placeholder">
                  {loading() ? "正在读取本地用量…" : "暂无用量数据"}
                </div>
              }
            >
              {(data) => (
                <>
                  <div class="info-stats">
                    <Stat label="会话数" value={exact(data().sessions)} />
                    <Stat label="子会话" value={exact(data().subagents)} />
                    <Stat label="提问" value={exact(data().prompts)} />
                    <Stat label="步骤" value={exact(data().steps)} />
                    <Stat
                      label="Tokens"
                      value={compact(
                        data().tokens.input + data().tokens.output + data().tokens.reasoning,
                      )}
                      hint={`输入 ${compact(data().tokens.input)} · 输出 ${compact(data().tokens.output)} · 推理 ${compact(data().tokens.reasoning)} · 缓存读取 ${compact(data().tokens.cache.read)}`}
                    />
                    <Stat label="成本" value={money(data().cost)} />
                    <Stat label="活跃天数" value={exact(data().activeDays)} hint={`连续 ${data().streak} 天`} />
                    <Show when={data().tools.totals}>
                      {(totals) => (
                        <Stat
                          label="工具调用"
                          value={exact(totals().calls)}
                          hint={`成功 ${totals().succeeded} · 失败 ${totals().failed} · 未完成 ${totals().unfinished}`}
                        />
                      )}
                    </Show>
                  </div>

                  <Show when={data().models.length > 0}>
                    <div class="info-section">
                      <div class="info-section__title">按模型</div>
                      <For each={data().models}>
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
                      <div class="info-section__title">近期活跃</div>
                      <For each={[...data().activity].reverse().slice(0, 7)}>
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
        </div>
      </section>
    </div>
  )
}
