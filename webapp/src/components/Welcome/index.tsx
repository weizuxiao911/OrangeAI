import { Show, createEffect, createSignal, onCleanup, type JSX } from "solid-js"
import { Mdx, type MdxComponents } from "../Chatbot/Mdx"
import { loadAppMdx } from "../../services/apps"
import "./Welcome.css"

export interface WelcomeProps {
  readonly onPick: (prompt: string) => void
  readonly onOpenTasks: () => void
}

const FolderIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M4 7.5A1.5 1.5 0 0 1 5.5 6H10l1.8 1.8h6.7A1.5 1.5 0 0 1 20 9.3v8.2a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5Z" />
    <path d="M4 10h16" />
  </svg>
)

const WrenchIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M14.5 6.5a4 4 0 0 0-5.2 5.2L4 17v3h3l5.3-5.3a4 4 0 0 0 5.2-5.2l-2.4 2.4-2.1-2.1Z" />
  </svg>
)

const SparkIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="m12 3 1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7Z" />
    <path d="m18.5 16 .7 2.3 2.3.7-2.3.7-.7 2.3-.7-2.3-2.3-.7 2.3-.7Z" />
  </svg>
)

const ClockIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="8" />
    <path d="M12 8v4l2.5 1.5" />
  </svg>
)

const iconOf = (value: string | undefined): (() => JSX.Element) => {
  if (value === "folder") return FolderIcon
  if (value === "wrench") return WrenchIcon
  if (value === "clock") return ClockIcon
  return SparkIcon
}

const WelcomeSkeleton = () => (
  <div class="welcome welcome--skeleton" aria-hidden="true">
    <div class="welcome__skeleton-eyebrow" />
    <div class="welcome__skeleton-title" />
    <div class="welcome__skeleton-desc" />
    <div class="welcome__grid">
      <div class="welcome__skeleton-card" />
      <div class="welcome__skeleton-card" />
      <div class="welcome__skeleton-card" />
      <div class="welcome__skeleton-card" />
    </div>
  </div>
)

const WelcomeError = (props: { readonly message: string; readonly onRetry: () => void }) => (
  <div class="welcome__error">
    <strong>欢迎内容没有加载出来</strong>
    <span>{props.message}</span>
    <button type="button" onClick={props.onRetry}>
      重新加载
    </button>
  </div>
)

export const Welcome = (props: WelcomeProps) => {
  const [source, setSource] = createSignal<string | null>(null)
  const [loading, setLoading] = createSignal(true)
  const [error, setError] = createSignal("")
  const [retry, setRetry] = createSignal(0)

  createEffect(() => {
    retry()
    let alive = true
    setLoading(true)
    setError("")
    void loadAppMdx("dashboard").then(
      (value) => {
        if (!alive) return
        setSource(value)
        setLoading(false)
      },
      (cause: unknown) => {
        if (!alive) return
        setSource(null)
        setLoading(false)
        setError(cause instanceof Error ? cause.message : "配置文件读取失败。")
      },
    )
    onCleanup(() => {
      alive = false
    })
  })

  const WelcomeCards = (cardProps: { readonly children?: JSX.Element }) => (
    <div class="welcome__grid">{cardProps.children}</div>
  )

  const WelcomeCard = (cardProps: {
    readonly icon?: string
    readonly title?: string
    readonly description?: string
    readonly prompt?: string
    readonly action?: string
  }) => {
    const Icon = iconOf(cardProps.icon)
    const actionable = cardProps.action === "tasks" || (cardProps.prompt ?? "").length > 0
    return (
      <button
        type="button"
        class="welcome-card"
        disabled={!actionable}
        onClick={() => {
          if (cardProps.action === "tasks") props.onOpenTasks()
          else if (cardProps.prompt !== undefined) props.onPick(cardProps.prompt)
        }}
      >
        <span class="welcome-card__icon">
          <Icon />
        </span>
        <span class="welcome-card__text">
          <strong>{cardProps.title ?? ""}</strong>
          <span>{cardProps.description ?? ""}</span>
        </span>
        <svg class="welcome-card__arrow" viewBox="0 0 24 24" aria-hidden="true">
          <path d="m9 6 6 6-6 6" />
        </svg>
      </button>
    )
  }

  const components: MdxComponents = {
    WelcomeCards,
    WelcomeCard,
  }

  return (
    <div class="welcome">
      <Show when={!loading()} fallback={<WelcomeSkeleton />}>
        <Show
          when={source() !== null}
          fallback={
            error().length > 0 ? (
              <WelcomeError message={error()} onRetry={() => setRetry((value) => value + 1)} />
            ) : null
          }
        >
          <div class="welcome__mdx">
            <Mdx
              source={source()!}
              components={components}
              fallback={<WelcomeSkeleton />}
              onError={(cause) => {
                console.warn("[welcome] dashboard.mdx compile failed", cause)
                setSource(null)
                setError("欢迎内容格式有误，检查 config/apps/dashboard.mdx。")
              }}
            />
          </div>
        </Show>
      </Show>
    </div>
  )
}
