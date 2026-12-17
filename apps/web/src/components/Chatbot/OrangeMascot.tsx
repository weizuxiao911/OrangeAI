import { createSignal, onCleanup, onMount } from "solid-js"
import "./OrangeMascot.css"

export type MascotMood = "idle" | "working" | "asking" | "happy" | "sad"

/**
 * 18 张卡通橙子形象按语义分组。吉祥物代表 AI 自己，情感是它的输出：
 * 运行时按 mood 选组，组内按「AI 输出序号」切换表情（像 title 每次输出都更新）；
 * 空闲时用「期望用户对话」的几张做温和轮播，而不是无脑轮遍全部。
 */
const MOOD_IMAGES: Record<MascotMood, readonly string[]> = {
  // 空闲：平静、期待用户开口的几种表情
  idle: ["01-smile", "02-wink", "10-blink", "06-shy", "12-smug"],
  // 工作中：专注、思考、认真
  working: ["14-think", "16-ok", "09-chat"],
  // 待确认：期待、疑问
  asking: ["11-question", "05-surprise"],
  // 成功：开心、惊喜、喜爱
  happy: ["07-jump", "15-sparkle", "17-love", "08-star", "02-wink", "18-hearts"],
  // 失败/错误：委屈、生气、失落
  sad: ["03-cry", "04-angry", "13-bowl"],
}

const src = (name: string): string => `/mascot/orange-${name}.png`

export interface OrangeMascotProps {
  readonly mood: MascotMood
  /** AI 本次回复的输出序号：运行时组内按它切换表情（每次输出都更新）。 */
  readonly outputSeq?: number
  /** 空闲表情轮播切换时回调帧序号，供外部提示语同频切换。 */
  readonly onFrame?: (index: number) => void
}

export const OrangeMascot = (props: OrangeMascotProps) => {
  const group = () => MOOD_IMAGES[props.mood]
  const [idleFrame, setIdleFrame] = createSignal(0)
  let timer: number | undefined

  const current = () => {
    const images = group()
    if (props.mood === "idle") {
      // 空闲：几张「期望对话」的图温和轮播
      return images[idleFrame() % images.length]!
    }
    // 运行时：按输出序号在组内切换；序号未传时用第一张
    const seq = props.outputSeq ?? 0
    return images[seq % images.length]!
  }

  onMount(() => {
    // 只有 idle 才轮播；其它 mood 的表情由 outputSeq 驱动，不定时乱换
    timer = window.setInterval(() => {
      if (props.mood !== "idle") return
      const next = idleFrame() + 1
      setIdleFrame(next)
      props.onFrame?.(next)
    }, 5000)
  })
  onCleanup(() => window.clearInterval(timer))

  return (
    <div class={`orange-mascot mood-${props.mood}`} aria-hidden="true">
      <img class="om-img" src={src(current())} alt="" draggable={false} />
    </div>
  )
}
