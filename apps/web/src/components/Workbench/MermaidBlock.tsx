import { Match, Switch, createEffect, createSignal, onCleanup, onMount } from "solid-js"
import { currentIsDark, THEME_CHANGE_EVENT } from "../../services/theme"
import { openPreview } from "../PreviewModal"

export interface MermaidBlockProps {
  readonly code: string
  readonly streaming?: boolean
}

let initialized = false
let activeTheme: "neutral" | "dark" | null = null
// Mermaid keeps parser/rendering state on the module singleton, so concurrent
// render() calls make diagrams flicker between "syntax error" and a real SVG.
// Serialize every render through one queue.
let queue: Promise<unknown> = Promise.resolve()
const svgCache = new Map<string, string>()
const errorCache = new Map<string, string>()
const CACHE_LIMIT = 80

const remember = (cache: Map<string, string>, key: string, value: string): void => {
  if (cache.size >= CACHE_LIMIT) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
  cache.set(key, value)
}

const loadMermaid = async () => {
  // 工作区刚挂载时动态 chunk 可能瞬时加载失败（failed to fetch），重试几次。
  let lastError: unknown
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return (await import("mermaid")).default
    } catch (cause) {
      lastError = cause
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 120 * (attempt + 1)))
    }
  }
  throw lastError
}

const renderer = async () => {
  const mermaid = await loadMermaid()
  const theme = currentIsDark() ? "dark" : "neutral"
  if (!initialized || activeTheme !== theme) {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme,
      fontFamily: "var(--font)",
    })
    activeTheme = theme
    initialized = true
  }
  return mermaid
}

const enqueue = <T,>(task: () => Promise<T>): Promise<T> => {
  const run = queue.then(task, task)
  queue = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}

export const MermaidBlock = (props: MermaidBlockProps) => {
  const [themeVersion, setThemeVersion] = createSignal(0)
  const [retryTick, setRetryTick] = createSignal(0)
  const cacheKey = () => `${currentIsDark() ? "dark" : "light"}:${props.code.trim()}`
  const initialKey = cacheKey()
  const [svg, setSvg] = createSignal(svgCache.get(initialKey) ?? "")
  const [error, setError] = createSignal(
    svgCache.has(initialKey) ? "" : (errorCache.get(initialKey) ?? ""),
  )
  const [pending, setPending] = createSignal(
    initialKey.length > 0 && !svgCache.has(initialKey) && !errorCache.has(initialKey),
  )
  let first = true
  let lastKey = ""
  let wasStreaming = false
  let version = 0

  createEffect(() => {
    const key = cacheKey()
    // Snapshot the source together with its cache key: the render task is
    // queued, and props.code may change while waiting. The key is
    // `<theme>:<source>` and must never be passed to mermaid as the source.
    const source = props.code.trim()
    themeVersion() // 主题变化时重新渲染
    const retrySignal = retryTick() // 瞬时加载失败后重试
    const streaming = props.streaming === true
    const retry = wasStreaming && !streaming
    const changed = first || key !== lastKey || retry || retrySignal > 0
    first = false
    lastKey = key
    wasStreaming = streaming
    if (!changed) return

    if (key.length === 0) {
      setSvg("")
      setError("")
      setPending(false)
      return
    }
    const cached = svgCache.get(key)
    if (cached) {
      setSvg(cached)
      setError("")
      setPending(false)
      return
    }

    // The fenced block is still being written: rendering every partial update
    // enqueues a full Mermaid render per keystroke and never settles. Show the
    // skeleton and render once the block completes (`retry` above).
    if (streaming) {
      setSvg("")
      setError("")
      setPending(true)
      return
    }

    const current = ++version
    setSvg("")
    setError(errorCache.get(key) ?? "")
    setPending(true)
    void enqueue(async () => {
      try {
        const mermaid = await renderer()
        // A previous instance may have rendered the same source while queued.
        const late = svgCache.get(key)
        if (late) {
          if (version === current) {
            setSvg(late)
            setError("")
            setPending(false)
          }
          return
        }
        const result = await mermaid.render(`mermaid-${crypto.randomUUID()}`, source)
        if (version !== current) return
        remember(svgCache, key, result.svg)
        errorCache.delete(key)
        setSvg(result.svg)
        setError("")
        setPending(false)
      } catch (cause) {
        if (version !== current) return
        // Streaming chat sees half-written fences; keep the skeleton and retry
        // once the block is complete instead of flashing a syntax error.
        if (streaming) {
          setPending(false)
          return
        }
        const message = cause instanceof Error ? cause.message : "Mermaid 渲染失败"
        // 动态加载失败是瞬时错误，不缓存，保留 pending 让下次渲染再试。
        const transient = /fetch|import|chunk|network|module/i.test(message)
        if (!transient) remember(errorCache, key, message)
        setError(transient ? "" : message)
        setPending(transient)
        if (transient) {
          // 触发一次重新渲染，错开动态 chunk 加载。
          window.setTimeout(() => setRetryTick((v) => v + 1), 400)
        }
      }
    })
  })

  onMount(() => {
    const onThemeChange = () => setThemeVersion((v) => v + 1)
    window.addEventListener(THEME_CHANGE_EVENT, onThemeChange)
    onCleanup(() => window.removeEventListener(THEME_CHANGE_EVENT, onThemeChange))
  })

  onCleanup(() => {
    version += 1
  })

  return (
    <>
      <Switch
        fallback={
          <div class="md-mermaid md-mermaid--loading" role="status" aria-label="正在渲染图表">
            <span />
            <span />
            <span />
          </div>
        }
      >
        <Match when={svg().length > 0}>
          <div
            class="md-mermaid md-mermaid--zoomable"
            title="点击放大预览"
            innerHTML={svg()}
            onClick={() => openPreview({ kind: "mermaid", svg: svg(), name: "图表预览" })}
          />
        </Match>
        <Match when={error().length > 0}>
          <div class="md-mermaid">
            <div class="md-mermaid__error">{error()}</div>
            <pre>
              <code>{props.code}</code>
            </pre>
          </div>
        </Match>
        <Match when={!pending()}>
          <div class="md-mermaid">
            <pre>
              <code>{props.code}</code>
            </pre>
          </div>
        </Match>
      </Switch>
    </>
  )
}
