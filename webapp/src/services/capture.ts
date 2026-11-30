/**
 * Screen/DOM capture for the agent workbench.
 *
 * - DOM: serialize the live DOM into an SVG foreignObject and rasterize to a
 *   canvas. No external dependency; works for our same-origin Solid UI.
 * - Screen: navigator.mediaDevices.getDisplayMedia (user grants per capture).
 * - Video: MediaRecorder over the display stream.
 *
 * Bytes are written through the official `POST /api/experimental/fs/write`
 * (octet-stream), so binary never goes through JSON or the SSE event feed.
 */

import type { CaptureResult } from "./agentBridge"

const CAPTURE_DIR = ".chengzi/captures"

const randomID = (): string =>
  `cap_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`

const blobToBase64 = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = String(reader.result ?? "")
      const comma = result.indexOf(",")
      resolve(comma >= 0 ? result.slice(comma + 1) : result)
    }
    reader.onerror = () => reject(reader.error ?? new Error("读取截图失败"))
    reader.readAsDataURL(blob)
  })

const writeCapture = async (name: string, data: string, mime: string): Promise<CaptureResult> => {
  const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0))
  const path = `${CAPTURE_DIR}/${name}`
  const response = await fetch(`/api/experimental/fs/write?path=${encodeURIComponent(path)}`, {
    method: "POST",
    headers: { "content-type": "application/octet-stream" },
    body: bytes,
  })
  if (!response.ok) throw new Error(`写入截图失败：${response.status}`)
  return { path, mime, bytes: bytes.byteLength }
}

/** Capture the current webapp DOM as a PNG. */
const captureDOM = async (): Promise<CaptureResult> => {
  const node = document.documentElement
  const width = Math.max(node.clientWidth, window.innerWidth)
  const height = Math.max(node.clientHeight, window.innerHeight)
  const markup = new XMLSerializer().serializeToString(node)
  const style = `<style>*{box-sizing:border-box}</style>`
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject width="100%" height="100%">${style}${markup}</foreignObject></svg>`
  const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
  const image = new Image()
  image.src = url
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve()
    image.onerror = () => reject(new Error("DOM 截图渲染失败"))
  })
  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext("2d")
  if (!context) throw new Error("无法创建画布")
  context.drawImage(image, 0, 0, width, height)
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"))
  if (!blob) throw new Error("画布导出失败")
  return writeCapture(`${randomID()}.png`, await blobToBase64(blob), "image/png")
}

/** Capture a single frame from a user-selected screen/window/tab. */
const captureScreen = async (): Promise<CaptureResult> => {
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true })
  try {
    const track = stream.getVideoTracks()[0]
    if (!track) throw new Error("未获取到屏幕视频轨道")
    const settings = track.getSettings()
    const video = document.createElement("video")
    video.srcObject = stream
    video.muted = true
    await video.play()
    const width = settings.width ?? video.videoWidth
    const height = settings.height ?? video.videoHeight
    const canvas = document.createElement("canvas")
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext("2d")
    if (!context) throw new Error("无法创建画布")
    context.drawImage(video, 0, 0, width, height)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"))
    if (!blob) throw new Error("屏幕截图导出失败")
    return writeCapture(`${randomID()}.png`, await blobToBase64(blob), "image/png")
  } finally {
    stream.getTracks().forEach((track) => track.stop())
  }
}

/** Record a short screen video (webm) via MediaRecorder. */
const recordScreen = async (): Promise<CaptureResult> => {
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })
  try {
    const mime = MediaRecorder.isTypeSupported("video/webm;codecs=vp8")
      ? "video/webm;codecs=vp8"
      : "video/webm"
    const recorder = new MediaRecorder(stream, { mimeType: mime })
    const chunks: Blob[] = []
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data)
    }
    const done = new Promise<void>((resolve) => {
      recorder.onstop = () => resolve()
    })
    recorder.start()
    await new Promise<void>((resolve) => window.setTimeout(resolve, 5000))
    recorder.stop()
    await done
    const blob = new Blob(chunks, { type: "video/webm" })
    return writeCapture(`${randomID()}.webm`, await blobToBase64(blob), "video/webm")
  } finally {
    stream.getTracks().forEach((track) => track.stop())
  }
}

/** Entry point used by the agent bridge. */
export const requestCapture = async (source: "dom" | "screen", video: boolean): Promise<CaptureResult> => {
  if (video) return recordScreen()
  if (source === "screen") return captureScreen()
  return captureDOM()
}
