import { createSignal, onCleanup, onMount } from "solid-js"
import "./PromoSplash.css"

export interface PromoSplashProps {
  /** 双击或按任意键进入主界面。 */
  readonly onEnter: () => void
}

/**
 * 开屏页：全屏循环播放宣导短片作为背景，不自动进入。
 *
 * 交互：单击只开启声音（浏览器自动播放策略要求静音才能自动播放），
 * 双击或按任意键进入工作区。
 */
export const PromoSplash = (props: PromoSplashProps) => {
  const [muted, setMuted] = createSignal(true)
  let video: HTMLVideoElement | undefined

  const enter = (): void => props.onEnter()

  /** 单击只开声音，不进入。 */
  const enableSound = (): void => {
    const element = video
    if (!element || !element.muted) return
    element.muted = false
    setMuted(false)
    void element.play().catch(() => undefined)
  }

  onMount(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      enter()
    }
    window.addEventListener("keydown", onKey)
    const element = video
    if (element) {
      // 先试带声音；被自动播放策略拒绝时退回静音。
      element.muted = false
      element
        .play()
        .then(() => setMuted(false))
        .catch(() => {
          element.muted = true
          setMuted(true)
          void element.play().catch(() => undefined)
        })
    }
    onCleanup(() => window.removeEventListener("keydown", onKey))
  })

  return (
    <div class="promo-splash" onPointerDown={enableSound} onDblClick={enter}>
      <video
        ref={video}
        class="promo-splash__video"
        src="/orange-ai-promo.mp4"
        autoplay
        muted
        loop
        playsinline
        preload="auto"
      />
      <div class="promo-splash__hint" aria-hidden="true">
        {muted() ? "点击开启声音 · 双击进入工作台" : "双击进入工作台"}
      </div>
    </div>
  )
}
