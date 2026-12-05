import { Show, createEffect, createSignal, on, onCleanup, onMount } from "solid-js"
import { FitAddon } from "@xterm/addon-fit"
import { Terminal as XTerm } from "@xterm/xterm"
import "@xterm/xterm/css/xterm.css"
import { api } from "../../services/api"
import { currentIsDark, THEME_CHANGE_EVENT } from "../../services/theme"

export type TerminalState = "idle" | "connecting" | "connected" | "disconnected" | "exited" | "error"

const lightTermTheme = {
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
}

const darkTermTheme = {
  background: "#1d1a17",
  foreground: "#e8ded1",
  cursor: "#f08b33",
  cursorAccent: "#1d1a17",
  selectionBackground: "rgba(240, 139, 51, 0.28)",
  black: "#1d1a17",
  red: "#e0695a",
  green: "#5baf72",
  yellow: "#e0b060",
  blue: "#7aa2f7",
  magenta: "#b98bea",
  cyan: "#4fc9a4",
  white: "#e8ded1",
  brightBlack: "#847a70",
  brightRed: "#f08a7c",
  brightGreen: "#7fd095",
  brightYellow: "#f0c464",
  brightBlue: "#9dbcff",
  brightMagenta: "#caa6f2",
  brightCyan: "#6fe0c0",
  brightWhite: "#f7f1e8",
}

export interface TerminalSessionProps {
  readonly directory?: string | undefined
  readonly active: boolean
  readonly onState: (state: TerminalState) => void
}

const CONTROL = "\u0000"

const TerminalIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <rect x="3.5" y="5" width="17" height="14" rx="3" />
    <path d="m7.5 10 2.5 2-2.5 2M12.5 14h4" />
  </svg>
)

export const TerminalSession = (props: TerminalSessionProps) => {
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

  const update = (next: TerminalState): void => {
    setState(next)
    props.onState(next)
  }

  const write = (text: string): void => {
    term?.write(text)
  }

  const fit = (): void => {
    if (!props.active || host === undefined || host.clientHeight <= 0) return
    try {
      fitAddon?.fit()
    } catch {
      // Hidden terminals have no measurable viewport yet.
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
        update("connected")
        break
      case "exit":
        update("exited")
        ptyID = undefined
        currentDirectory = undefined
        write(
          `\r\n\x1b[2m[进程已退出${message.exitCode === null || message.exitCode === undefined ? "" : ` · ${message.exitCode}`}]\x1b[0m\r\n`,
        )
        break
      case "error":
        update("error")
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
      update("connected")
      requestAnimationFrame(() => {
        fit()
        sendSize()
        if (props.active) term?.focus()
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
      update("error")
      setError("无法连接本地终端服务")
    }
    ws.onclose = () => {
      if (current !== generation) return
      if (socket === ws) socket = undefined
      if (state() !== "exited" && state() !== "error") update("disconnected")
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
    update("connecting")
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
      update("error")
      setError(message)
      write(`\r\n\x1b[31m${message}\x1b[0m\r\n`)
    }
  }

  const restart = async (): Promise<void> => {
    await cleanup(true)
    term?.reset()
    setError("")
    update("idle")
    if (props.directory) void connect(props.directory)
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
      theme: currentIsDark() ? darkTermTheme : lightTermTheme,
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
      if (props.active) requestAnimationFrame(fit)
    })
    observer.observe(host)

    if (props.directory) void connect(props.directory)
    if (props.active) requestAnimationFrame(() => setTimeout(fit, 40))
  })

  createEffect(
    on(
      () => props.active,
      (active) => {
        if (!active) return
        requestAnimationFrame(() => {
          fit()
          sendSize()
          term?.focus()
        })
      },
    ),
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
    <div class="terminal-session" classList={{ "is-active": props.active }}>
      <div class="terminal-session__screen" ref={host} />
      <Show when={!props.directory}>
        <div class="terminal-session__overlay">
          <TerminalIcon />
          <strong>终端</strong>
          <p>请先选择一个工作目录。</p>
        </div>
      </Show>
      <Show when={error().length > 0}>
        <div class="terminal-session__overlay">
          <TerminalIcon />
          <strong>终端未连接</strong>
          <p>{error()}</p>
          <button type="button" onClick={() => void restart()}>
            重试
          </button>
        </div>
      </Show>
    </div>
  )
}
