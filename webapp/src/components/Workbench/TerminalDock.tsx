import { Show, createEffect, createSignal, on, onCleanup, onMount } from "solid-js"
import { FitAddon } from "@xterm/addon-fit"
import { Terminal as XTerm } from "@xterm/xterm"
import "@xterm/xterm/css/xterm.css"
import { api } from "../../services/api"
import "./TerminalDock.css"

export interface TerminalDockProps {
  readonly directory?: string | undefined
  readonly onToast?: (message: string) => void
}

type TerminalState = "idle" | "connecting" | "connected" | "disconnected" | "exited" | "error"

const HEIGHT_KEY = "chengzi.terminal.height.v1"
const DEFAULT_HEIGHT = 260
const CONTROL = "\u0000"

const readHeight = (): number => {
  try {
    const value = Number(localStorage.getItem(HEIGHT_KEY))
    return Number.isFinite(value) && value >= 140 ? value : DEFAULT_HEIGHT
  } catch {
    return DEFAULT_HEIGHT
  }
}

const saveHeight = (value: number): void => {
  try {
    localStorage.setItem(HEIGHT_KEY, String(Math.round(value)))
  } catch {
    // Preference persistence is best-effort.
  }
}

const clampHeight = (value: number): number => {
  const max = Math.max(180, Math.min(520, Math.round(window.innerHeight * 0.52)))
  return Math.min(max, Math.max(140, value))
}

const stateLabel = (state: TerminalState): string => {
  switch (state) {
    case "connecting":
      return "连接中"
    case "connected":
      return "已连接"
    case "disconnected":
      return "已断开"
    case "exited":
      return "已退出"
    case "error":
      return "连接失败"
    default:
      return "未连接"
  }
}

const TerminalIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <rect x="3.5" y="5" width="17" height="14" rx="3" />
    <path d="m7.5 10 2.5 2-2.5 2M12.5 14h4" />
  </svg>
)

const ChevronIcon = (props: { readonly open: boolean }) => (
  <svg
    viewBox="0 0 24 24"
    aria-hidden="true"
    class="terminal-dock__chevron"
    classList={{ "is-open": props.open }}
  >
    <path d="m7 14 5-5 5 5" />
  </svg>
)

const PlusIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 5v14M5 12h14" />
  </svg>
)

const TrashIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M5 7h14M10 7V5h4v2M8 7l1 12h6l1-12" />
  </svg>
)

export const TerminalDock = (props: TerminalDockProps) => {
  const [open, setOpen] = createSignal(false)
  const [height, setHeight] = createSignal(readHeight())
  const [state, setState] = createSignal<TerminalState>("idle")
  const [error, setError] = createSignal("")
  let host: HTMLDivElement | undefined
  let term: XTerm | undefined
  let fitAddon: FitAddon | undefined
  let socket: WebSocket | undefined
  let ptyID: string | undefined
  let currentDirectory: string | undefined
  let generation = 0
  let resizeTimer: number | undefined
  let observer: ResizeObserver | undefined

  const write = (text: string): void => {
    term?.write(text)
  }

  const fit = (): void => {
    if (!open() || host === undefined || host.clientHeight <= 0) return
    try {
      fitAddon?.fit()
    } catch {
      // The terminal may still be hidden during its first frame.
    }
  }

  const sendSize = (): void => {
    const id = ptyID
    const directory = currentDirectory
    if (!id || !directory || !term) return
    window.clearTimeout(resizeTimer)
    resizeTimer = window.setTimeout(() => {
      void api
        .updatePty(id, { size: { cols: term!.cols, rows: term!.rows } }, directory)
        .catch(() => undefined)
    }, 120)
  }

  const handleControl = (payload: string): void => {
    let message: { type?: string; exitCode?: number | null; message?: string; cursor?: number }
    try {
      message = JSON.parse(payload) as typeof message
    } catch {
      return
    }
    switch (message.type) {
      case "ready":
        setState("connected")
        break
      case "exit":
        setState("exited")
        ptyID = undefined
        currentDirectory = undefined
        write(
          `\r\n\x1b[2m[进程已退出${message.exitCode === null || message.exitCode === undefined ? "" : ` · ${message.exitCode}`}]\x1b[0m\r\n`,
        )
        break
      case "error":
        setState("error")
        setError(message.message ?? "终端连接失败")
        write(`\r\n\x1b[31m${message.message ?? "终端连接失败"}\x1b[0m\r\n`)
        break
    }
  }

  const openSocket = (id: string, directory: string, current: number): void => {
    if (term === undefined) return
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:"
    const params = new URLSearchParams()
    params.set("location[directory]", directory)
    params.set("cursor", "0")
    const ws = new WebSocket(
      `${protocol}//${window.location.host}/api/pty/${encodeURIComponent(id)}/connect?${params.toString()}`,
    )
    ws.binaryType = "arraybuffer"
    socket = ws
    ws.onopen = () => {
      if (current !== generation) return
      setState("connected")
      requestAnimationFrame(() => {
        fit()
        sendSize()
        term?.focus()
      })
    }
    ws.onmessage = (event) => {
      if (current !== generation || term === undefined) return
      if (typeof event.data === "string") {
        if (event.data.startsWith(CONTROL)) handleControl(event.data.slice(CONTROL.length))
        else term.write(event.data)
        return
      }
      if (event.data instanceof ArrayBuffer) term.write(new Uint8Array(event.data))
    }
    ws.onerror = () => {
      if (current !== generation) return
      if (socket === ws) socket = undefined
      setState("error")
      setError("无法连接本地终端服务")
    }
    ws.onclose = () => {
      if (current !== generation) return
      if (socket === ws) socket = undefined
      if (state() !== "exited" && state() !== "error") setState("disconnected")
    }
  }

  const cleanup = async (kill: boolean): Promise<void> => {
    generation += 1
    window.clearTimeout(resizeTimer)
    const id = ptyID
    const directory = currentDirectory
    ptyID = undefined
    currentDirectory = undefined
    const ws = socket
    socket = undefined
    if (ws) {
      ws.onopen = null
      ws.onmessage = null
      ws.onerror = null
      ws.onclose = null
      try {
        ws.close()
      } catch {
        // Socket may already be closed.
      }
    }
    if (kill && id) {
      await api.removePty(id, directory).catch(() => undefined)
    }
  }

  const connect = async (directory: string): Promise<void> => {
    if (term === undefined) return
    const current = ++generation
    setState("connecting")
    setError("")
    try {
      const info = await api.createPty({ title: "终端", cwd: directory }, directory)
      if (current !== generation) {
        void api.removePty(info.id, directory).catch(() => undefined)
        return
      }
      ptyID = info.id
      currentDirectory = directory
      openSocket(info.id, directory, current)
    } catch (cause) {
      if (current !== generation) return
      const message = cause instanceof Error ? cause.message : "无法创建终端"
      setState("error")
      setError(message)
      write(`\r\n\x1b[31m${message}\x1b[0m\r\n`)
    }
  }

  const ensureConnected = (): void => {
    const directory = props.directory
    if (!directory) {
      setState("error")
      setError("请先选择工作目录")
      return
    }
    if (
      socket !== undefined &&
      (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) &&
      currentDirectory === directory
    ) {
      return
    }
    if (ptyID !== undefined && currentDirectory === directory) {
      openSocket(ptyID, directory, generation)
      return
    }
    void connect(directory)
  }

  const toggle = (): void => {
    const next = !open()
    setOpen(next)
    if (next) {
      ensureConnected()
      requestAnimationFrame(() => setTimeout(fit, 40))
    }
  }

  const restart = async (): Promise<void> => {
    await cleanup(true)
    term?.reset()
    setError("")
    setState("idle")
    if (props.directory) void connect(props.directory)
  }

  const closeTerminal = async (): Promise<void> => {
    await cleanup(true)
    term?.reset()
    setError("")
    setState("idle")
    setOpen(false)
  }

  let resizeStartY = 0
  let resizeStartHeight = 0
  let resizing = false
  const startResize = (event: PointerEvent): void => {
    if (!open()) return
    event.preventDefault()
    resizing = true
    resizeStartY = event.clientY
    resizeStartHeight = height()
    ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  }
  const moveResize = (event: PointerEvent): void => {
    if (!resizing) return
    setHeight(clampHeight(resizeStartHeight + (resizeStartY - event.clientY)))
  }
  const endResize = (event: PointerEvent): void => {
    if (!resizing) return
    resizing = false
    saveHeight(height())
    try {
      ;(event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId)
    } catch {
      // Pointer capture may already be released.
    }
    fit()
  }

  const beforeUnload = (): void => {
    const id = ptyID
    const directory = currentDirectory
    if (!id) return
    const init: RequestInit = {
      method: "DELETE",
      keepalive: true,
      ...(directory
        ? { headers: { "x-opencode-directory": encodeURIComponent(directory) } }
        : {}),
    }
    void fetch(`/api/pty/${encodeURIComponent(id)}`, init).catch(() => undefined)
  }

  onMount(() => {
    if (!host) return
    window.addEventListener("beforeunload", beforeUnload)
    const instance = new XTerm({
      cursorBlink: true,
      cursorStyle: "bar",
      fontFamily:
        '"SFMono-Regular", Menlo, Monaco, "Cascadia Code", "Noto Sans Mono", monospace',
      fontSize: 12.5,
      lineHeight: 1.35,
      scrollback: 5000,
      allowTransparency: true,
      theme: {
        background: "#fffdfb",
        foreground: "#3b2f27",
        cursor: "#e0771e",
        cursorAccent: "#fffdfb",
        selectionBackground: "rgba(224, 119, 30, 0.2)",
        black: "#3b2f27",
        red: "#c0392b",
        green: "#217346",
        yellow: "#a16207",
        blue: "#2563eb",
        magenta: "#6f42c1",
        cyan: "#0f8b6c",
        white: "#f5efe7",
        brightBlack: "#8a8177",
        brightRed: "#d14334",
        brightGreen: "#2f8f5b",
        brightYellow: "#b7791f",
        brightBlue: "#3b82f6",
        brightMagenta: "#8b5cf6",
        brightCyan: "#14b8a6",
        brightWhite: "#ffffff",
      },
    })
    const addon = new FitAddon()
    instance.loadAddon(addon)
    instance.open(host)
    term = instance
    fitAddon = addon
    instance.onData((data) => {
      if (socket?.readyState === WebSocket.OPEN) socket.send(data)
    })
    instance.onResize(() => sendSize())

    observer = new ResizeObserver(() => {
      if (open()) requestAnimationFrame(fit)
    })
    observer.observe(host)

    if (open()) {
      ensureConnected()
      requestAnimationFrame(() => setTimeout(fit, 40))
    }
  })

  createEffect(
    on(
      () => props.directory,
      (directory, previous) => {
        if (directory === previous) return
        void (async () => {
          await cleanup(true)
          term?.reset()
          setError("")
          setState("idle")
          if (open() && directory) void connect(directory)
        })()
      },
    ),
  )

  createEffect(
    on(open, (isOpen) => {
      if (!isOpen) return
      ensureConnected()
      requestAnimationFrame(() => setTimeout(fit, 40))
    }),
  )

  onCleanup(() => {
    window.removeEventListener("beforeunload", beforeUnload)
    observer?.disconnect()
    observer = undefined
    void cleanup(true)
    term?.dispose()
    term = undefined
  })

  return (
    <section
      class="terminal-dock"
      classList={{ "is-open": open() }}
      style={{ "--terminal-height": `${height()}px` }}
      aria-label="终端"
    >
      <div
        class="terminal-dock__resize"
        role="separator"
        aria-orientation="horizontal"
        aria-label="调整终端高度"
        onPointerDown={startResize}
        onPointerMove={moveResize}
        onPointerUp={endResize}
        onPointerCancel={endResize}
      />
      <header class="terminal-dock__head">
        <button
          type="button"
          class="terminal-dock__title"
          title={open() ? "收起终端" : "展开终端"}
          aria-expanded={open()}
          onClick={toggle}
        >
          <TerminalIcon />
          <span>终端</span>
          <span class="terminal-dock__cwd">{props.directory ?? "未选择目录"}</span>
          <ChevronIcon open={open()} />
        </button>
        <span class="terminal-dock__state" data-state={state()}>
          {stateLabel(state())}
        </span>
        <Show when={open()}>
          <div class="terminal-dock__actions">
            <button type="button" title="新终端" aria-label="新终端" onClick={() => void restart()}>
              <PlusIcon />
            </button>
            <button
              type="button"
              title="关闭终端"
              aria-label="关闭终端"
              onClick={() => void closeTerminal()}
            >
              <TrashIcon />
            </button>
          </div>
        </Show>
      </header>
      <div class="terminal-dock__body" classList={{ "is-hidden": !open() }}>
        <div class="terminal-dock__screen" ref={host} />
        <Show when={error().length > 0}>
          <div class="terminal-dock__overlay">
            <strong>终端未连接</strong>
            <p>{error()}</p>
            <button type="button" onClick={() => void restart()}>
              重试
            </button>
          </div>
        </Show>
      </div>
    </section>
  )
}
