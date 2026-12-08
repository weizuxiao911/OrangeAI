/**
 * Build a sandboxed preview document for a workspace HTML file.
 *
 * The preview runs inside an iframe with an opaque origin and a restrictive
 * CSP: inline scripts/styles may run, but the document cannot call the local
 * API, open frames, submit forms or read cookies/storage. Relative assets are
 * rewritten to the official file-read operation so image/CSS references keep
 * working without adding a server endpoint.
 */
const REMOTE = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#|\?)/i

const dirOf = (path: string): string => {
  const index = path.lastIndexOf("/")
  return index <= 0 ? "" : path.slice(0, index)
}

const normalizePath = (base: string, target: string): string => {
  const raw = target.startsWith("/") ? target.slice(1) : base.length > 0 ? `${base}/${target}` : target
  const parts: string[] = []
  for (const part of raw.split("/")) {
    if (part.length === 0 || part === ".") continue
    if (part === "..") {
      parts.pop()
      continue
    }
    parts.push(part)
  }
  return parts.join("/")
}

const encodePath = (path: string): string =>
  path.split("/").map((part) => encodeURIComponent(part)).join("/")

const isRemote = (value: string): boolean => REMOTE.test(value) || value.startsWith("data:")

const assetUrl = (path: string, directory: string): string => {
  const query = new URLSearchParams({ "location[directory]": directory })
  return `/api/fs/read/${encodePath(path)}?${query.toString()}`
}

const splitSuffix = (value: string): [string, string] => {
  const index = value.search(/[?#]/)
  return index < 0 ? [value, ""] : [value.slice(0, index), value.slice(index)]
}

const rewriteUrl = (value: string, base: string, directory: string): string | undefined => {
  const trimmed = value.trim()
  if (trimmed.length === 0 || isRemote(trimmed)) return undefined
  const [pathPart, suffix] = splitSuffix(trimmed)
  if (pathPart.length === 0) return undefined
  return `${assetUrl(normalizePath(base, pathPart), directory)}${suffix}`
}

const rewriteCss = (css: string, base: string, directory: string): string =>
  css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (match, quote: string, value: string) => {
    const next = rewriteUrl(value, base, directory)
    return next === undefined ? match : `url(${quote}${next}${quote})`
  })

const rewriteAttributes = (doc: Document, base: string, directory: string): void => {
  const targets: ReadonlyArray<readonly [string, string]> = [
    ["img[src]", "src"],
    ["source[src]", "src"],
    ["video[src]", "src"],
    ["video[poster]", "poster"],
    ["audio[src]", "src"],
  ]
  for (const [selector, attribute] of targets) {
    for (const element of doc.querySelectorAll(selector)) {
      const value = element.getAttribute(attribute)
      if (value === null) continue
      const next = rewriteUrl(value, base, directory)
      if (next !== undefined) element.setAttribute(attribute, next)
    }
  }
  for (const element of doc.querySelectorAll("[style]")) {
    const value = element.getAttribute("style")
    if (value === null) continue
    element.setAttribute("style", rewriteCss(value, base, directory))
  }
  for (const element of doc.querySelectorAll("style")) {
    element.textContent = rewriteCss(element.textContent ?? "", base, directory)
  }
}

const readText = async (path: string, directory: string): Promise<string | null> => {
  const response = await fetch(assetUrl(path, directory), {
    headers: { "x-opencode-directory": encodeURIComponent(directory) },
  }).catch(() => null)
  if (response === null || !response.ok) return null
  const length = Number(response.headers.get("content-length") ?? "0")
  if (Number.isFinite(length) && length > 512 * 1024) return null
  return response.text().catch(() => null)
}

/**
 * Inline local stylesheets and classic scripts. The CSP blocks external
 * resources, so leaving them as `src=` would silently drop styling/scripts.
 * Module imports are intentionally not resolved; inlined module scripts still
 * execute when they do not import relative files.
 */
const inlineLocalAssets = async (
  doc: Document,
  base: string,
  directory: string,
): Promise<void> => {
  let budget = 16
  for (const link of Array.from(doc.querySelectorAll('link[rel~="stylesheet"][href]'))) {
    if (budget <= 0) break
    const href = link.getAttribute("href")
    if (href === null || isRemote(href)) continue
    const cssPath = normalizePath(base, splitSuffix(href)[0] ?? "")
    const css = await readText(cssPath, directory)
    if (css === null) continue
    const style = doc.createElement("style")
    style.textContent = rewriteCss(css, dirOf(cssPath), directory)
    link.replaceWith(style)
    budget -= 1
  }
  for (const script of Array.from(doc.querySelectorAll("script[src]"))) {
    if (budget <= 0) break
    const src = script.getAttribute("src")
    if (src === null || isRemote(src)) continue
    const scriptPath = normalizePath(base, splitSuffix(src)[0] ?? "")
    const source = await readText(scriptPath, directory)
    if (source === null) continue
    const inline = doc.createElement("script")
    const type = script.getAttribute("type")
    if (type !== null) inline.setAttribute("type", type)
    inline.textContent = source
    script.replaceWith(inline)
    budget -= 1
  }
}

const CSP = [
  "default-src 'none'",
  "img-src http: https: data: blob:",
  "media-src http: https: data: blob:",
  "style-src 'unsafe-inline'",
  "script-src 'unsafe-inline'",
  "font-src data:",
  "connect-src 'none'",
  "frame-src 'none'",
  "form-action 'none'",
].join("; ")

export const buildHtmlPreview = async (
  source: string,
  filePath: string,
  directory: string,
): Promise<string> => {
  const doc = new DOMParser().parseFromString(source, "text/html")
  const base = dirOf(filePath)

  // The CSP must be present before any page resource is parsed.
  const head = doc.head
  const meta = doc.createElement("meta")
  meta.setAttribute("http-equiv", "Content-Security-Policy")
  meta.setAttribute("content", CSP)
  head.prepend(meta)

  rewriteAttributes(doc, base, directory)
  await inlineLocalAssets(doc, base, directory)

  return `<!doctype html>\n${doc.documentElement.outerHTML}`
}
