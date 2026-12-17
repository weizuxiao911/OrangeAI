import { For, Show, createEffect, createMemo, createSignal } from "solid-js"
import "./BrowserPanel.css"

export interface BrowserPanelProps {
  /** 当前地址；空字符串表示面板已打开但还没输入地址。 */
  readonly url: string
  /** 地址变化（导航、后退、前进）时回写 URL 状态。 */
  readonly onNavigate: (url: string) => void
  /** 地址栏输入本地文件（file:// 或路径）时转交工作区预览打开。 */
  readonly onOpenFile?: ((path: string) => void) | undefined
  readonly onClose: () => void
}

/** 本地文件输入：file:// URL、POSIX 绝对路径、Windows 盘符路径或 ./ ../ 相对路径。 */
const localFilePath = (value: string): string | undefined => {
  if (/^file:\/\//i.test(value)) {
    try {
      const url = new URL(value)
      if (url.host.length > 0 && url.host !== "localhost") return undefined
      const path = decodeURIComponent(url.pathname)
      // Windows：file:///D:/x 的 pathname 是 /D:/x，去掉盘符前的斜杠。
      return /^\/[A-Za-z]:[\\/]/.test(path) ? path.slice(1) : path
    } catch {
      return undefined
    }
  }
  if (/^[A-Za-z]:[\\/]/.test(value)) return value
  if (value.startsWith("/") || value.startsWith("./") || value.startsWith("../")) return value
  return undefined
}

/** 只接受 http / https 与本地文件；裸主机名补 http://，其它协议返回错误文案。 */
export const normalizeAddress = (
  input: string,
): { url: string } | { file: string } | { error: string } => {
  const value = input.trim()
  if (value.length === 0) return { error: "请输入地址" }
  const file = localFilePath(value)
  if (file !== undefined) return { file }
  if (/^https?:\/\//i.test(value)) return { url: value }
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return { error: "只支持 http / https 地址" }
  if (/^[a-z0-9.-]+(?::\d+)?(?:\/|$)/i.test(value)) return { url: `http://${value}` }
  return { error: "地址格式不正确，请检查后重试" }
}

const RECENT_KEY = "OrangeAI.browser.recent.v1"
const RECENT_MAX = 8

const readRecent = (): string[] => {
  try {
    const parsed = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]") as unknown
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : []
  } catch {
    return []
  }
}

const writeRecent = (list: readonly string[]): void => {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list))
  } catch {
    // 存储不可用时只是不记历史
  }
}

const hostOf = (url: string): string => {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

/**
 * 工作区内置浏览器：地址栏 + 后退/前进/刷新 + 内嵌 iframe。
 *
 * 目标站点可以用 X-Frame-Options / CSP 拒绝被嵌入，父页无法可靠得知
 * （iframe 的 load 事件照样触发），所以底部常驻一条提示，而不是假装加载成功。
 */
export const BrowserPanel = (props: BrowserPanelProps) => {
  const [address, setAddress] = createSignal(props.url)
  const [error, setError] = createSignal("")
  // 默认页（空地址）也是一项历史，后退可以从页面回到默认页。
  const [history, setHistory] = createSignal<readonly string[]>([props.url])
  const [cursor, setCursor] = createSignal(0)
  const [loading, setLoading] = createSignal(props.url.length > 0)
  const [reloadTick, setReloadTick] = createSignal(0)
  const [recent, setRecent] = createSignal<readonly string[]>(readRecent())

  // 外部地址（聊天链接、URL 还原、前进后退）变化时维护历史栈。
  createEffect(() => {
    const url = props.url
    setAddress(url)
    if (url.length === 0) return
    if (/^https?:\/\//i.test(url)) {
      // 本 effect 读取 recent()，写回必须判等：每次都 set 新数组会无限自触发。
      const current = recent()
      const next = [url, ...current.filter((item) => item !== url)].slice(0, RECENT_MAX)
      if (next.length !== current.length || next.some((item, index) => item !== current[index])) {
        setRecent(next)
        writeRecent(next)
      }
    }
    const list = history()
    const index = cursor()
    if (list[index] === url) return
    const next = [...list.slice(0, index + 1), url]
    setHistory(next)
    setCursor(next.length - 1)
    setLoading(true)
  })

  const current = (): string => history()[cursor()] ?? ""
  const canBack = (): boolean => cursor() > 0
  const canForward = (): boolean => cursor() < history().length - 1

  const navigate = (url: string): void => {
    setError("")
    setAddress(url)
    setLoading(true)
    props.onNavigate(url)
  }
  const submit = (): void => {
    const result = normalizeAddress(address())
    if ("error" in result) {
      setError(result.error)
      return
    }
    if ("file" in result) {
      if (props.onOpenFile) {
        setError("")
        props.onOpenFile(result.file)
        return
      }
      setError("本地文件请在工作区预览打开")
      return
    }
    navigate(result.url)
  }
  const back = (): void => {
    if (!canBack()) return
    setCursor((index) => index - 1)
    const url = history()[cursor()]
    if (url) navigate(url)
  }
  const forward = (): void => {
    if (!canForward()) return
    setCursor((index) => index + 1)
    const url = history()[cursor()]
    if (url) navigate(url)
  }
  const reload = (): void => {
    if (current().length === 0) return
    setLoading(true)
    setReloadTick((value) => value + 1)
  }
  const openExternal = (): void => {
    const url = current()
    if (url.length === 0) return
    window.open(url, "_blank", "noopener,noreferrer")
  }

  // url 或 reloadTick 变化时重建 iframe：同 src 重新赋值不会刷新，换节点才可靠。
  const frame = createMemo(() => ({ url: current(), tick: reloadTick() }))

  return (
    <div class="browser-panel">
      <div class="browser-panel__bar">
        <div class="browser-panel__nav">
          <button type="button" title="后退" aria-label="后退" disabled={!canBack()} onClick={back}>
            ‹
          </button>
          <button type="button" title="前进" aria-label="前进" disabled={!canForward()} onClick={forward}>
            ›
          </button>
          <button type="button" title="刷新" aria-label="刷新" disabled={current().length === 0} onClick={reload}>
            ⟳
          </button>
        </div>
        <div class="browser-panel__address" classList={{ "is-error": error().length > 0 }}>
          <span class="browser-panel__lock" aria-hidden="true">
            {current().startsWith("https://") ? "🔒" : "◍"}
          </span>
          <input
            class="browser-panel__input"
            value={address()}
            placeholder="输入网址或本地文件路径，回车打开"
            aria-label="地址"
            spellcheck={false}
            onInput={(event) => {
              setAddress(event.currentTarget.value)
              setError("")
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault()
                submit()
              }
            }}
          />
          <Show when={loading()}>
            <span class="browser-panel__spinner" aria-label="加载中" />
          </Show>
        </div>
        <button
          type="button"
          class="browser-panel__action"
          title="在系统浏览器打开"
          aria-label="在系统浏览器打开"
          disabled={current().length === 0}
          onClick={openExternal}
        >
          ↗
        </button>
        <button type="button" class="browser-panel__action" title="关闭浏览器" aria-label="关闭浏览器" onClick={props.onClose}>
          ×
        </button>
      </div>
      <Show when={error().length > 0}>
        <div class="browser-panel__error">{error()}</div>
      </Show>
      <div class="browser-panel__stage">
        <Show
          when={frame().url.length > 0}
          fallback={
            <div class="browser-start">
              <div class="browser-start__hero">
                <span class="browser-start__eyebrow">橙子 浏览器</span>
                <h2 class="browser-start__title">想看点什么？</h2>
                <p class="browser-start__desc">在工作区里打开网页，不离开当前对话。输入地址后回车即可。</p>
              </div>
              <div class="browser-start__section">
                <div class="browser-start__label">快速打开</div>
                <div class="browser-start__chips">
                  <button type="button" class="browser-start__chip" onClick={() => navigate(window.location.origin)}>
                    <span class="browser-start__favicon">橙</span>
                    本应用
                  </button>
                </div>
              </div>
              <Show when={recent().length > 0}>
                <div class="browser-start__section">
                  <div class="browser-start__label">
                    最近访问
                    <button
                      type="button"
                      class="browser-start__clear"
                      onClick={() => {
                        setRecent([])
                        writeRecent([])
                      }}
                    >
                      清空
                    </button>
                  </div>
                  <div class="browser-start__recent">
                    <For each={recent()}>
                      {(item) => (
                        <button type="button" class="browser-start__row" title={item} onClick={() => navigate(item)}>
                          <span class="browser-start__row-icon">◍</span>
                          <span class="browser-start__row-path">
                            {(() => {
                              const parsed = new URL(item)
                              return `${parsed.pathname === "/" ? "首页" : parsed.pathname}${parsed.search}`
                            })()}
                          </span>
                        </button>
                      )}
                    </For>
                  </div>
                </div>
              </Show>
            </div>
          }
        >
          <Show when={frame()} keyed>
            {(item) => (
              <iframe
                class="browser-panel__frame"
                src={item.url}
                title={hostOf(item.url)}
                sandbox={
                  // 同源页面允许同源访问，内置浏览器才能读取其内容；跨域页面保持最小权限。
                  (() => {
                    try {
                      return new URL(item.url).origin === window.location.origin
                        ? "allow-scripts allow-forms allow-popups allow-same-origin"
                        : "allow-scripts allow-forms allow-popups"
                    } catch {
                      return "allow-scripts allow-forms allow-popups"
                    }
                  })()
                }
                referrerpolicy="no-referrer"
                onLoad={() => setLoading(false)}
              />
            )}
          </Show>
        </Show>
      </div>
      <div class="browser-panel__hint">
        部分站点禁止被嵌入（X-Frame-Options / CSP），页面空白时请用 ↗ 在系统浏览器打开。
      </div>
    </div>
  )
}
