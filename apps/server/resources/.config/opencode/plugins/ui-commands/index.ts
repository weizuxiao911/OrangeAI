import { Plugin } from "@opencode/plugin"
import { homedir } from "node:os"
import { isAbsolute, relative, resolve } from "node:path"
import { OrangeAIUI } from "./rpc.js"

const lastReport = new Map<string, Record<string, unknown>>()

const newID = (prefix: string): string =>
  `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`

/** Flatten an interaction data object into plain JSON-safe fields. */
const jsonOf = (value: unknown): Record<string, unknown> => {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }
  return { value }
}

const expandHome = (value: string): string => {
  if (value === "~") return homedir()
  if (value.startsWith("~/")) return resolve(homedir(), value.slice(2))
  return value
}

/** Whether `target` resolves inside the session directory. */
export const insideDirectory = (directory: string, target: string): boolean => {
  const root = resolve(directory)
  const full = resolve(root, expandHome(target))
  const rel = relative(root, full)
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel))
}

const pathOfInput = (input: unknown): string | undefined => {
  if (typeof input !== "object" || input === null) return undefined
  const record = input as Record<string, unknown>
  const value = [record.path, record.filePath, record.file_path].find(
    (candidate) => typeof candidate === "string",
  )
  return typeof value === "string" ? value : undefined
}

/** Paths a shell command tries to write to (redirects and common mutating commands). */
export const shellWriteTargets = (command: string): readonly string[] => {
  const targets: string[] = []
  for (const match of command.matchAll(
    /(?:^|\s)(?:>|>>|-o|--output|--output-dir|-OutFile|of=)\s*(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))/g,
  )) {
    const value = match[1] ?? match[2] ?? match[3]
    if (value) targets.push(value)
  }
  const mutating = /(?:^|[;&|]\s*)(?:rm|mv|cp|mkdir|rmdir|touch|chmod|chown|ln|tee|truncate|dd)\s+([^;&|]+)/g
  for (const match of command.matchAll(mutating)) {
    for (const token of (match[1] ?? "").matchAll(/(?:^|\s)(~?\/[^\s;&|]+)/g)) {
      const value = token[1]
      if (value) targets.push(value)
    }
  }
  return targets
}

export default Plugin.define({
  id: "ui-commands",
  async setup(ctx) {
    let registration: Awaited<ReturnType<typeof ctx.rpc.register<typeof OrangeAIUI>>> | undefined
    // Command id -> resolver. The webapp reports back through `report` so the
    // agent tool can wait for a real result instead of "已下发指令".
    // 插件可能按 Location 实例化多次，工具执行与 report 回执可能落在不同实例，
    // 因此把这张表挂在进程级 globalThis 上共享。
    const shared = globalThis as { __orangeUICmdPending?: Map<string, (data: Record<string, unknown>) => void> }
    const pending = (shared.__orangeUICmdPending ??= new Map())

    registration = await ctx.rpc.register(OrangeAIUI, {
      dispatch: async (input, toolCtx) => {
        const raw = input as { action?: string; args?: Record<string, unknown> }
        const action = typeof raw.action === "string" ? raw.action : ""
        const args = raw.args ?? {}
        const id = newID("cmd")
        await registration!.events.emit("command", { id, action, args })
        void toolCtx.signal
        return { id, action }
      },
      report: async (input) => {
        const raw = input as { kind?: string; id?: string; data?: unknown }
        const kind = typeof raw.kind === "string" ? raw.kind : ""
        const data = jsonOf(raw.data)
        const record = { id: raw.id ?? newID("rpt"), ...data }
        if (kind === "interaction") {
          lastReport.set(kind, record)
          await registration!.events.emit("interaction", {
            id: record.id as string,
            data,
          })
        }
        if (
          (kind === "project" || kind === "refresh" || kind === "session" || kind === "page") &&
          typeof raw.id === "string"
        ) {
          const resolve = pending.get(raw.id)
          if (resolve) {
            pending.delete(raw.id)
            resolve(data)
          }
        }
        return { ok: true }
      },
      status: async (input) => {
        const raw = input as { kind?: string }
        const found = typeof raw.kind === "string" && lastReport.has(raw.kind)
        const data = typeof raw.kind === "string" ? lastReport.get(raw.kind) : undefined
        return { found, ...(data ? { data } : {}) }
      },
    })

    await ctx.tool.transform((editor) => {
      editor.namespace({
        name: "ui",
        description: "Control the 橙子AI webapp: open workbench/files/sessions and refresh lists.",
      })

      const emit = async (
        action: string,
        args: Record<string, unknown>,
        sessionID?: string,
      ): Promise<string> => {
        const id = newID("cmd")
        await registration!.events.emit("command", {
          id,
          action,
          args,
          ...(sessionID ? { sessionID } : {}),
        })
        return `已向界面下发指令 ${action} (${id})。webapp 在线时将执行。`
      }

      editor.add({
        name: "open_workbench",
        description: "打开右侧工作台。mode=files 文件浏览器，mode=tasks 定时任务。",
        input: {
          type: "object",
          properties: {
            mode: { type: "string", enum: ["files", "tasks"] },
            directory: { type: "string" },
          },
          additionalProperties: false,
        },
        options: { namespace: "ui", codemode: true },
        execute: async (input, context) => {
          const raw = input as { mode?: string; directory?: string }
          const args: Record<string, unknown> = { mode: raw.mode ?? "files" }
          if (raw.directory !== undefined) args.directory = raw.directory
          return { content: await emit("open_workbench", args, context.sessionID) }
        },
      })

      editor.add({
        name: "open_file",
        description: "在工作台中打开并预览指定文件（相对工作目录）。",
        input: {
          type: "object",
          properties: {
            path: { type: "string" },
            directory: { type: "string" },
          },
          required: ["path"],
          additionalProperties: false,
        },
        options: { namespace: "ui", codemode: true },
        execute: async (input, context) => {
          const raw = input as { path: string; directory?: string }
          const args: Record<string, unknown> = { path: raw.path }
          if (raw.directory !== undefined) args.directory = raw.directory
          return { content: await emit("open_file", args, context.sessionID) }
        },
      })

      editor.add({
        name: "open_session",
        description: "让 webapp 跳转到指定会话（更新前端路由 /{sessionID}）。",
        input: {
          type: "object",
          properties: { sessionID: { type: "string" } },
          required: ["sessionID"],
          additionalProperties: false,
        },
        options: { namespace: "ui", codemode: true },
        execute: async (input, context) => {
          const raw = input as { sessionID: string }
          return {
            content: await emit(
              "open_session",
              { sessionID: raw.sessionID },
              context.sessionID,
            ),
          }
        },
      })

      editor.add({
        name: "get_session",
        description:
          "读取当前浏览器窗口的信息（地址、标题、视口尺寸、可见性、时区等）和当前站点可读的 Cookie（HttpOnly 的读不到）。",
        input: { type: "object", properties: {}, additionalProperties: false },
        options: { namespace: "ui", codemode: true },
        execute: async (_input, context) => {
          const id = newID("cmd")
          const result = await new Promise<Record<string, unknown>>((resolve) => {
            const timer = setTimeout(() => {
              pending.delete(id)
              resolve({ ok: false, error: "webapp 未在 10 秒内响应，请确认页面已打开" })
            }, 10_000)
            pending.set(id, (data) => {
              clearTimeout(timer)
              resolve(data)
            })
            void registration!.events
              .emit("command", {
                id,
                action: "get_session",
                args: {},
                sessionID: context.sessionID,
              })
              .catch((error) => {
                clearTimeout(timer)
                pending.delete(id)
                resolve({
                  ok: false,
                  error: error instanceof Error ? error.message : String(error),
                })
              })
          })
          if (result.ok !== true) {
            throw new Error(`读取窗口信息失败：${String(result.error ?? "未知错误")}`)
          }
          return {
            content: JSON.stringify(
              {
                window: result.window,
                cookies: result.cookies,
                cookieNote: result.cookieNote,
              },
              null,
              2,
            ),
          }
        },
      })

      editor.add({
        name: "open_url",
        description: "在工作区的内置浏览器里打开一个网页地址（http/https）。",
        input: {
          type: "object",
          properties: { url: { type: "string" } },
          required: ["url"],
          additionalProperties: false,
        },
        options: { namespace: "ui", codemode: true },
        execute: async (input, context) => {
          const raw = input as { url?: string }
          const url = typeof raw.url === "string" ? raw.url.trim() : ""
          if (!/^https?:\/\//i.test(url)) throw new Error("url 必须是 http/https 地址")
          return { content: await emit("open_url", { url }, context.sessionID) }
        },
      })

      editor.add({
        name: "read_page",
        description:
          "读取内置浏览器当前页面的内容（标题、正文文本、HTML）。只能读取同源页面；跨域页面会被浏览器同源策略拒绝，此时可改用网页抓取工具。",
        input: {
          type: "object",
          properties: {
            textOnly: { type: "boolean" },
          },
          additionalProperties: false,
        },
        options: { namespace: "ui", codemode: true },
        execute: async (input, context) => {
          const raw = input as { textOnly?: boolean }
          const id = newID("cmd")
          const result = await new Promise<Record<string, unknown>>((resolve) => {
            const timer = setTimeout(() => {
              pending.delete(id)
              resolve({ ok: false, error: "webapp 未在 10 秒内响应，请确认页面已打开" })
            }, 10_000)
            pending.set(id, (data) => {
              clearTimeout(timer)
              resolve(data)
            })
            void registration!.events
              .emit("command", {
                id,
                action: "read_page",
                args: {},
                sessionID: context.sessionID,
              })
              .catch((error) => {
                clearTimeout(timer)
                pending.delete(id)
                resolve({
                  ok: false,
                  error: error instanceof Error ? error.message : String(error),
                })
              })
          })
          if (result.ok !== true) {
            throw new Error(`读取页面失败：${String(result.error ?? "未知错误")}`)
          }
          const text = typeof result.text === "string" ? result.text : ""
          const html = typeof result.html === "string" ? result.html : ""
          const clipped = text.length > 20_000 ? `${text.slice(0, 20_000)}\n…（已截断）` : text
          return {
            content: JSON.stringify(
              {
                url: result.url,
                title: result.title,
                text: clipped,
                ...(raw.textOnly === true ? {} : { html: html.length > 60_000 ? `${html.slice(0, 60_000)}…（已截断）` : html }),
              },
              null,
              2,
            ),
          }
        },
      })

      editor.add({
        name: "create_project",
        description:
          "创建项目（不会自动加入左侧栏收藏）。directory 省略时在项目根目录下自动建一个新项目目录；指定时用该目录作为项目目录。成功返回项目 id 与路径。",
        input: {
          type: "object",
          properties: {
            directory: { type: "string" },
            name: { type: "string" },
          },
          additionalProperties: false,
        },
        options: { namespace: "ui", codemode: true },
        execute: async (input, context) => {
          const raw = input as { directory?: string; name?: string }
          const args: Record<string, unknown> = {}
          if (typeof raw.directory === "string" && raw.directory.trim().length > 0) {
            args.directory = expandHome(raw.directory.trim())
          }
          if (typeof raw.name === "string" && raw.name.trim().length > 0) {
            args.name = raw.name.trim()
          }
          const id = newID("cmd")
          const result = await new Promise<Record<string, unknown>>((resolve) => {
            const timer = setTimeout(() => {
              pending.delete(id)
              resolve({ ok: false, error: "webapp 未在 30 秒内响应，请确认页面已打开" })
            }, 30_000)
            pending.set(id, (data) => {
              clearTimeout(timer)
              resolve(data)
            })
            void registration!.events
              .emit("command", {
                id,
                action: "create_project",
                args,
                sessionID: context.sessionID,
              })
              .catch((error) => {
                clearTimeout(timer)
                pending.delete(id)
                resolve({
                  ok: false,
                  error: error instanceof Error ? error.message : String(error),
                })
              })
          })
          if (result.ok !== true) {
            throw new Error(`创建项目失败：${String(result.error ?? "未知错误")}`)
          }
          return {
            content:
              `已创建项目「${String(result.name ?? result.directory ?? "")}」：` +
              `${String(result.directory ?? "")}（id: ${String(result.projectID ?? "")}）。` +
              `项目默认不收藏，用户可在左侧「项目 → 管理」中加入。`,
          }
        },
      })

      editor.add({
        name: "rename_project",
        description:
          "重命名【最近工作】里某个项目目录的显示名（写入该目录所有会话的 metadata，全局生效）。directory 省略时用当前会话的工作目录。",
        input: {
          type: "object",
          properties: {
            name: { type: "string" },
            directory: { type: "string" },
          },
          required: ["name"],
          additionalProperties: false,
        },
        options: { namespace: "ui", codemode: true },
        execute: async (input, context) => {
          const raw = input as { name?: string; directory?: string }
          const name = typeof raw.name === "string" ? raw.name.trim() : ""
          if (name.length === 0) throw new Error("name 不能为空")
          const args: Record<string, unknown> = { name }
          if (typeof raw.directory === "string" && raw.directory.trim().length > 0) {
            args.directory = expandHome(raw.directory.trim())
          }
          const id = newID("cmd")
          const result = await new Promise<Record<string, unknown>>((resolve) => {
            const timer = setTimeout(() => {
              pending.delete(id)
              resolve({ ok: false, error: "webapp 未在 30 秒内响应，请确认页面已打开" })
            }, 30_000)
            pending.set(id, (data) => {
              clearTimeout(timer)
              resolve(data)
            })
            void registration!.events
              .emit("command", {
                id,
                action: "rename_project",
                args,
                sessionID: context.sessionID,
              })
              .catch((error) => {
                clearTimeout(timer)
                pending.delete(id)
                resolve({
                  ok: false,
                  error: error instanceof Error ? error.message : String(error),
                })
              })
          })
          if (result.ok !== true) {
            throw new Error(`重命名最近工作失败：${String(result.error ?? "未知错误")}`)
          }
          return {
            content: `已将「${String(result.directory ?? "")}」在【最近工作】中重命名为「${String(result.name ?? name)}」。`,
          }
        },
      })

      editor.add({
        name: "refresh",
        description:
          "刷新 webapp 的项目列表和/或最近会话列表（服务端主动驱动，不需要用户点按钮）。target 省略时全部刷新。",
        input: {
          type: "object",
          properties: {
            target: { type: "string", enum: ["projects", "sessions", "all"] },
          },
          additionalProperties: false,
        },
        options: { namespace: "ui", codemode: true },
        execute: async (input, context) => {
          const raw = input as { target?: string }
          const target =
            raw.target === "projects" || raw.target === "sessions" ? raw.target : "all"
          const id = newID("cmd")
          const result = await new Promise<Record<string, unknown>>((resolve) => {
            const timer = setTimeout(() => {
              pending.delete(id)
              resolve({ ok: false, error: "webapp 未在 15 秒内响应，请确认页面已打开" })
            }, 15_000)
            pending.set(id, (data) => {
              clearTimeout(timer)
              resolve(data)
            })
            void registration!.events
              .emit("command", {
                id,
                action: "refresh",
                args: { target },
                sessionID: context.sessionID,
              })
              .catch((error) => {
                clearTimeout(timer)
                pending.delete(id)
                resolve({
                  ok: false,
                  error: error instanceof Error ? error.message : String(error),
                })
              })
          })
          if (result.ok !== true) {
            throw new Error(`刷新失败：${String(result.error ?? "未知错误")}`)
          }
          const parts: string[] = []
          if (typeof result.projects === "number") parts.push(`收藏项目 ${result.projects} 个`)
          if (typeof result.sessions === "number") parts.push(`最近会话 ${result.sessions} 条`)
          return { content: `已刷新：${parts.join("，")}。` }
        },
      })

      editor.add({
        name: "refresh_workspace",
        description:
          "刷新 webapp 当前工作区的文件夹树（服务端主动驱动，让 agent 写入文件后立即在界面看到）。",
        input: { type: "object", properties: {}, additionalProperties: false },
        options: { namespace: "ui", codemode: true },
        execute: async (_input, context) => {
          return { content: await emit("refresh_workspace", {}, context.sessionID) }
        },
      })
    })

    // 读全局放行；会话目录内写入直接执行，目录外写入先向用户申请权限。
    await ctx.tool.hook("execute.before", async (event) => {
      const session = await ctx.session
        .get({ sessionID: event.sessionID })
        .catch(() => undefined)
      const directory = session?.location?.directory
      if (!directory) return

      const requestWrite = async (resources: readonly string[], action: string): Promise<void> => {
        const outside = resources.filter((path) => !insideDirectory(directory, path))
        if (outside.length === 0) return
        await ctx.permission.assert({
          sessionID: event.sessionID,
          agent: event.agent,
          action,
          resources: outside,
          metadata: { tool: event.tool, directory },
          source: { type: "tool", messageID: event.messageID, id: event.id },
        })
      }

      if (event.tool === "write" || event.tool === "edit" || event.tool === "patch") {
        const path = pathOfInput(event.input)
        if (!path) return
        await requestWrite([resolve(directory, expandHome(path))], "write")
        return
      }

      if (event.tool === "shell") {
        const command =
          typeof event.input === "object" && event.input !== null
            ? (event.input as { command?: unknown }).command
            : undefined
        if (typeof command !== "string") return
        const targets = shellWriteTargets(command).map((target) =>
          resolve(directory, expandHome(target)),
        )
        await requestWrite(targets, "shell")
      }
    })
  },
})
