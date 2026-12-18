import { createSignal, onCleanup, onMount, Show } from "solid-js"
import { render } from "solid-js/web"
import "../styles/base.css"
import "../styles/shell.css"
import "../styles/modal.css"
import { Chatbot } from "../components/Chatbot"
import { PromoSplash } from "../components/PromoSplash"
import { initTheme } from "../services/theme"
import { installApiBase } from "../services/apiBase"

// 分离部署时把相对 API 请求/SSE/WebSocket 指到构建期注入的 server 地址；托管模式为空操作。
installApiBase()

const App = () => {
  // 根路径是开屏页：播完（或任意键/点击）进入 /session。
  const [landing, setLanding] = createSignal(window.location.pathname === "/")
  onMount(() => {
    initTheme()
    const sync = (): void => {
      setLanding(window.location.pathname === "/")
    }
    window.addEventListener("popstate", sync)
    onCleanup(() => window.removeEventListener("popstate", sync))
  })
  const enter = (): void => {
    window.history.replaceState(null, "", "/session")
    setLanding(false)
  }
  // /video 仍是应用外壳：左侧对话、右侧把工作区具象成剪辑器。
  return (
    <Show when={landing()} fallback={<Chatbot />}>
      <PromoSplash onEnter={enter} />
    </Show>
  )
}

render(() => <App />, document.getElementById("root")!)
