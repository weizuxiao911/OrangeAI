import { Match, Switch, createEffect, createSignal, onCleanup } from "solid-js"

export interface MermaidBlockProps {
  readonly code: string
  readonly streaming?: boolean
}

let initialized = false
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

const renderer = async () => {
  const mermaid = (await import("mermaid")).default
  if (!initialized) {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: "neutral",
      fontFamily: "var(--font)",
    })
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
  const initialKey = props.code.trim()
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
    const key = props.code.trim()
    const streaming = props.streaming === true
    const retry = wasStreaming && !streaming
    const changed = first || key !== lastKey || retry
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
        const result = await mermaid.render(`mermaid-${crypto.randomUUID()}`, key)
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
        remember(errorCache, key, message)
        setError(message)
        setPending(false)
      }
    })
  })

  onCleanup(() => {
    version += 1
  })

  return (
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
        <div class="md-mermaid" innerHTML={svg()} />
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
  )
}
