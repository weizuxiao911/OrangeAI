/**
 * 统一图层图：任意时刻的画面都由同一份图层列表描述，预览与导出共用。
 *
 * 设计见 docs/视频剪辑工作台设计.md：底片（video 元素）由播放器绘制，
 * 叠加层（镜头、字幕、图片素材）由本模块的 renderFrameLayers 绘制，
 * 导出时逐帧调用同一个函数，保证预览与成片一致。
 */
import { drawShot, drawSubtitle, keyframeValue, transitionEffect } from "./videoShots"
import type { EditDoc, MergedClip, TextStyle } from "./videoEdit"

export type FrameLayer =
  | {
      readonly kind: "media"
      readonly id: string
      readonly path: string
      readonly media: "image"
      readonly opacity: number
      readonly dx: number
      readonly dy: number
    }
  | {
      readonly kind: "shot"
      readonly id: string
      readonly recipe: string
      readonly params?: Readonly<Record<string, string>>
      readonly local: number
      readonly duration: number
      readonly opacity: number
      readonly scale: number
      readonly dx: number
      readonly dy: number
    }
  | {
      readonly kind: "subtitle"
      readonly id: string
      readonly text: string
      readonly style?: TextStyle
    }

/** 按时间构建图层：同一时刻命中的全部片段，按轨道顺序叠放。 */
export const buildFrameLayers = (
  merged: readonly MergedClip[],
  doc: EditDoc,
  time: number,
): readonly FrameLayer[] => {
  const layers: FrameLayer[] = []
  for (const clip of merged) {
    if (time < clip.start || time >= clip.start + clip.duration) continue
    const entry = doc.clips[clip.id]
    const local = time - clip.start
    const transition = transitionEffect(entry?.transitionIn, local)
    if (clip.source === "shot" && clip.shot) {
      layers.push({
        kind: "shot",
        id: clip.id,
        recipe: clip.shot,
        ...(entry?.params !== undefined ? { params: entry.params } : {}),
        local,
        duration: clip.duration,
        opacity: keyframeValue(entry?.keyframes, local, "opacity", 1) * transition.opacity,
        scale: keyframeValue(entry?.keyframes, local, "scale", 1),
        dx: transition.dx,
        dy: transition.dy,
      })
      continue
    }
    if (clip.track === "字幕" && clip.text) {
      layers.push({
        kind: "subtitle",
        id: clip.id,
        text: clip.text,
        ...(entry?.style !== undefined ? { style: entry.style } : {}),
      })
      continue
    }
    if (clip.source === "asset" && clip.kind === "image" && clip.path) {
      const fadeIn = clip.fadeIn > 0 ? Math.min(1, local / clip.fadeIn) : 1
      const fadeOut = clip.fadeOut > 0 ? Math.min(1, (clip.duration - local) / clip.fadeOut) : 1
      layers.push({
        kind: "media",
        id: clip.id,
        path: clip.path,
        media: "image",
        opacity: Math.max(0, Math.min(1, fadeIn * fadeOut * transition.opacity)),
        dx: transition.dx,
        dy: transition.dy,
      })
    }
  }
  return layers
}

/** 媒体解析：返回已就绪的图片元素；未就绪或不存在时返回 undefined。 */
export type MediaResolver = (path: string) => HTMLImageElement | undefined

/** 把图层画进画布（调用方负责清空与底片）。 */
export const renderFrameLayers = (
  ctx: CanvasRenderingContext2D,
  layers: readonly FrameLayer[],
  resolve: MediaResolver,
  width: number,
  height: number,
): void => {
  for (const layer of layers) {
    if (layer.kind === "shot") {
      drawShot(ctx, layer.recipe, layer.params, layer.local, layer.duration, width, height, {
        opacity: layer.opacity,
        scale: layer.scale,
        dx: layer.dx,
        dy: layer.dy,
      })
      continue
    }
    if (layer.kind === "subtitle") {
      drawSubtitle(ctx, layer.text, layer.style, width, height)
      continue
    }
    const image = resolve(layer.path)
    if (!image || image.naturalWidth === 0) continue
    const scale = Math.min(width / image.naturalWidth, height / image.naturalHeight)
    const drawWidth = image.naturalWidth * scale
    const drawHeight = image.naturalHeight * scale
    ctx.save()
    ctx.globalAlpha = layer.opacity
    ctx.translate(layer.dx, layer.dy)
    ctx.drawImage(image, (width - drawWidth) / 2, (height - drawHeight) / 2, drawWidth, drawHeight)
    ctx.restore()
  }
}
