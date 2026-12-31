import { Show, createEffect, createSignal, type Component, type JSX } from "solid-js"
import { Dynamic } from "solid-js/web"

/** Controlled components are provided by the host; MDX never imports app code. */
export type MdxComponents = Record<string, unknown>

export interface MdxProps {
  readonly source: string
  readonly components?: MdxComponents
  readonly fallback?: JSX.Element
  readonly onError?: (cause: unknown) => void
}

type MdxContent = Component<{ components?: MdxComponents }>

export const Mdx = (props: MdxProps) => {
  const [Content, setContent] = createSignal<MdxContent | null>(null)
  let version = 0

  createEffect(() => {
    const source = props.source
    const current = ++version
    setContent(null)
    if (source.trim().length === 0) return

    void (async () => {
      try {
        const [{ evaluate }, runtime, remarkGfm] = await Promise.all([
          import("@mdx-js/mdx"),
          import("solid-js/h/jsx-runtime"),
          import("remark-gfm"),
        ])
        const mod = await evaluate(source, {
          ...runtime,
          remarkPlugins: [remarkGfm.default],
          baseUrl: window.location.href,
        } as never)
        if (current !== version) return
        setContent(() => mod.default as unknown as MdxContent)
      } catch (error) {
        if (current !== version) return
        console.warn("[mdx] content render failed", error)
        props.onError?.(error)
      }
    })()
  })

  return (
    <Show when={Content()} fallback={props.fallback}>
      {(content) => <Dynamic component={content()} components={props.components ?? {}} />}
    </Show>
  )
}
