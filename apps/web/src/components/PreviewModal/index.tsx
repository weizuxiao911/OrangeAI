import { Show, createSignal } from "solid-js"
import { render } from "solid-js/web"
import "./PreviewModal.css"

export type PreviewContent =
  | { readonly kind: "image"; readonly src: string; readonly name: string }
  | { readonly kind: "mermaid"; readonly svg: string; readonly name: string }

const MIN_SCALE = 0.5
const MAX_SCALE = 4
const SCALE_STEP = 0.25

/** 统一预览弹层：图片与 mermaid 共用，支持放大/缩小/下载。 */
const PreviewModal = (props: {
  readonly content: PreviewContent
  readonly onClose: () => void
}) => {
  const [scale, setScale] = createSignal(1)
  const zoomIn = (): void => {
    setScale((v) => Math.min(MAX_SCALE, v + SCALE_STEP))
  }
  const zoomOut = (): void => {
    setScale((v) => Math.max(MIN_SCALE, v - SCALE_STEP))
  }
  const reset = (): void => {
    setScale(1)
  }

  const download = (): void => {
    const name = props.content.name || (props.content.kind === "image" ? "image" : "diagram")
    let href: string
    let ext: string
    if (props.content.kind === "image") {
      href = props.content.src
      ext = name.toLowerCase().match(/\.(png|jpe?g|gif|svg|webp|avif)$/)?.[1] ?? "png"
    } else {
      const blob = new Blob([props.content.svg], { type: "image/svg+xml;charset=utf-8" })
      href = URL.createObjectURL(blob)
      ext = "svg"
      window.setTimeout(() => URL.revokeObjectURL(href), 1000)
    }
    const anchor = document.createElement("a")
    anchor.href = href
    anchor.download = `${name.replace(/\.[^.]+$/, "").replace(/[\\/:*?"<>|]/g, "_")}.${ext}`
    anchor.click()
  }

  return (
    <div
      class="modal-layer preview-modal"
      role="dialog"
      aria-modal="true"
      aria-label={props.content.name || "预览"}
      onClick={(event) => {
        if (event.target === event.currentTarget) props.onClose()
      }}
    >
      <div class="preview-modal__panel">
        <div class="preview-modal__head">
          <strong class="preview-modal__title">{props.content.name || "预览"}</strong>
          <div class="preview-modal__tools">
            <button type="button" class="preview-modal__tool" title="缩小" aria-label="缩小" onClick={zoomOut}>−</button>
            <button type="button" class="preview-modal__scale" title="重置为 100%" onClick={reset}>
              {Math.round(scale() * 100)}%
            </button>
            <button type="button" class="preview-modal__tool" title="放大" aria-label="放大" onClick={zoomIn}>+</button>
            <button type="button" class="preview-modal__tool" title="下载" aria-label="下载" onClick={download}>
              ↓
            </button>
            <button type="button" class="preview-modal__tool preview-modal__close" title="关闭" aria-label="关闭" onClick={props.onClose}>
              ×
            </button>
          </div>
        </div>
        <div class="preview-modal__body">
          <div class="preview-modal__stage" style={{ transform: `scale(${scale()})` }}>
            <Show when={props.content.kind === "image"}>
              <img
                class="preview-modal__image"
                src={props.content.kind === "image" ? props.content.src : ""}
                alt={props.content.name}
              />
            </Show>
            <Show when={props.content.kind === "mermaid"}>
              <div
                class="preview-modal__mermaid"
                innerHTML={props.content.kind === "mermaid" ? props.content.svg : ""}
              />
            </Show>
          </div>
        </div>
      </div>
    </div>
  )
}

/** Open the shared preview modal. Returns a disposer. */
export const openPreview = (content: PreviewContent): (() => void) => {
  const host = document.createElement("div")
  document.body.appendChild(host)
  let dispose: (() => void) | undefined
  const onKey = (event: KeyboardEvent): void => {
    if (event.key === "Escape") close()
  }
  const close = (): void => {
    dispose?.()
    host.remove()
    document.removeEventListener("keydown", onKey)
  }
  document.addEventListener("keydown", onKey)
  dispose = render(() => <PreviewModal content={content} onClose={close} />, host)
  return close
}
