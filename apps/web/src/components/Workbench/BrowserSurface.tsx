import { Show, createEffect, createSignal, onCleanup, onMount } from "solid-js"

type MouseButton = "left" | "middle" | "right"

export interface BrowserSurfaceProps {
  /** API 前缀：用户浏览器 `/api/browser/user`，AI 浏览器 `/api/browser`。 */
  readonly base: string
  /** 截图刷新序号。 */
  readonly tick: number
  readonly alt: string
  readonly title?: string
  readonly onLoad?: () => void
  readonly onError?: () => void
  /** 交互后父组件刷新截图/状态。 */
  readonly onActivity?: () => void
  /** AI 操作光标（仅 AI 操作画面传入）：在截图上模拟鼠标移动/点击/输入。 */
  readonly cursor?: {
    readonly x: number
    readonly y: number
    readonly action?: string
    readonly at?: number
  } | undefined
}

interface PointerPayload {
  readonly x: number
  readonly y: number
  readonly button?: MouseButton
  readonly buttons?: number
}

const buttonMask = (button: MouseButton): number => (button === "right" ? 2 : button === "middle" ? 4 : 1)

const isModifierOnly = (key: string): boolean =>
  key === "Shift" || key === "Control" || key === "Alt" || key === "Meta" || key === "CapsLock"

const SPECIAL_KEYS = new Set([
  "Enter",
  "Tab",
  "Escape",
  "Backspace",
  "Delete",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Insert",
  "F5",
])

/**
 * 远程浏览器画面：受管 Chrome 的截图 + 完整用户输入（鼠标/拖拽/滚轮/键盘/输入法/粘贴）。
 * 截图只负责显示，输入全部通过 CDP 转发到同一页面；不再使用 iframe。
 */
export const BrowserSurface = (props: BrowserSurfaceProps) => {
  let surface!: HTMLDivElement
  let image!: HTMLImageElement
  let keys!: HTMLTextAreaElement
  const [focused, setFocused] = createSignal(false)
  const [composing, setComposing] = createSignal(false)
  const [ready, setReady] = createSignal(false)
  const [layoutTick, setLayoutTick] = createSignal(0)
  const [pressed, setPressed] = createSignal(false)
  const [pulse, setPulse] = createSignal(0)
  const [bubble, setBubble] = createSignal("")
  const [cursorTarget, setCursorTarget] = createSignal({ x: 720, y: 450 })
  const [cursorVisible, setCursorVisible] = createSignal(false)
  let lastCursorKey = ""
  let pressTimer: ReturnType<typeof setTimeout> | undefined
  let bubbleTimer: ReturnType<typeof setTimeout> | undefined
  let dragging: { button: MouseButton; clickCount: number } | undefined
  let lastDown = { at: 0, x: 0, y: 0, count: 0 }
  let lastMoveAt = 0
  let pendingMove: PointerPayload | undefined
  let moveTimer: ReturnType<typeof setTimeout> | undefined
  let wheelDelta = { x: 0, y: 0 }
  let wheelPosition: { x: number; y: number } | undefined
  let wheelTimer: ReturnType<typeof setTimeout> | undefined

  onCleanup(() => {
    if (moveTimer !== undefined) clearTimeout(moveTimer)
    if (wheelTimer !== undefined) clearTimeout(wheelTimer)
    if (pressTimer !== undefined) clearTimeout(pressTimer)
    if (bubbleTimer !== undefined) clearTimeout(bubbleTimer)
  })

  onMount(() => {
    let resizeTimer: number | undefined
    let lastWidth = 0
    let lastHeight = 0
    const syncViewport = (): void => {
      const width = Math.round(surface.clientWidth)
      const height = Math.round(surface.clientHeight)
      if (width < 80 || height < 80) return
      if (width === lastWidth && height === lastHeight) return
      lastWidth = width
      lastHeight = height
      if (resizeTimer !== undefined) clearTimeout(resizeTimer)
      resizeTimer = window.setTimeout(() => {
        resizeTimer = undefined
        void fetch(`${props.base}/resize`, {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({ width, height }),
        })
          .then((response) => {
            if (response.ok) props.onActivity?.()
          })
          .catch(() => {
            // 面板已卸载或服务正在重启
          })
      }, 120)
    }
    const bump = (): void => {
      setLayoutTick((value) => value + 1)
      syncViewport()
    }
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(bump)
    observer?.observe(surface)
    window.addEventListener("resize", bump)
    syncViewport()
    onCleanup(() => {
      if (resizeTimer !== undefined) clearTimeout(resizeTimer)
      observer?.disconnect()
      window.removeEventListener("resize", bump)
    })
  })

  // 模拟 Codex 式可见鼠标：AI 每次点击/输入时更新光标反馈（移动由 CSS 过渡完成）。
  createEffect(() => {
    const cursor = props.cursor
    if (!cursor) {
      setCursorVisible(false)
      return
    }
    const key = `${cursor.at ?? 0}:${Math.round(cursor.x)}:${Math.round(cursor.y)}:${cursor.action ?? ""}`
    if (key === lastCursorKey) return
    lastCursorKey = key
    setCursorTarget({ x: cursor.x, y: cursor.y })
    setCursorVisible(true)
    if (cursor.action === "click" || cursor.action === "down") {
      setPressed(true)
      if (pressTimer !== undefined) clearTimeout(pressTimer)
      pressTimer = setTimeout(() => setPressed(false), 280)
      setPulse((value) => value + 1)
      setBubble("")
      return
    }
    if (cursor.action === "fill" || cursor.action === "type") {
      setBubble("输入中…")
      if (bubbleTimer !== undefined) clearTimeout(bubbleTimer)
      bubbleTimer = setTimeout(() => setBubble(""), 1200)
      return
    }
    if (cursor.action === "press") {
      setBubble("按键")
      if (bubbleTimer !== undefined) clearTimeout(bubbleTimer)
      bubbleTimer = setTimeout(() => setBubble(""), 900)
    }
  })

  const cursorStyle = (): Record<string, string> => {
    if (!image || !surface || image.naturalWidth === 0 || image.naturalHeight === 0) return {}
    layoutTick()
    const cursor = cursorTarget()
    const imageRect = image.getBoundingClientRect()
    const hostRect = surface.getBoundingClientRect()
    const scale = Math.min(imageRect.width / image.naturalWidth, imageRect.height / image.naturalHeight)
    if (!(scale > 0)) return {}
    const left =
      imageRect.left -
      hostRect.left +
      (imageRect.width - image.naturalWidth * scale) / 2 +
      cursor.x * scale
    const top =
      imageRect.top -
      hostRect.top +
      (imageRect.height - image.naturalHeight * scale) / 2 +
      cursor.y * scale
    return { transform: `translate(${left.toFixed(2)}px, ${top.toFixed(2)}px)` }
  }

  /** 人工输入带 actor 标记：服务端据此自动切换「人工接管」，并阻止 AI 同时写入。 */
  const post = async (path: string, body: unknown): Promise<void> => {
    try {
      await fetch(`${props.base}${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
          "x-orangeai-actor": "human",
        },
        body: JSON.stringify(body),
      })
    } catch {
      // 页面正在导航时输入请求可能来不及响应
    }
  }

  const activity = (): void => {
    props.onActivity?.()
  }

  const viewportPoint = (
    event: { readonly clientX: number; readonly clientY: number },
    clamp: boolean,
  ): { x: number; y: number } | undefined => {
    if (!image || image.naturalWidth === 0 || image.naturalHeight === 0) return undefined
    const rect = image.getBoundingClientRect()
    const scale = Math.min(rect.width / image.naturalWidth, rect.height / image.naturalHeight)
    if (!(scale > 0)) return undefined
    const left = rect.left + (rect.width - image.naturalWidth * scale) / 2
    const top = rect.top + (rect.height - image.naturalHeight * scale) / 2
    let x = (event.clientX - left) / scale
    let y = (event.clientY - top) / scale
    if (clamp) {
      x = Math.min(image.naturalWidth, Math.max(0, x))
      y = Math.min(image.naturalHeight, Math.max(0, y))
    } else if (x < 0 || y < 0 || x > image.naturalWidth || y > image.naturalHeight) {
      return undefined
    }
    return { x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 }
  }

  const flushMove = (): void => {
    moveTimer = undefined
    if (!pendingMove) return
    const payload = pendingMove
    pendingMove = undefined
    void post("/mouse", { action: "move", ...payload })
  }

  const queueMove = (payload: PointerPayload, draggingNow: boolean): void => {
    const now = performance.now()
    const interval = draggingNow ? 16 : 50
    pendingMove = payload
    if (now - lastMoveAt >= interval) {
      lastMoveAt = now
      flushMove()
      return
    }
    if (moveTimer === undefined) {
      moveTimer = setTimeout(() => {
        lastMoveAt = performance.now()
        flushMove()
      }, Math.max(1, interval - (now - lastMoveAt)))
    }
  }

  const flushWheel = (): void => {
    wheelTimer = undefined
    if (!wheelPosition) return
    const position = wheelPosition
    const delta = wheelDelta
    wheelPosition = undefined
    wheelDelta = { x: 0, y: 0 }
    void post("/mouse", { action: "wheel", x: position.x, y: position.y, deltaX: delta.x, deltaY: delta.y }).then(activity)
  }

  const queueWheel = (position: { x: number; y: number }, deltaX: number, deltaY: number): void => {
    wheelPosition = position
    wheelDelta = { x: wheelDelta.x + deltaX, y: wheelDelta.y + deltaY }
    if (wheelTimer === undefined) {
      wheelTimer = setTimeout(flushWheel, 30)
    }
  }

  const onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 && event.button !== 2) return
    const point = viewportPoint(event, true)
    if (!point) return
    event.preventDefault()
    const button: MouseButton = event.button === 2 ? "right" : "left"
    try {
      ;(event.currentTarget as Element).setPointerCapture(event.pointerId)
    } catch {
      // pointer capture is best-effort
    }
    keys.focus({ preventScroll: true })
    const now = Date.now()
    const distance = Math.hypot(point.x - lastDown.x, point.y - lastDown.y)
    const count =
      button === "left" && now - lastDown.at < 500 && distance < 8 ? Math.min(lastDown.count + 1, 3) : 1
    lastDown = { at: now, x: point.x, y: point.y, count }
    dragging = { button, clickCount: count }
    void post("/mouse", { action: "down", x: point.x, y: point.y, button, clickCount: count })
  }

  const onPointerMove = (event: PointerEvent): void => {
    const point = viewportPoint(event, dragging !== undefined)
    if (!point) return
    if (dragging) {
      queueMove(
        { x: point.x, y: point.y, button: dragging.button, buttons: buttonMask(dragging.button) },
        true,
      )
      return
    }
    queueMove({ x: point.x, y: point.y }, false)
  }

  const onPointerUp = (event: PointerEvent): void => {
    if (!dragging) return
    const state = dragging
    dragging = undefined
    const point = viewportPoint(event, true)
    if (!point) return
    try {
      ;(event.currentTarget as Element).releasePointerCapture(event.pointerId)
    } catch {
      // ignore
    }
    void post("/mouse", {
      action: "up",
      x: point.x,
      y: point.y,
      button: state.button,
      clickCount: state.clickCount,
    }).then(() => {
      window.setTimeout(activity, 80)
    })
  }

  const onPointerCancel = (): void => {
    if (!dragging) return
    dragging = undefined
  }

  const onWheel = (event: WheelEvent): void => {
    const point = viewportPoint(event, false)
    if (!point) return
    event.preventDefault()
    queueWheel(point, event.deltaX, event.deltaY)
  }

  const onKeyDown = (event: KeyboardEvent): void => {
    if (isModifierOnly(event.key)) return
    if (event.isComposing || composing()) return
    const control = event.ctrlKey || event.metaKey
    const modifiers =
      (event.altKey ? 1 : 0) | (event.ctrlKey ? 2 : 0) | (event.metaKey ? 4 : 0) | (event.shiftKey ? 8 : 0)
    // 粘贴交给隐藏 textarea 的 paste/input 流程，拿到剪贴板文本后直接 insertText。
    if (control && event.key.toLowerCase() === "v") return
    if (SPECIAL_KEYS.has(event.key)) {
      event.preventDefault()
      void post("/press", { key: event.key, code: event.code, modifiers }).then(activity)
      return
    }
    if (control || event.altKey) {
      event.preventDefault()
      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key
      void post("/press", { key, code: event.code, modifiers }).then(activity)
    }
  }

  const onInput = (event: InputEvent & { currentTarget: HTMLTextAreaElement }): void => {
    if (composing() || event.isComposing) return
    const text = event.currentTarget.value
    if (text.length === 0) return
    event.currentTarget.value = ""
    void post("/type", { text }).then(activity)
  }

  const onCompositionStart = (): void => {
    setComposing(true)
  }

  const onCompositionEnd = (event: CompositionEvent & { currentTarget: HTMLTextAreaElement }): void => {
    setComposing(false)
    const text = event.currentTarget.value
    if (text.length === 0) return
    event.currentTarget.value = ""
    void post("/type", { text }).then(activity)
  }

  return (
    <div ref={surface} class="browser-surface" classList={{ "is-focused": focused() }}>
      <img
        ref={image}
        class="browser-panel__frame"
        src={`${props.base}/screenshot?t=${props.tick}`}
        alt={props.alt}
        title={props.title}
        draggable={false}
        onLoad={() => {
          setReady(true)
          props.onLoad?.()
        }}
        onError={() => {
          setReady(false)
          props.onError?.()
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onContextMenu={(event) => event.preventDefault()}
        onWheel={onWheel}
      />
      <textarea
        ref={keys}
        class="browser-surface__keys"
        aria-hidden="true"
        tabIndex={-1}
        autocomplete="off"
        autocorrect="off"
        autocapitalize="off"
        spellcheck={false}
        onKeyDown={onKeyDown}
        onInput={onInput}
        onCompositionStart={onCompositionStart}
        onCompositionEnd={onCompositionEnd}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
      />
      <Show when={ready()}>
        <div
          class="browser-cursor"
          classList={{ "is-pressed": pressed(), "is-visible": cursorVisible() }}
          style={cursorStyle()}
        >
          <div class="browser-cursor__pointer">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M5 2.5 19 11l-6.2 1.6L9.6 19 5 2.5Z" fill="#17140f" stroke="#fffdf8" stroke-width="1.8" stroke-linejoin="round" />
            </svg>
          </div>
          <Show when={pulse()} keyed>
            <span class="browser-cursor__ripple" />
          </Show>
          <Show when={bubble().length > 0}>
            <span class="browser-cursor__bubble">{bubble()}</span>
          </Show>
        </div>
      </Show>
    </div>
  )
}
