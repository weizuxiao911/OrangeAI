import { Show, createEffect, createSignal, onCleanup } from "solid-js"
import type { SidebarPanel } from "../Sidebar"
import { Mdx } from "../Chatbot/Mdx"
import "./PanelHost.css"

type PanelID = Exclude<SidebarPanel, "chat">

export const PanelHost = (props: { readonly panel: PanelID }) => {
  const [source, setSource] = createSignal("")
  const [error, setError] = createSignal("")
  const [loading, setLoading] = createSignal(true)

  createEffect(() => {
    const panel = props.panel
    const controller = new AbortController()
    setLoading(true)
    setError("")
    setSource("")
    void fetch(`/presets/panels/${encodeURIComponent(panel)}.mdx`, {
      headers: { accept: "text/markdown" },
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error(`${response.status} ${response.statusText}`)
        return response.text()
      })
      .then((text) => {
        if (controller.signal.aborted) return
        setSource(text)
        setLoading(false)
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return
        setError(cause instanceof Error ? cause.message : "面板加载失败")
        setLoading(false)
      })
    onCleanup(() => controller.abort())
  })

  return (
    <div class="panel-view">
      <Show when={!loading()} fallback={<div class="panel-state">正在加载面板…</div>}>
        <Show when={!error()} fallback={<div class="panel-state panel-state--error">{error()}</div>}>
          <Mdx source={source()} />
        </Show>
      </Show>
    </div>
  )
}
