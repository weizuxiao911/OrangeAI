import { createSignal, onCleanup, onMount, Show } from "solid-js"
import { render } from "solid-js/web"
import "../styles/base.css"
import "../styles/shell.css"
import "../styles/modal.css"
import { Chatbot } from "../components/Chatbot"
import { AgentBrowserWindow } from "../components/Workbench/AgentBrowserWindow"
import { PromoSplash } from "../components/PromoSplash"
import { initTheme } from "../services/theme"
import { installApiBase } from "../services/apiBase"

// 分离部署时把相对 API 请求/SSE/WebSocket 指到构建期注入的 server 地址；托管模式为空操作。
installApiBase()

const isAgentBrowserRoute = (): boolean => window.location.pathname.startsWith("/agent-browser")

const App = () => {
  // 根路径是开屏页：播完（或任意键/点击）进入 /session。
  const [landing, setLanding] = createSignal(window.location.pathname === "/")
  const [agentWindow, setAgentWindow] = createSignal(isAgentBrowserRoute())
  onMount(() => {
    initTheme()
    const sync = (): void => {
      setLanding(window.location.pathname === "/")
      setAgentWindow(isAgentBrowserRoute())
    }
    window.addEventListener("popstate", sync)
    onCleanup(() => window.removeEventListener("popstate", sync))
  })
  const enter = (): void => {
    window.history.replaceState(null, "", "/session")
    setLanding(false)
  }
  // /agent-browser/<sessionID> 是独立 AI 操作窗口；其余为工作台主壳。
  return (
    <Show
      when={!agentWindow()}
      fallback={<AgentBrowserWindow />}
    >
      <Show when={!landing()} fallback={<PromoSplash onEnter={enter} />}>
        <Chatbot />
      </Show>
    </Show>
  )
}

render(() => <App />, document.getElementById("root")!)
