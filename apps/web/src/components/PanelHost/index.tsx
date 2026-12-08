import { Show, createEffect, createSignal, onCleanup } from "solid-js"
import type { SidebarPanel } from "../Sidebar"
import { Mdx } from "../Chatbot/Mdx"
import { readConfAsset } from "../../services/confPreset"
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
    void readConfAsset(`panels/${panel}.mdx`, "text/markdown, text/plain")
      .then((text) => {
        if (controller.signal.aborted) return
        if (text === null) {
          setSource("")
          setLoading(false)
          return
        }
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
