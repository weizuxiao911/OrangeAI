import { onCleanup, onMount } from "solid-js"
import bodyHtml from "./landing.body.html?raw"
import css from "./landing.css?raw"
import runtime from "./landing.runtime.js?raw"
import "./landing-host.css"

const ORIGINAL_TITLE = "橙子AI"
const LANDING_TITLE = "橙子AI：本地优先的工作台"

/** 独立落地页：原静态页面的结构、样式与交互脚本由 Solid 组件装载。 */
export const Landing = () => {
  let host!: HTMLDivElement
  let style: HTMLStyleElement | undefined
  let script: HTMLScriptElement | undefined

  onMount(() => {
    style = document.createElement("style")
    style.dataset.landing = "true"
    style.textContent = css
    document.head.appendChild(style)

    host.innerHTML = bodyHtml

    script = document.createElement("script")
    script.dataset.landing = "true"
    script.textContent = runtime
    document.body.appendChild(script)

    document.title = LANDING_TITLE
  })

  onCleanup(() => {
    style?.remove()
    script?.remove()
    document.title = ORIGINAL_TITLE
  })

  return <div class="landing-host" ref={host} />
}
