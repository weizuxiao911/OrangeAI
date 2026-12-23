/**
 * 声明式镜头库：镜头是「配方 + 参数」，由确定性 Canvas 渲染器逐帧绘制。
 *
 * 设计见 docs/视频剪辑工作台设计.md（P2 镜头库）。每个配方自带参数 schema
 * 与默认值，UI 按 schema 生成参数表单，预览与导出共用同一个 drawShot。
 */

import type { Keyframe, TextStyle, Transition } from "./videoEdit"

export type ShotFieldType = "text" | "color" | "number" | "select"

export type ShotField = {
  readonly key: string
  readonly label: string
  readonly type: ShotFieldType
  readonly options?: readonly string[]
  readonly min?: number
  readonly max?: number
  readonly step?: number
  readonly placeholder?: string
}

export type ShotRecipe = {
  readonly id: string
  readonly name: string
  readonly category: "片头" | "字幕" | "数据" | "片尾"
  readonly description: string
  /** 默认时长（秒）。 */
  readonly duration: number
  readonly fields: readonly ShotField[]
  readonly defaults: Readonly<Record<string, string>>
}

const accentField: ShotField = { key: "accent", label: "主色", type: "color" }

export const SHOT_LIBRARY: readonly ShotRecipe[] = [
  {
    id: "title-card",
    name: "标题卡",
    category: "片头",
    description: "大标题 + 副标题，上滑淡入，适合开场。",
    duration: 3,
    fields: [
      { key: "title", label: "标题", type: "text", placeholder: "橙子AI" },
      { key: "subtitle", label: "副标题", type: "text", placeholder: "本地优先的工作台" },
      accentField,
    ],
    defaults: { title: "橙子AI", subtitle: "本地优先的工作台", accent: "#ff7a1a" },
  },
  {
    id: "lower-third",
    name: "下三分之一",
    category: "字幕",
    description: "左下角人名条，采访时标注说话人。",
    duration: 3,
    fields: [
      { key: "name", label: "姓名", type: "text", placeholder: "橙子" },
      { key: "role", label: "身份", type: "text", placeholder: "创意大师" },
      accentField,
    ],
    defaults: { name: "橙子", role: "创意大师", accent: "#ff7a1a" },
  },
  {
    id: "counter",
    name: "数字递增",
    category: "数据",
    description: "从 0 滚到目标值，适合展示数据。",
    duration: 3,
    fields: [
      { key: "label", label: "说明", type: "text", placeholder: "交付项目" },
      { key: "value", label: "目标值", type: "number", min: 0, max: 999999, step: 1 },
      { key: "unit", label: "单位（选填）", type: "text", placeholder: "个" },
      accentField,
    ],
    defaults: { label: "交付项目", value: "128", unit: "个", accent: "#ff7a1a" },
  },
  {
    id: "quote-card",
    name: "金句卡",
    category: "字幕",
    description: "居中引用一句话，带出处。",
    duration: 4,
    fields: [
      { key: "quote", label: "金句", type: "text", placeholder: "先把想法聊清楚，再做出来。" },
      { key: "author", label: "出处", type: "text", placeholder: "橙子大师" },
      accentField,
    ],
    defaults: { quote: "先把想法聊清楚，再做出来。", author: "橙子大师", accent: "#ff7a1a" },
  },
  {
    id: "outro-card",
    name: "结尾卡",
    category: "片尾",
    description: "口号 + 署名，收束全片。",
    duration: 3,
    fields: [
      { key: "slogan", label: "口号", type: "text", placeholder: "谢谢观看" },
      { key: "signature", label: "署名", type: "text", placeholder: "橙子AI" },
      accentField,
    ],
    defaults: { slogan: "谢谢观看", signature: "橙子AI", accent: "#ff7a1a" },
  },
]

export const shotRecipe = (id: string): ShotRecipe | undefined =>
  SHOT_LIBRARY.find((recipe) => recipe.id === id)

export const shotParams = (
  recipe: ShotRecipe,
  params: Readonly<Record<string, string>> | undefined,
): Record<string, string> => ({ ...recipe.defaults, ...(params ?? {}) })

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value))
const easeOut = (t: number): number => 1 - (1 - t) ** 3
const easeIn = (t: number): number => t ** 3

/** 简单换行：按可用宽度拆行，最多 maxLines 行。 */
const wrapText = (
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 3,
): string[] => {
  const lines: string[] = []
  let current = ""
  for (const char of text) {
    const next = current + char
    if (ctx.measureText(next).width > maxWidth && current.length > 0) {
      lines.push(current)
      current = char
      if (lines.length >= maxLines) return lines
    } else {
      current = next
    }
  }
  if (current.length > 0) lines.push(current)
  return lines.slice(0, maxLines)
}

const roundRect = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void => {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}

/** 关键帧缓动：默认线性，可按段选择曲线。 */
const easeKeyframe = (t: number, easing: Keyframe["easing"]): number => {
  if (easing === "ease-in") return t * t
  if (easing === "ease-out") return 1 - (1 - t) * (1 - t)
  if (easing === "ease-in-out") return t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2
  return t
}

/** 关键帧插值：取最近的两个有效关键帧，超出范围取端点，段内按缓动曲线。 */
export const keyframeValue = (
  frames: readonly Keyframe[] | undefined,
  t: number,
  prop: "opacity" | "scale",
  fallback: number,
): number => {
  if (!frames || frames.length === 0) return fallback
  const points = frames
    .filter((frame) => frame[prop] !== undefined)
    .map((frame) => ({ t: frame.t, v: frame[prop] as number, easing: frame.easing }))
    .sort((left, right) => left.t - right.t)
  if (points.length === 0) return fallback
  if (t <= points[0]!.t) return points[0]!.v
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1]!
    const b = points[index]!
    if (t <= b.t) {
      const k = easeKeyframe((t - a.t) / Math.max(1e-6, b.t - a.t), a.easing)
      return a.v + (b.v - a.v) * k
    }
  }
  return points[points.length - 1]!.v
}

/** 入转场在片段内时间上的位移与透明度。 */
export const transitionEffect = (
  transition: Transition | undefined,
  localTime: number,
): { opacity: number; dx: number; dy: number } => {
  if (!transition || transition.duration <= 0) return { opacity: 1, dx: 0, dy: 0 }
  const k = easeOut(clamp(localTime / transition.duration, 0, 1))
  if (transition.kind === "slide-up") return { opacity: k, dx: 0, dy: (1 - k) * 48 }
  if (transition.kind === "slide-left") return { opacity: k, dx: (1 - k) * 72, dy: 0 }
  return { opacity: k, dx: 0, dy: 0 }
}

/** 字幕层：底部居中，带描边，最多两行。 */
export const drawSubtitle = (
  ctx: CanvasRenderingContext2D,
  text: string,
  style: TextStyle | undefined,
  width: number,
  height: number,
): void => {
  if (text.trim().length === 0) return
  const size = clamp(style?.fontSize ?? height * 0.045, 8, 200)
  ctx.save()
  ctx.font = `600 ${size}px "PingFang SC", system-ui, sans-serif`
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  const lines = wrapText(ctx, text.trim(), width * 0.86, 2)
  const lineHeight = size * 1.4
  const baseY = height - height * 0.1 - (lines.length - 1) * lineHeight
  ctx.lineWidth = Math.max(2, size * 0.12)
  ctx.lineJoin = "round"
  ctx.strokeStyle = style?.stroke ?? "rgba(0, 0, 0, 0.55)"
  ctx.fillStyle = style?.color ?? "#ffffff"
  lines.forEach((line, index) => {
    const y = baseY + index * lineHeight
    ctx.strokeText(line, width / 2, y)
    ctx.fillText(line, width / 2, y)
  })
  ctx.restore()
}

/**
 * 绘制一个镜头。调用方负责每帧清空画布；localTime 是片段内时间。
 * 返回是否真的画了东西（未知配方返回 false）。
 */
export const drawShot = (
  ctx: CanvasRenderingContext2D,
  recipeID: string,
  rawParams: Readonly<Record<string, string>> | undefined,
  localTime: number,
  duration: number,
  width: number,
  height: number,
  options?: { readonly opacity?: number; readonly scale?: number; readonly dx?: number; readonly dy?: number },
): boolean => {
  const recipe = shotRecipe(recipeID)
  if (!recipe || width <= 0 || height <= 0 || duration <= 0) return false
  const params = shotParams(recipe, rawParams)
  const accent = params.accent || "#ff7a1a"
  const t = clamp(localTime, 0, duration)
  const enter = Math.min(0.45, duration * 0.3)
  const exit = Math.min(0.35, duration * 0.25)
  const appear = easeOut(clamp(t / enter, 0, 1))
  const vanish = 1 - easeIn(clamp((t - (duration - exit)) / exit, 0, 1))
  const alpha = clamp(Math.min(appear, vanish), 0, 1)
  if (alpha <= 0) return true
  const shift = (1 - appear) * height * 0.04

  ctx.save()
  const scale = options?.scale ?? 1
  const dx = options?.dx ?? 0
  const dy = options?.dy ?? 0
  if (scale !== 1 || dx !== 0 || dy !== 0) {
    ctx.translate(width / 2 + dx, height / 2 + dy)
    ctx.scale(scale, scale)
    ctx.translate(-width / 2, -height / 2)
  }
  ctx.globalAlpha = alpha * (options?.opacity ?? 1)
  ctx.textBaseline = "middle"
  ctx.shadowColor = "rgba(0, 0, 0, 0.45)"
  ctx.shadowBlur = height * 0.012
  ctx.shadowOffsetY = height * 0.003

  const center = (text: string, y: number, font: string, color: string): void => {
    ctx.font = font
    ctx.fillStyle = color
    ctx.textAlign = "center"
    ctx.fillText(text, width / 2, y)
  }

  switch (recipe.id) {
    case "title-card": {
      const main = height * 0.11
      const sub = height * 0.045
      center(params.title ?? "", height * 0.46 + shift, `700 ${main}px "PingFang SC", system-ui, sans-serif`, "#ffffff")
      ctx.globalAlpha = alpha * 0.85
      center(params.subtitle ?? "", height * 0.58 + shift * 1.4, `500 ${sub}px "PingFang SC", system-ui, sans-serif`, "#f4e7d8")
      ctx.globalAlpha = alpha
      const barW = width * 0.12 * appear
      ctx.fillStyle = accent
      roundRect(ctx, width / 2 - barW / 2, height * 0.52 + shift, barW, Math.max(3, height * 0.006), 99)
      ctx.fill()
      break
    }
    case "lower-third": {
      const pad = width * 0.05
      const boxH = height * 0.16
      const boxY = height - boxH - height * 0.1
      const boxW = Math.min(width * 0.5, width - pad * 2)
      ctx.globalAlpha = alpha * 0.72
      ctx.fillStyle = "rgba(18, 15, 12, 0.72)"
      roundRect(ctx, pad, boxY, boxW, boxH, height * 0.012)
      ctx.fill()
      ctx.globalAlpha = alpha
      ctx.fillStyle = accent
      roundRect(ctx, pad, boxY, Math.max(4, width * 0.006), boxH, height * 0.012)
      ctx.fill()
      ctx.textAlign = "left"
      ctx.font = `700 ${height * 0.05}px "PingFang SC", system-ui, sans-serif`
      ctx.fillStyle = "#ffffff"
      ctx.fillText(params.name ?? "", pad + width * 0.03, boxY + boxH * 0.38)
      ctx.font = `500 ${height * 0.032}px "PingFang SC", system-ui, sans-serif`
      ctx.fillStyle = "#e8d8c6"
      ctx.fillText(params.role ?? "", pad + width * 0.03, boxY + boxH * 0.7)
      break
    }
    case "counter": {
      const target = Number(params.value ?? "0")
      const shown = Math.round(target * clamp((t - enter * 0.4) / Math.max(0.3, duration - enter - exit), 0, 1))
      center(params.label ?? "", height * 0.4 + shift, `600 ${height * 0.04}px "PingFang SC", system-ui, sans-serif`, "#f4e7d8")
      center(`${shown}${params.unit ?? ""}`, height * 0.53 + shift, `800 ${height * 0.14}px "PingFang SC", system-ui, sans-serif`, accent)
      break
    }
    case "quote-card": {
      const size = height * 0.055
      ctx.font = `600 ${size}px "PingFang SC", system-ui, sans-serif`
      const lines = wrapText(ctx, params.quote ?? "", width * 0.8, 3)
      const lineH = size * 1.45
      const startY = height * 0.5 - ((lines.length - 1) * lineH) / 2 + shift
      ctx.textAlign = "center"
      ctx.fillStyle = "#ffffff"
      lines.forEach((line, index) => ctx.fillText(line, width / 2, startY + index * lineH))
      ctx.globalAlpha = alpha * 0.8
      center(
        `— ${params.author ?? ""}`,
        startY + lines.length * lineH + height * 0.03,
        `500 ${height * 0.032}px "PingFang SC", system-ui, sans-serif`,
        "#f4e7d8",
      )
      break
    }
    case "outro-card": {
      center(params.slogan ?? "", height * 0.48 + shift, `800 ${height * 0.09}px "PingFang SC", system-ui, sans-serif`, "#ffffff")
      ctx.globalAlpha = alpha * 0.85
      center(params.signature ?? "", height * 0.6 + shift, `500 ${height * 0.04}px "PingFang SC", system-ui, sans-serif`, "#f4e7d8")
      break
    }
    default:
      ctx.restore()
      return false
  }
  ctx.restore()
  return true
}
