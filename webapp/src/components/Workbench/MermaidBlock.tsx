import { Show, createEffect, createSignal, onCleanup } from "solid-js"

export interface MermaidBlockProps {
  readonly code: string
}

let initialized = false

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

export const MermaidBlock = (props: MermaidBlockProps) => {
  const [svg, setSvg] = createSignal("")
  const [error, setError] = createSignal("")
  let version = 0

  createEffect(() => {
    const code = props.code
    const current = ++version
    setSvg("")
    setError("")
    if (code.trim().length === 0) return
    void (async () => {
      try {
        const mermaid = await renderer()
        const id = `mermaid-${crypto.randomUUID()}`
        const result = await mermaid.render(id, code)
        if (version !== current) return
        setSvg(result.svg)
      } catch (cause) {
        if (version !== current) return
        setError(cause instanceof Error ? cause.message : "Mermaid 渲染失败")
      }
    })()
  })

  onCleanup(() => {
    version += 1
  })

  return (
    <Show
      when={svg().length > 0}
      fallback={
        <div class="md-mermaid">
          <Show when={error().length > 0}>
            <div class="md-mermaid__error">{error()}</div>
          </Show>
          <pre>
            <code>{props.code}</code>
          </pre>
        </div>
      }
    >
      <div class="md-mermaid" innerHTML={svg()} />
    </Show>
  )
}
