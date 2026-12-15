import { For, Show, createMemo, createSignal, onCleanup, onMount } from "solid-js"
import "./BootInfoModal.css"

interface BootRow {
  readonly key: string
  readonly value: string
}

/** 把 /api/boot 的 JSON 展平成「键 → 值」行，嵌套对象用 a.b 形式。 */
const flattenBoot = (value: unknown, prefix: string): BootRow[] => {
  if (value === null) return [{ key: prefix, value: "null" }]
  if (typeof value !== "object") return [{ key: prefix, value: String(value) }]
  if (Array.isArray(value)) return [{ key: prefix, value: JSON.stringify(value) }]
  const entries = Object.entries(value as Record<string, unknown>)
  if (entries.length === 0) return [{ key: prefix, value: "{}" }]
  return entries.flatMap(([key, child]) =>
    flattenBoot(child, prefix.length > 0 ? `${prefix}.${key}` : key),
  )
}

const CloseIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="m6 6 12 12M18 6 6 18" />
  </svg>
)

/** 全局版本信息弹窗：展示 server /api/boot 的完整内容。 */
export const BootInfoModal = (props: { readonly onClose: () => void }) => {
  const [payload, setPayload] = createSignal<unknown>(null)
  const [error, setError] = createSignal<string | null>(null)
  let panelRef: HTMLElement | undefined

  onMount(() => {
    panelRef?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault()
        props.onClose()
      }
    }
    window.addEventListener("keydown", onKey)
    onCleanup(() => window.removeEventListener("keydown", onKey))
    void fetch("/api/boot", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error(`${response.status} ${response.statusText}`)
        setPayload((await response.json()) as unknown)
      })
      .catch((cause: unknown) => {
        setError(cause instanceof Error ? cause.message : "读取 /api/boot 失败")
      })
  })

  const rows = createMemo(() => flattenBoot(payload(), ""))

  return (
    <div class="modal-layer" role="presentation" onPointerDown={props.onClose}>
      <section
        ref={panelRef}
        class="model-modal boot-info"
        role="dialog"
        aria-modal="true"
        aria-label="版本信息"
        tabIndex={-1}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <header class="model-modal__head">
          <strong>版本信息</strong>
          <span class="model-modal__hint">来自 /api/boot</span>
          <button class="icon-button boot-info__close" aria-label="关闭版本信息" onClick={props.onClose}>
            <CloseIcon />
          </button>
        </header>
        <div class="model-modal__body boot-info__body">
          <Show when={error() !== null}>
            <p class="boot-info__state is-error">{error()}</p>
          </Show>
          <Show when={error() === null && payload() === null}>
            <p class="boot-info__state">正在读取…</p>
          </Show>
          <Show when={error() === null && payload() !== null}>
            <For each={rows()}>
              {(row) => (
                <div class="boot-info__row">
                  <span class="boot-info__key">{row.key}</span>
                  <span class="boot-info__value">{row.value}</span>
                </div>
              )}
            </For>
          </Show>
        </div>
      </section>
    </div>
  )
}
