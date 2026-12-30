/**
 * 工作区 JSX / TSX 执行器。
 *
 * 浏览器内用 TypeScript 编译器把 JSX 转成 `__solidJsx(...)` 调用（动态表达式包成
 * getter，配合 solid-js/h 运行时保持响应式），再把源码编成 CommonJS 执行。
 * 支持本地相对模块、JSON、CSS 与图片 / 媒体资源；组件可直接使用 `window.bridge`。
 */
import type { Component, JSX } from "solid-js"
import type * as TS from "typescript"

export interface LoadedJsxPreview {
  readonly component: Component
  readonly dispose: () => void
}

export interface JsxPreviewOptions {
  readonly source: string
  readonly fileName: string
  readonly directory: string
}

type TypeScriptModule = typeof import("typescript")
type RequireFunction = (specifier: string) => unknown

let typescriptPromise: Promise<TypeScriptModule> | undefined

const loadTypeScript = (): Promise<TypeScriptModule> => {
  typescriptPromise ??= import("typescript").then((module) => {
    const record = module as unknown as { default?: TypeScriptModule }
    return record.default ?? (module as unknown as TypeScriptModule)
  })
  return typescriptPromise
}

const encodePath = (path: string): string =>
  path.split("/").map((part) => encodeURIComponent(part)).join("/")

const extensionOf = (path: string): string => {
  const name = path.split("/").pop() ?? ""
  const dot = name.lastIndexOf(".")
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ""
}

const directoryOf = (path: string): string => {
  const slash = path.lastIndexOf("/")
  return slash < 0 ? "" : path.slice(0, slash)
}

const normalizeKey = (path: string): string => {
  const parts = path.replace(/\\/g, "/").split("/").filter((part) => part.length > 0 && part !== ".")
  const output: string[] = []
  for (const part of parts) {
    if (part === "..") {
      if (output.length === 0) throw new Error("模块路径不能越出工作区")
      output.pop()
      continue
    }
    output.push(part)
  }
  if (output.length === 0) throw new Error("模块路径为空")
  return output.join("/")
}

const ASSET_MIME: Readonly<Record<string, string>> = {
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  bmp: "image/bmp",
  ico: "image/x-icon",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  flac: "audio/flac",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  pdf: "application/pdf",
}

const KNOWN_EXTENSIONS = new Set([
  "js", "jsx", "ts", "tsx", "mjs", "cjs", "json", "css",
  ...Object.keys(ASSET_MIME),
])

const BUILTIN_LOADERS: Readonly<Record<string, () => Promise<unknown>>> = {
  "solid-js": () => import("solid-js"),
  "solid-js/web": () => import("solid-js/web"),
  "solid-js/store": () => import("solid-js/store"),
  "solid-js/h": () => import("solid-js/h"),
  "solid-js/h/jsx-runtime": () => import("solid-js/h/jsx-runtime"),
  "solid-js/h/jsx-dev-runtime": () => import("solid-js/h/jsx-runtime"),
}

const SOLID_HELPERS = String.raw`const { batch, createComponent, createContext, createEffect, createMemo, createRenderEffect, createRoot, createSignal, For, Index, Match, onCleanup, onMount, Show, Switch, useContext, untrack } = require("solid-js");
const { Dynamic, Portal, SVGElements, spread } = require("solid-js/web");
const { createStore, produce, unwrap } = require("solid-js/store");
function __solidFragment(props) {
  return props ? props.children : undefined;
}
function __solidJsx(type, inputProps) {
  const props = inputProps || {};
  if (type === __solidFragment) return __solidFragment(props);
  if (typeof type === "function") {
    const componentProps = {};
    for (const key in props) {
      const value = props[key];
      if (typeof value === "function" && value.length === 0 && key !== "ref") {
        Object.defineProperty(componentProps, key, { enumerable: true, get: value });
      } else {
        componentProps[key] = value;
      }
    }
    return createComponent(type, componentProps);
  }
  if (typeof type !== "string") throw new Error("无效的 JSX 标签：" + String(type));
  const svg = SVGElements.has(type);
  const element = svg
    ? document.createElementNS("http://www.w3.org/2000/svg", type)
    : document.createElement(type);
  const prepared = {};
  for (const key in props) {
    const value = props[key];
    if (key === "children") {
      prepared.children = value;
    } else if (key !== "ref" && key.slice(0, 2) !== "on" && typeof value === "function") {
      Object.defineProperty(prepared, key, { enumerable: true, get: value });
    } else {
      prepared[key] = value;
    }
  }
  spread(element, prepared, svg, false);
  return element;
}`

interface ModuleRecord {
  exports: Record<string, unknown>
}

const REQUIRE_RE = /\brequire\(\s*["']([^"']+)["']\s*\)/g

const collectRequires = (code: string): readonly string[] => {
  const result: string[] = []
  REQUIRE_RE.lastIndex = 0
  for (const match of code.matchAll(REQUIRE_RE)) {
    const specifier = match[1]
    if (specifier) result.push(specifier)
  }
  return result
}

/** 把 JSX 树转成 `__solidJsx(tag, props)`，动态表达式用 getter 包起来保持响应式。 */
const transformJsx = (ts: TypeScriptModule, source: string, fileName: string): string => {
  const sourceFile = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const result = ts.transform(sourceFile, [
    (context) => {
      const factory = context.factory
      const thunk = (expression: TS.Expression): TS.Expression =>
        factory.createArrowFunction(
          undefined,
          undefined,
          [],
          undefined,
          factory.createToken(ts.SyntaxKind.EqualsGreaterThanToken),
          expression,
        )
      const staticValue = (expression: TS.Expression): boolean =>
        ts.isStringLiteral(expression) ||
        ts.isNoSubstitutionTemplateLiteral(expression) ||
        ts.isNumericLiteral(expression) ||
        expression.kind === ts.SyntaxKind.TrueKeyword ||
        expression.kind === ts.SyntaxKind.FalseKeyword ||
        expression.kind === ts.SyntaxKind.NullKeyword ||
        (ts.isIdentifier(expression) && expression.text === "undefined")
      const normalizeText = (text: string): string => {
        if (!text.includes("\n")) return text.replace(/\t/g, " ")
        return text
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter((line) => line.length > 0)
          .join(" ")
      }
      const attributeName = (name: TS.JsxAttributeName): string =>
        ts.isIdentifier(name) ? name.text : `${name.namespace.text}:${name.name.text}`
      const isJsxNode = (node: TS.Node): boolean =>
        ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)
      const tagExpression = (tag: TS.JsxTagNameExpression): TS.Expression => {
        if (ts.isIdentifier(tag)) {
          return /^[a-z]/.test(tag.text)
            ? factory.createStringLiteral(tag.text)
            : factory.createIdentifier(tag.text)
        }
        if (ts.isJsxNamespacedName(tag)) {
          return factory.createStringLiteral(`${tag.namespace.text}:${tag.name.text}`)
        }
        return ts.visitNode(tag as unknown as TS.Expression, visit) as TS.Expression
      }

      const buildElement = (
        tag: TS.JsxTagNameExpression | TS.Identifier,
        attributes: TS.JsxAttributes | undefined,
        children: readonly TS.JsxChild[] | undefined,
      ): TS.CallExpression => {
        const properties: TS.ObjectLiteralElementLike[] = []
        if (attributes) {
          for (const attribute of attributes.properties) {
            if (ts.isJsxSpreadAttribute(attribute)) {
              const expression = ts.visitNode(attribute.expression, visit) as TS.Expression
              properties.push(factory.createSpreadAssignment(expression))
              continue
            }
            const name = attributeName(attribute.name)
            const initializer = attribute.initializer
            let value: TS.Expression
            if (!initializer) {
              value = factory.createTrue()
            } else if (ts.isStringLiteral(initializer)) {
              value = initializer
            } else if (ts.isJsxExpression(initializer)) {
              if (!initializer.expression) continue
              const expression = ts.visitNode(initializer.expression, visit) as TS.Expression
              value =
                name === "ref" ||
                name === "key" ||
                name.startsWith("on") ||
                staticValue(expression) ||
                ts.isArrowFunction(expression) ||
                ts.isFunctionExpression(expression)
                  ? expression
                  : thunk(expression)
            } else {
              value = ts.visitNode(initializer, visit) as TS.Expression
            }
            properties.push(factory.createPropertyAssignment(factory.createStringLiteral(name), value))
          }
        }
        const builtChildren: TS.Expression[] = []
        for (const child of children ?? []) {
          if (ts.isJsxText(child)) {
            const text = normalizeText(child.text)
            if (text.length > 0) builtChildren.push(factory.createStringLiteral(text))
            continue
          }
          if (ts.isJsxExpression(child)) {
            const expression = child.expression
            if (!expression) continue
            const jsx = isJsxNode(expression)
            const transformed = ts.visitNode(expression, visit) as TS.Expression
            builtChildren.push(
              jsx ||
                staticValue(transformed) ||
                ts.isArrowFunction(transformed) ||
                ts.isFunctionExpression(transformed)
                ? transformed
                : thunk(transformed),
            )
            continue
          }
          const transformed = ts.visitNode(child, visit) as TS.Expression | undefined
          if (transformed) builtChildren.push(transformed)
        }
        if (builtChildren.length === 1) {
          properties.push(factory.createPropertyAssignment(factory.createIdentifier("children"), builtChildren[0]!))
        } else if (builtChildren.length > 1) {
          properties.push(
            factory.createPropertyAssignment(
              factory.createIdentifier("children"),
              factory.createArrayLiteralExpression(builtChildren, false),
            ),
          )
        }
        return factory.createCallExpression(factory.createIdentifier("__solidJsx"), undefined, [
          tagExpression(tag),
          factory.createObjectLiteralExpression(properties, false),
        ])
      }

      const visit: TS.Visitor = (node) => {
        if (ts.isJsxElement(node)) {
          return buildElement(
            node.openingElement.tagName,
            node.openingElement.attributes,
            node.children,
          )
        }
        if (ts.isJsxSelfClosingElement(node)) {
          return buildElement(node.tagName, node.attributes, undefined)
        }
        if (ts.isJsxFragment(node)) {
          return buildElement(factory.createIdentifier("__solidFragment"), undefined, node.children)
        }
        return ts.visitEachChild(node, visit, context)
      }

      return (root) => ts.visitNode(root, visit) as TS.SourceFile
    },
  ])
  const transformed = result.transformed[0] ?? sourceFile
  const printer = ts.createPrinter({ newLine: ts.NewLineKind.LineFeed })
  const printed = printer.printFile(transformed)
  result.dispose()
  return printed
}

const compileModule = async (source: string, fileName: string): Promise<string> => {
  const ts = await loadTypeScript()
  const printed = transformJsx(ts, source, fileName)
  const compiled = ts.transpileModule(printed, {
    fileName,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      jsx: ts.JsxEmit.Preserve,
      esModuleInterop: true,
      allowJs: true,
      isolatedModules: true,
      sourceMap: false,
    },
  }).outputText
  return `${SOLID_HELPERS}\n${compiled}\n//# sourceURL=orangeai-jsx:${encodeURIComponent(fileName)}`
}

class JsxModuleLoader {
  private readonly modules = new Map<string, ModuleRecord>()
  private readonly loading = new Map<string, Promise<ModuleRecord>>()
  private readonly builtins = new Map<string, Promise<Record<string, unknown>>>()
  private readonly styles: HTMLStyleElement[] = []
  private readonly objectUrls: string[] = []

  constructor(private readonly directory: string) {}

  dispose(): void {
    for (const style of this.styles) style.remove()
    this.styles.length = 0
    for (const url of this.objectUrls) URL.revokeObjectURL(url)
    this.objectUrls.length = 0
  }

  private async readText(path: string): Promise<string | null> {
    const response = await fetch(`/api/fs/read/${encodePath(path)}`, {
      headers: { "x-opencode-directory": encodeURIComponent(this.directory) },
    })
    if (response.status === 404) return null
    if (!response.ok) throw new Error(`读取 ${path} 失败：HTTP ${response.status}`)
    return response.text()
  }

  private async loadAssetUrl(path: string): Promise<string> {
    const response = await fetch(`/api/fs/read/${encodePath(path)}`, {
      headers: { "x-opencode-directory": encodeURIComponent(this.directory) },
    })
    if (!response.ok) throw new Error(`读取资源 ${path} 失败：HTTP ${response.status}`)
    const mime = ASSET_MIME[extensionOf(path)]
    const blob = await response.blob()
    const typed = mime && blob.type !== mime ? new Blob([blob], { type: mime }) : blob
    const url = URL.createObjectURL(typed)
    this.objectUrls.push(url)
    return url
  }

  private async loadBuiltin(specifier: string): Promise<Record<string, unknown> | undefined> {
    const loader = BUILTIN_LOADERS[specifier]
    if (!loader) return undefined
    let pending = this.builtins.get(specifier)
    if (!pending) {
      pending = loader().then((module) => ({
        __esModule: true,
        ...(module as Record<string, unknown>),
      }))
      this.builtins.set(specifier, pending)
    }
    return await pending
  }

  private async resolveLocal(
    fromKey: string,
    specifier: string,
  ): Promise<{ readonly key: string; readonly text?: string }> {
    const base = directoryOf(fromKey)
    const raw = specifier.startsWith("/")
      ? specifier.slice(1)
      : base.length > 0
        ? `${base}/${specifier}`
        : specifier
    const key = normalizeKey(raw)
    const extension = extensionOf(key)
    if (extension.length > 0 && KNOWN_EXTENSIONS.has(extension)) return { key }
    const candidates = [
      key,
      `${key}.jsx`,
      `${key}.tsx`,
      `${key}.js`,
      `${key}.ts`,
      `${key}.json`,
      `${key}/index.jsx`,
      `${key}/index.tsx`,
      `${key}/index.js`,
      `${key}/index.ts`,
    ]
    for (const candidate of candidates) {
      const text = await this.readText(candidate)
      if (text !== null) return { key: candidate, text }
    }
    throw new Error(`找不到模块：${specifier}`)
  }

  async load(keyInput: string, sourceOverride?: string): Promise<ModuleRecord> {
    const key = normalizeKey(keyInput)
    const existing = this.modules.get(key)
    if (existing) return existing
    const inflight = this.loading.get(key)
    if (inflight) return await inflight
    const record: ModuleRecord = { exports: { __esModule: true } }
    this.modules.set(key, record)
    const pending = (async (): Promise<ModuleRecord> => {
      const extension = extensionOf(key)
      if (extension === "css") {
        const css = sourceOverride ?? (await this.readText(key))
        if (css === null) throw new Error(`找不到样式文件：${key}`)
        const style = document.createElement("style")
        style.dataset.bridgeJsx = key
        style.textContent = css
        document.head.appendChild(style)
        this.styles.push(style)
        record.exports = { __esModule: true }
        return record
      }
      if (extension === "json") {
        const source = sourceOverride ?? (await this.readText(key))
        if (source === null) throw new Error(`找不到 JSON 文件：${key}`)
        record.exports = { __esModule: true, default: JSON.parse(source) as unknown }
        return record
      }
      if (ASSET_MIME[extension] !== undefined) {
        const url = await this.loadAssetUrl(key)
        record.exports = { __esModule: true, default: url }
        return record
      }
      const source = sourceOverride ?? (await this.readText(key))
      if (source === null) throw new Error(`找不到文件：${key}`)
      const code = await compileModule(source, key)
      const dependencies = new Map<string, ModuleRecord | Record<string, unknown>>()
      for (const specifier of new Set(collectRequires(code))) {
        const builtin = await this.loadBuiltin(specifier)
        if (builtin) {
          dependencies.set(specifier, builtin)
          continue
        }
        if (specifier.startsWith(".") || specifier.startsWith("/")) {
          const resolved = await this.resolveLocal(key, specifier)
          const child = await this.load(resolved.key, resolved.text)
          dependencies.set(specifier, child)
          continue
        }
        throw new Error(`不支持的模块：${specifier}`)
      }
      const requireSync: RequireFunction = (specifier) => {
        const dependency = dependencies.get(specifier)
        if (!dependency) throw new Error(`模块未预加载：${specifier}`)
        return "exports" in dependency
          ? (dependency as ModuleRecord).exports
          : (dependency as Record<string, unknown>)
      }
      const moduleObject: { exports: unknown } = { exports: record.exports }
      const run = new Function("require", "module", "exports", code) as (
        requireFn: RequireFunction,
        module: { exports: unknown },
        exports: unknown,
      ) => void
      run(requireSync, moduleObject, moduleObject.exports)
      record.exports = moduleObject.exports as Record<string, unknown>
      return record
    })()
      .catch((error: unknown) => {
        this.modules.delete(key)
        throw error
      })
      .finally(() => {
        this.loading.delete(key)
      })
    this.loading.set(key, pending)
    return await pending
  }
}

const componentOf = (record: ModuleRecord): Component => {
  const exportsRecord = record.exports
  let candidate: unknown = exportsRecord.default
  if (candidate === undefined) candidate = exportsRecord.App
  if (candidate === undefined) candidate = exportsRecord.Component
  if (candidate === undefined && typeof exportsRecord === "function") candidate = exportsRecord
  if (
    typeof candidate === "object" &&
    candidate !== null &&
    "default" in candidate &&
    typeof (candidate as { default?: unknown }).default === "function"
  ) {
    candidate = (candidate as { default: unknown }).default
  }
  if (typeof candidate === "function") return candidate as Component
  if (typeof Node !== "undefined" && candidate instanceof Node) {
    return () => candidate as JSX.Element
  }
  throw new Error("JSX 文件未导出组件：请使用 export default function App() { ... }")
}

export const loadJsxPreview = async (options: JsxPreviewOptions): Promise<LoadedJsxPreview> => {
  const loader = new JsxModuleLoader(options.directory)
  try {
    const rootKey = normalizeKey(options.fileName)
    const record = await loader.load(rootKey, options.source)
    return { component: componentOf(record), dispose: () => loader.dispose() }
  } catch (error) {
    loader.dispose()
    throw error
  }
}
