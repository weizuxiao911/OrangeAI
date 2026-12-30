/**
 * 工作区页面桥：HTML（沙箱 iframe）、JSX（应用内执行）与 MDX（应用内执行）共用同一套
 * `window.bridge` 能力——工作区文件读写 + 调起当前对话 / AI 运行。
 *
 * HTML 页面由 previewBridgeScript 注入的代理脚本通过 postMessage 转发到
 * FileWorkbench；JSX / MDX 页面直接使用本文件安装在 window 上的对象。
 */

export interface WorkspaceFileEntry {
  readonly name: string
  readonly path: string
  readonly type: "file" | "directory"
}

export interface PageBridgeHost {
  readonly readFile: (path: string) => Promise<string>
  readonly writeFile: (path: string, content: string) => Promise<void>
  readonly listDir: (path?: string) => Promise<readonly WorkspaceFileEntry[]>
  readonly prompt: (text: string) => void | Promise<void>
  readonly ask: (text: string, options?: unknown) => Promise<string>
  readonly openFile?: ((path: string) => void | Promise<void>) | undefined
}

export interface PageBridgeApi {
  readonly version: 1
  readonly fs: {
    readonly read: (path: string) => Promise<string>
    readonly write: (path: string, content: string) => Promise<void>
    readonly list: (path?: string) => Promise<readonly WorkspaceFileEntry[]>
    readonly readFile: (path: string) => Promise<string>
    readonly writeFile: (path: string, content: string) => Promise<void>
    readonly listDir: (path?: string) => Promise<readonly WorkspaceFileEntry[]>
  }
  readonly readFile: (path: string) => Promise<string>
  readonly writeFile: (path: string, content: string) => Promise<void>
  readonly listDir: (path?: string) => Promise<readonly WorkspaceFileEntry[]>
  readonly read: (path: string) => Promise<string>
  readonly write: (path: string, content: string) => Promise<void>
  readonly list: (path?: string) => Promise<readonly WorkspaceFileEntry[]>
  readonly prompt: (text: string) => Promise<void>
  readonly ask: (text: string, options?: unknown) => Promise<string>
  readonly runAI: (text: string, options?: unknown) => Promise<string>
  readonly ai: {
    readonly prompt: (text: string) => Promise<void>
    readonly ask: (text: string, options?: unknown) => Promise<string>
    readonly run: (text: string, options?: unknown) => Promise<string>
  }
  readonly openFile?: ((path: string) => Promise<void>) | undefined
}

interface BridgeWindow extends Window {
  bridge?: PageBridgeApi | undefined
}

const asText = (value: unknown): string =>
  typeof value === "string" ? value : value === undefined || value === null ? "" : String(value)

export const installPageBridge = (host: PageBridgeHost): (() => void) => {
  const readFile = (path: string): Promise<string> => host.readFile(asText(path))
  const writeFile = (path: string, content: string): Promise<void> =>
    host.writeFile(asText(path), asText(content))
  const listDir = (path?: string): Promise<readonly WorkspaceFileEntry[]> =>
    host.listDir(path === undefined ? "" : asText(path))
  const prompt = (text: string): Promise<void> => {
    const result = host.prompt(asText(text))
    return result === undefined ? Promise.resolve() : Promise.resolve(result)
  }
  const ask = (text: string, options?: unknown): Promise<string> =>
    host.ask(asText(text), options)
  const openFile = host.openFile
    ? (path: string): Promise<void> => {
        const result = host.openFile?.(asText(path))
        return result === undefined ? Promise.resolve() : Promise.resolve(result)
      }
    : undefined

  const fs = {
    read: readFile,
    write: writeFile,
    list: listDir,
    readFile,
    writeFile,
    listDir,
  }
  const ai = { prompt, ask, run: ask }
  const api: PageBridgeApi = {
    version: 1,
    fs,
    ai,
    readFile,
    writeFile,
    listDir,
    read: readFile,
    write: writeFile,
    list: listDir,
    prompt,
    ask,
    runAI: ask,
    ...(openFile ? { openFile } : {}),
  }

  const target = window as BridgeWindow
  const previous = target.bridge
  target.bridge = api
  return () => {
    if (target.bridge === api) target.bridge = previous
  }
}
