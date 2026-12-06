import { createSignal, onCleanup, onMount, Show } from "solid-js"
import { render } from "solid-js/web"
import "../styles/base.css"
import "../styles/shell.css"
import "../styles/modal.css"
import { Chatbot } from "../components/Chatbot"
import { Landing } from "../components/Landing"
import { initTheme } from "../services/theme"

const App = () => {
  const [landing, setLanding] = createSignal(window.location.pathname === "/")
  onMount(() => {
    initTheme()
    const sync = (): void => {
      setLanding(window.location.pathname === "/")
    }
    window.addEventListener("popstate", sync)
    onCleanup(() => window.removeEventListener("popstate", sync))
  })
  // /video 仍是应用外壳：左侧对话、右侧把工作区具象成剪辑器。
  return (
    <Show when={landing()} fallback={<Chatbot />}>
      <Landing />
    </Show>
  )
}

render(() => <App />, document.getElementById("root")!)
