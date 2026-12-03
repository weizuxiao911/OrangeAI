import { createSignal, onCleanup, onMount, Show } from "solid-js"
import { render } from "solid-js/web"
import "../styles/base.css"
import "../styles/shell.css"
import "../styles/modal.css"
import { Chatbot } from "../components/Chatbot"
import { Landing } from "../components/Landing"

const App = () => {
  const [landing, setLanding] = createSignal(window.location.pathname === "/")
  onMount(() => {
    const sync = (): void => {
      setLanding(window.location.pathname === "/")
    }
    window.addEventListener("popstate", sync)
    onCleanup(() => window.removeEventListener("popstate", sync))
  })
  return (
    <Show when={landing()} fallback={<Chatbot />}>
      <Landing />
    </Show>
  )
}

render(() => <App />, document.getElementById("root")!)
