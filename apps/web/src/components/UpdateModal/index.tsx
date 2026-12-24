import { Show, createSignal, onCleanup, onMount } from "solid-js"
import { Markdown } from "../Markdown"
import {
  cancelUpdateDownload,
  compareVersions,
  fetchUpdateCapability,
  fetchUpdateStatus,
  installUpdate,
  startUpdateDownload,
  type UpdateCapability,
  type UpdateInfo,
  type UpdateStatus,
} from "../../services/update"
import "./UpdateModal.css"

export interface UpdateModalProps {
  readonly info: UpdateInfo
  readonly onClose: () => void
  readonly onOpenExternal: (url: string) => void
}

type Phase = "idle" | "downloading" | "ready" | "installing" | "restarting" | "error"

const formatBytes = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB"
  const mb = bytes / (1024 * 1024)
  return mb >= 100 ? `${mb.toFixed(0)} MB` : `${mb.toFixed(1)} MB`
}

export const UpdateModal = (props: UpdateModalProps) => {
  const [capability, setCapability] = createSignal<UpdateCapability | null>(null)
  const [capabilityLoaded, setCapabilityLoaded] = createSignal(false)
  const [phase, setPhase] = createSignal<Phase>("idle")
  const [status, setStatus] = createSignal<UpdateStatus | null>(null)
  const [error, setError] = createSignal("")
  let pollTimer: number | undefined
  let bootTimer: number | undefined
  let disposed = false

  const stopPolling = (): void => {
    if (pollTimer !== undefined) {
      window.clearTimeout(pollTimer)
      pollTimer = undefined
    }
  }

  const stopBootWatch = (): void => {
    if (bootTimer !== undefined) {
      window.clearTimeout(bootTimer)
      bootTimer = undefined
    }
  }

  const locked = (): boolean => phase() === "installing" || phase() === "restarting"

  /** 当前运行方式 + 发布信息是否齐全到可以应用内安装。 */
  const canAutoInstall = (): boolean => {
    const info = props.info
    return (
      capability()?.supported === true &&
      info.downloadUrl !== null &&
      info.sha256 !== null &&
      info.size !== null &&
      info.assetName !== null
    )
  }

  const hintText = (): string => {
    if (!capabilityLoaded() || phase() !== "idle" || canAutoInstall()) return ""
    const current = capability()
    if (!current || !current.supported) {
      return current?.reason ?? "当前运行方式不支持应用内更新，请到发布页下载安装包。"
    }
    if (!props.info.downloadUrl) return "该版本没有匹配当前平台的安装包，请到发布页下载。"
    return "该版本未提供安装包校验信息，请到发布页下载安装包。"
  }

  const progressPercent = (): number => {
    const current = status()
    if (!current || current.total <= 0) return 0
    return Math.max(0, Math.min(100, Math.round((current.received / current.total) * 100)))
  }

  const receivedBytes = (): number => status()?.received ?? 0
  const totalBytes = (): number => status()?.total ?? props.info.size ?? 0

  const pollStatus = (): void => {
    stopPolling()
    pollTimer = window.setTimeout(() => {
      void fetchUpdateStatus(props.info.version)
        .then((next) => {
          if (disposed) return
          setStatus(next)
          if (next.phase === "ready") {
            setPhase("ready")
            return
          }
          if (next.phase === "error") {
            setError(next.error ?? "下载更新失败，请重试")
            setPhase("error")
            return
          }
          if (next.phase === "downloading") {
            setPhase("downloading")
            pollStatus()
            return
          }
          if (next.phase === "installing") {
            setPhase("restarting")
            watchBoot()
            return
          }
          setPhase("idle")
        })
        .catch(() => {
          if (!disposed) pollStatus()
        })
    }, 400)
  }

  const watchBoot = (): void => {
    setPhase("restarting")
    stopBootWatch()
    const deadline = Date.now() + 90_000
    const tick = (): void => {
      if (disposed) return
      void fetch("/api/boot", { cache: "no-store" })
        .then(async (response) => {
          if (disposed) return
          if (response.ok) {
            const payload = (await response.json()) as { version?: unknown }
            if (
              typeof payload.version === "string" &&
              compareVersions(payload.version, props.info.version) === 0
            ) {
              window.location.reload()
              return
            }
          }
        })
        .catch(() => undefined)
        .finally(() => {
          if (disposed) return
          if (Date.now() > deadline) {
            setError("未能检测到新版本启动，请手动重新打开橙子AI")
            setPhase("error")
            return
          }
          bootTimer = window.setTimeout(tick, 800)
        })
    }
    bootTimer = window.setTimeout(tick, 800)
  }

  const beginDownload = (): void => {
    if (phase() === "downloading" || locked()) return
    setError("")
    setStatus(null)
    setPhase("downloading")
    void startUpdateDownload(props.info)
      .then((next) => {
        if (disposed) return
        setStatus(next)
        if (next.phase === "ready") {
          setPhase("ready")
          return
        }
        if (next.phase === "error") {
          setError(next.error ?? "下载更新失败，请重试")
          setPhase("error")
          return
        }
        setPhase("downloading")
        pollStatus()
      })
      .catch((cause: unknown) => {
        if (disposed) return
        setError(cause instanceof Error ? cause.message : "开始下载失败，请重试")
        setPhase("error")
      })
  }

  const cancelDownload = (): void => {
    stopPolling()
    void cancelUpdateDownload()
      .catch(() => undefined)
      .then(() => {
        if (disposed) return
        setStatus(null)
        setPhase("idle")
      })
  }

  const beginInstall = (): void => {
    if (phase() !== "ready") return
    setError("")
    setPhase("installing")
    void installUpdate(props.info.version)
      .then(() => {
        if (disposed) return
        watchBoot()
      })
      .catch((cause: unknown) => {
        if (disposed) return
        setError(cause instanceof Error ? cause.message : "启动更新安装失败，请稍后重试")
        setPhase("error")
      })
  }

  const close = (): void => {
    if (locked()) return
    props.onClose()
  }

  onMount(() => {
    void fetchUpdateCapability()
      .then((current) => {
        if (!disposed) setCapability(current)
      })
      .catch(() => {
        if (!disposed) setCapability(null)
      })
      .finally(() => {
        if (!disposed) setCapabilityLoaded(true)
      })

    // 页面刷新后恢复进度 / 暂存状态
    void fetchUpdateStatus(props.info.version)
      .then((current) => {
        if (disposed) return
        if (current.phase === "ready") {
          setStatus(current)
          setPhase("ready")
        } else if (current.phase === "downloading") {
          setStatus(current)
          setPhase("downloading")
          pollStatus()
        } else if (current.phase === "installing") {
          setPhase("restarting")
          watchBoot()
        } else if (current.phase === "error") {
          setStatus(current)
          setError(current.error ?? "下载更新失败，请重试")
          setPhase("error")
        }
      })
      .catch(() => undefined)
  })

  onCleanup(() => {
    disposed = true
    stopPolling()
    stopBootWatch()
  })

  return (
    <div class="update-modal" role="dialog" aria-modal="true" aria-label="发现新版本">
      <div class="update-modal__mask" onClick={close} />
      <section class="update-modal__card">
        <header class="update-modal__head">
          <div class="update-modal__title">
            <span class="update-modal__eyebrow">发现新版本</span>
            <strong>{props.info.tag || `v${props.info.version}`}</strong>
            <Show when={props.info.name && props.info.name !== props.info.tag}>
              <span class="update-modal__name">{props.info.name}</span>
            </Show>
          </div>
          <button
            type="button"
            class="update-modal__later update-modal__release"
            onClick={() => props.onOpenExternal(props.info.url)}
          >
            查看发布页
          </button>
          <Show when={!locked()}>
            <button
              type="button"
              class="update-modal__close"
              aria-label="关闭"
              onClick={close}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="m6 6 12 12M18 6 6 18" />
              </svg>
            </button>
          </Show>
        </header>

        <div class="update-modal__meta">
          <span>当前 v{props.info.current}</span>
          <span class="update-modal__arrow">→</span>
          <span class="update-modal__latest">v{props.info.version}</span>
          <Show when={props.info.publishedAt.length > 0}>
            <span class="update-modal__date">
              {new Date(props.info.publishedAt).toLocaleDateString("zh-CN")}
            </span>
          </Show>
        </div>

        <div class="update-modal__notes">
          <Show
            when={props.info.notes.trim().length > 0}
            fallback={<p class="update-modal__empty">这个版本没有填写更新说明。</p>}
          >
            <Markdown text={props.info.notes} instant softBreaks={false} />
          </Show>
        </div>

        <Show when={phase() === "downloading"}>
          <div class="update-modal__progress" role="status" aria-live="polite">
            <div class="update-modal__progress-head">
              <span>正在下载更新包</span>
              <span>{progressPercent()}%</span>
            </div>
            <div class="update-modal__bar">
              <div class="update-modal__bar-fill" style={{ width: `${progressPercent()}%` }} />
            </div>
            <div class="update-modal__progress-meta">
              {formatBytes(receivedBytes())} / {formatBytes(totalBytes())}
            </div>
          </div>
        </Show>

        <Show when={phase() === "ready"}>
          <p class="update-modal__status">
            更新包已下载并校验通过。安装会退出橙子AI并自动重启，正在进行的对话会中断。
          </p>
        </Show>

        <Show when={locked()}>
          <p class="update-modal__status" role="status" aria-live="polite">
            {phase() === "installing" ? "正在安装更新…" : "正在重启橙子AI，完成后会自动刷新…"}
          </p>
        </Show>

        <Show when={phase() === "error" && error().length > 0}>
          <p class="update-modal__error" role="alert">
            {error()}
          </p>
        </Show>

        <Show when={hintText().length > 0}>
          <p class="update-modal__hint">{hintText()}</p>
        </Show>

        <footer class="update-modal__foot">
          <div class="update-modal__foot-minor">
            <Show when={!locked()}>
              <button type="button" class="update-modal__later" onClick={props.onClose}>
                稍后
              </button>
            </Show>
            <Show when={phase() === "downloading"}>
              <button type="button" class="update-modal__later" onClick={cancelDownload}>
                取消下载
              </button>
            </Show>
          </div>

          <Show when={phase() === "downloading"}>
            <button type="button" class="update-modal__download" disabled>
              下载中…
            </button>
          </Show>

          <Show when={phase() === "ready"}>
            <button type="button" class="update-modal__download" onClick={beginInstall}>
              安装并重启
            </button>
          </Show>

          <Show when={phase() === "idle"}>
            <Show
              when={capabilityLoaded()}
              fallback={
                <button type="button" class="update-modal__download" disabled>
                  检查更新方式…
                </button>
              }
            >
              <Show
                when={canAutoInstall()}
                fallback={
                  <button
                    type="button"
                    class="update-modal__download"
                    onClick={() => props.onOpenExternal(props.info.downloadUrl ?? props.info.url)}
                  >
                    {props.info.downloadUrl ? "手动下载" : "前往下载"}
                  </button>
                }
              >
                <button type="button" class="update-modal__download" onClick={beginDownload}>
                  下载并安装
                </button>
              </Show>
            </Show>
          </Show>

          <Show when={phase() === "error"}>
            <button
              type="button"
              class="update-modal__download"
              onClick={() => {
                if (canAutoInstall()) beginDownload()
                else props.onOpenExternal(props.info.downloadUrl ?? props.info.url)
              }}
            >
              {canAutoInstall() ? "重试下载" : "前往下载"}
            </button>
          </Show>

          <Show when={locked()}>
            <button type="button" class="update-modal__download" disabled>
              {phase() === "installing" ? "安装中…" : "重启中…"}
            </button>
          </Show>
        </footer>
      </section>
    </div>
  )
}
