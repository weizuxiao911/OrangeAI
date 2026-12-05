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
  let progressObserver: MutationObserver | undefined
  let entering = false

  /** 进入 dashboard：触发后落地页停顿 500ms，不插入任何中间转场层。 */
  const enterDashboard = () => {
    if (entering) return
    entering = true
    progressObserver?.disconnect()
    window.setTimeout(() => window.location.assign("/dashboard"), 500)
  }

  // 复用 runtime 的 --open（笔记本开合进度）：它每次更新都写 stage 的 style，
  // 用 MutationObserver 监听 style 变化即可精确拿到进度信号，避免 scroll 与 rAF 的竞态。
  const watchProgress = () => {
    const stage = document.querySelector<HTMLElement>("#stage, [data-stage]")
    if (!stage) return
    progressObserver = new MutationObserver(() => {
      if (entering) return
      const open = parseFloat(getComputedStyle(stage).getPropertyValue("--open"))
      if (open >= 0.98) enterDashboard()
    })
    progressObserver.observe(stage, { attributes: true, attributeFilter: ["style"] })
  }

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
    watchProgress()
  })

  onCleanup(() => {
    progressObserver?.disconnect()
    style?.remove()
    script?.remove()
    document.title = ORIGINAL_TITLE
  })

  return <div class="landing-host" ref={host} />
}
