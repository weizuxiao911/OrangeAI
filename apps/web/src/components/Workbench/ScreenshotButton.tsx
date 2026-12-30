import { Show, createSignal, onCleanup, onMount } from "solid-js"
import { Portal } from "solid-js/web"

interface ShotFrame {
  readonly src: string
  readonly width: number
  readonly height: number
}

interface ShotBox {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

interface ShotDrag {
  readonly mode: "new" | "move" | "resize"
  readonly originX: number
  readonly originY: number
  readonly base: ShotBox | null
  readonly handle?: string
}

interface ShotImageRect {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

export interface ScreenshotButtonProps {
  readonly onAttachImage?: ((file: File) => void) | undefined
  readonly onToast: (message: string) => void
}

/**
 * 工作区顶栏的全局截图入口：捕获当前标签页 / 画面后框选区域，
 * 可移动或拖动四角调整选区，确认后把裁剪图片作为附件插入当前会话输入框。
 */
export const ScreenshotButton = (props: ScreenshotButtonProps) => {
  const [shot, setShot] = createSignal<ShotFrame | null>(null)
  const [shotBox, setShotBox] = createSignal<ShotBox | null>(null)
  let shotEl: HTMLDivElement | undefined
  let shotDrag: ShotDrag | undefined

  const clampNumber = (value: number, min: number, max: number): number =>
    Math.min(max, Math.max(min, value))

  const shotImageRect = (frame: ShotFrame, container: DOMRect): ShotImageRect => {
    const scale = Math.min(container.width / frame.width, container.height / frame.height)
    const width = frame.width * scale
    const height = frame.height * scale
    return {
      left: container.left + (container.width - width) / 2,
      top: container.top + (container.height - height) / 2,
      width,
      height,
    }
  }

  const shotPoint = (event: PointerEvent): { readonly x: number; readonly y: number } | undefined => {
    const frame = shot()
    const element = shotEl
    if (!frame || !element) return undefined
    const bounds = shotImageRect(frame, element.getBoundingClientRect())
    return {
      x: clampNumber(event.clientX, bounds.left, bounds.left + bounds.width),
      y: clampNumber(event.clientY, bounds.top, bounds.top + bounds.height),
    }
  }

  const closeShot = (): void => {
    shotDrag = undefined
    setShot(null)
    setShotBox(null)
  }

  const captureShot = async (): Promise<void> => {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      props.onToast("当前环境不支持屏幕截图")
      return
    }
    try {
      const options = {
        video: { frameRate: { ideal: 30 } },
        audio: false,
        preferCurrentTab: true,
      } as DisplayMediaStreamOptions
      const stream = await navigator.mediaDevices.getDisplayMedia(options)
      try {
        const video = document.createElement("video")
        video.muted = true
        video.playsInline = true
        video.srcObject = stream
        await video.play()
        if (video.videoWidth === 0 || video.videoHeight === 0) {
          await new Promise<void>((resolve, reject) => {
            const timer = window.setTimeout(() => reject(new Error("屏幕捕获超时，请重试")), 5_000)
            const done = (): void => {
              if (video.videoWidth > 0 && video.videoHeight > 0) {
                window.clearTimeout(timer)
                resolve()
              }
            }
            video.addEventListener("loadedmetadata", done, { once: true })
            video.addEventListener("loadeddata", done, { once: true })
            done()
          })
        }
        // 等第一帧真正进入 video，再绘制到 canvas，避免截到黑帧或只更新一半。
        const withFrameCallback = video as HTMLVideoElement & {
          requestVideoFrameCallback?: (callback: () => void) => number
        }
        if (typeof withFrameCallback.requestVideoFrameCallback === "function") {
          await new Promise<void>((resolve) => {
            const timer = window.setTimeout(resolve, 1_000)
            withFrameCallback.requestVideoFrameCallback?.(() => {
              window.clearTimeout(timer)
              resolve()
            })
          })
        } else {
          await new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          )
        }
        const canvas = document.createElement("canvas")
        canvas.width = video.videoWidth
        canvas.height = video.videoHeight
        const context = canvas.getContext("2d")
        if (!context) throw new Error("截图画布不可用")
        context.drawImage(video, 0, 0)
        setShot({ src: canvas.toDataURL("image/png"), width: canvas.width, height: canvas.height })
        setShotBox(null)
      } finally {
        for (const track of stream.getTracks()) track.stop()
      }
    } catch (cause) {
      // 用户取消共享时不打扰。
      if (cause instanceof DOMException && cause.name === "NotAllowedError") return
      props.onToast(cause instanceof Error ? cause.message : "截图失败")
    }
  }

  const onShotDown = (event: PointerEvent): void => {
    if (event.button !== 0) return
    const target = event.target
    if (target instanceof HTMLElement && target.closest(".file-workbench__shot-actions")) return
    const frame = shot()
    const element = shotEl
    if (!frame || !element) return
    event.preventDefault()
    try {
      element.setPointerCapture(event.pointerId)
    } catch {
      // 某些环境不支持指针捕获，仍可在覆盖层内拖动框选。
    }
    const point = shotPoint(event)
    if (!point) return
    const current = shotBox()
    if (target instanceof HTMLElement) {
      const handle = target.closest<HTMLElement>("[data-shot-handle]")
      if (handle && current) {
        shotDrag = {
          mode: "resize",
          originX: point.x,
          originY: point.y,
          base: current,
          ...(handle.dataset.shotHandle ? { handle: handle.dataset.shotHandle } : {}),
        }
        return
      }
      if (current && target.closest(".file-workbench__shot-box")) {
        shotDrag = {
          mode: "move",
          originX: point.x,
          originY: point.y,
          base: current,
        }
        return
      }
    }
    shotDrag = { mode: "new", originX: point.x, originY: point.y, base: null }
    setShotBox({ x: point.x, y: point.y, width: 0, height: 0 })
  }

  const onShotMove = (event: PointerEvent): void => {
    const drag = shotDrag
    if (!drag) return
    const point = shotPoint(event)
    const frame = shot()
    const element = shotEl
    if (!point || !frame || !element) return
    const bounds = shotImageRect(frame, element.getBoundingClientRect())
    if (drag.mode === "new") {
      setShotBox({
        x: Math.min(drag.originX, point.x),
        y: Math.min(drag.originY, point.y),
        width: Math.abs(point.x - drag.originX),
        height: Math.abs(point.y - drag.originY),
      })
      return
    }
    const base = drag.base
    if (!base) return
    if (drag.mode === "move") {
      setShotBox({
        x: clampNumber(base.x + point.x - drag.originX, bounds.left, bounds.left + bounds.width - base.width),
        y: clampNumber(base.y + point.y - drag.originY, bounds.top, bounds.top + bounds.height - base.height),
        width: base.width,
        height: base.height,
      })
      return
    }
    const handle = drag.handle ?? "se"
    let left = base.x
    let top = base.y
    let right = base.x + base.width
    let bottom = base.y + base.height
    if (handle.includes("w")) left = clampNumber(point.x, bounds.left, right - 1)
    if (handle.includes("e")) right = clampNumber(point.x, left + 1, bounds.left + bounds.width)
    if (handle.includes("n")) top = clampNumber(point.y, bounds.top, bottom - 1)
    if (handle.includes("s")) bottom = clampNumber(point.y, top + 1, bounds.top + bounds.height)
    setShotBox({ x: left, y: top, width: right - left, height: bottom - top })
  }

  const onShotUp = (event: PointerEvent): void => {
    if (!shotDrag) return
    shotDrag = undefined
    try {
      shotEl?.releasePointerCapture(event.pointerId)
    } catch {
      // 指针捕获可能已自动释放。
    }
    const box = shotBox()
    if (!box || box.width < 8 || box.height < 8) setShotBox(null)
  }

  const shotSelectionReady = (): boolean => {
    const box = shotBox()
    return box !== null && box.width >= 8 && box.height >= 8
  }

  const confirmShot = (): void => {
    const frame = shot()
    const box = shotBox()
    const element = shotEl
    if (!frame || !box || !element || !shotSelectionReady()) return
    const bounds = shotImageRect(frame, element.getBoundingClientRect())
    const scaleX = frame.width / bounds.width
    const scaleY = frame.height / bounds.height
    const sx = clampNumber((box.x - bounds.left) * scaleX, 0, frame.width)
    const sy = clampNumber((box.y - bounds.top) * scaleY, 0, frame.height)
    const sw = clampNumber(box.width * scaleX, 1, frame.width - sx)
    const sh = clampNumber(box.height * scaleY, 1, frame.height - sy)
    if (sw < 1 || sh < 1) {
      props.onToast("选区太小，请重新框选")
      return
    }
    const image = new Image()
    image.onload = () => {
      if (shot() !== frame) return
      const canvas = document.createElement("canvas")
      canvas.width = Math.round(sw)
      canvas.height = Math.round(sh)
      const context = canvas.getContext("2d")
      if (!context) {
        props.onToast("截图裁剪失败")
        return
      }
      context.drawImage(image, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height)
      canvas.toBlob((blob) => {
        if (blob && props.onAttachImage) {
          props.onAttachImage(new File([blob], "选区截图.png", { type: "image/png" }))
          props.onToast("已添加截图到输入框")
        } else {
          props.onToast("截图裁剪失败")
        }
        closeShot()
      }, "image/png")
    }
    image.onerror = () => {
      props.onToast("截图裁剪失败")
      closeShot()
    }
    image.src = frame.src
  }

  onMount(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || !shot()) return
      event.preventDefault()
      closeShot()
    }
    document.addEventListener("keydown", onKeyDown)
    onCleanup(() => document.removeEventListener("keydown", onKeyDown))
  })

  return (
    <>
      <button
        type="button"
        class="workbench-panel__screenshot"
        aria-label="截图并框选区域发给 AI"
        title="截图并框选区域发给 AI"
        onClick={() => void captureShot()}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h2.1l1.1-1.8h4.6L15.4 6h2.1A2.5 2.5 0 0 1 20 8.5v8a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5Z" />
          <circle cx="12" cy="12.5" r="3.2" />
        </svg>
      </button>
      <Show when={shot()}>
        {(frame) => (
          <Portal>
            <div
              ref={(element) => {
                shotEl = element
              }}
              class="file-workbench__shot"
              onPointerDown={onShotDown}
              onPointerMove={onShotMove}
              onPointerUp={onShotUp}
              onPointerCancel={onShotUp}
            >
              <img src={frame().src} alt="" draggable={false} />
              <Show when={shotBox()}>
                {(box) => (
                  <div
                    class="file-workbench__shot-box"
                    style={`left:${box().x}px;top:${box().y}px;width:${box().width}px;height:${box().height}px`}
                  >
                    <span class="file-workbench__shot-handle" data-shot-handle="nw" />
                    <span class="file-workbench__shot-handle" data-shot-handle="ne" />
                    <span class="file-workbench__shot-handle" data-shot-handle="sw" />
                    <span class="file-workbench__shot-handle" data-shot-handle="se" />
                  </div>
                )}
              </Show>
              <div class="file-workbench__shot-hint">
                {shotSelectionReady()
                  ? "拖动框内移动、拖四角调整选区，确认后发送给 AI · Esc 取消"
                  : "拖动框选要发给 AI 的区域 · Esc 取消"}
              </div>
              <div
                class="file-workbench__shot-actions"
                onPointerDown={(event) => event.stopPropagation()}
              >
                <button
                  type="button"
                  class="file-workbench__shot-action"
                  onClick={() => {
                    closeShot()
                    window.setTimeout(() => void captureShot(), 0)
                  }}
                >
                  重新截图
                </button>
                <button type="button" class="file-workbench__shot-action" onClick={closeShot}>
                  取消
                </button>
                <button
                  type="button"
                  class="file-workbench__shot-action file-workbench__shot-action--primary"
                  disabled={!shotSelectionReady()}
                  onClick={confirmShot}
                >
                  {shotSelectionReady() ? "发送给 AI" : "拖选区域"}
                </button>
              </div>
            </div>
          </Portal>
        )}
      </Show>
    </>
  )
}
