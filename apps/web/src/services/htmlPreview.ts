/**
 * Build a preview document for a workspace HTML file.
 *
 * The preview iframe runs with `allow-scripts allow-same-origin` and a CSP that
 * permits inline/external scripts and styles, so prototypes execute their full
 * JavaScript (Tailwind CDN, history API, localStorage, fetch). Relative assets
 * are rewritten to the official file-read operation so local image/CSS/script
 * references keep working without adding a server endpoint.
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
  // 全量执行：允许内联与外部样式/脚本（如 Tailwind CDN）、外链字体与脚本内 fetch。
  "style-src 'unsafe-inline' http: https: data:",
  "script-src 'unsafe-inline' http: https: data:",
  "font-src data: http: https:",
  "connect-src http: https: data: blob:",
  "frame-src 'none'",
  "form-action 'none'",
].join("; ")

/**
 * 预览兜底垫片：
 * 1) 仅当浏览器拒绝访问 localStorage/sessionStorage（opaque origin 抛
 *    SecurityError）时才安装内存版实现；同源下原生可用时自动跳过。
 * 2) 包住 history.replaceState/pushState：srcdoc 文档无法改 URL，原型每次
 *    render 调用会抛 SecurityError 中断渲染导致白屏，兜底退写 location.hash。
 */
const STORAGE_SHIM = `<script>(function(){
  function memoryStorage(){
    var data={};
    return {
      get length(){return Object.keys(data).length},
      key:function(i){return Object.keys(data)[i]||null},
      getItem:function(k){return Object.prototype.hasOwnProperty.call(data,k)?String(data[k]):null},
      setItem:function(k,v){data[k]=String(v)},
      removeItem:function(k){delete data[k]},
      clear:function(){data={}}
    };
  }
  function install(name){
    try { window[name]; return; } catch(e) {}
    var store=memoryStorage();
    try { Object.defineProperty(window,name,{value:store,configurable:true}); } catch(e) {}
  }
  install('localStorage');
  install('sessionStorage');
  // srcdoc 文档无法用 replaceState 改 URL，原型每次 render 调用会抛 SecurityError
  // 中断渲染导致白屏。兜底：原生调用失败时退写 location.hash，再失败则静默。
  ['replaceState','pushState'].forEach(function(fn){
    var native = history[fn];
    if (typeof native !== 'function') return;
    try {
      history[fn] = function(state, title, url){
        try { return native.call(history, state, title, url); }
        catch(e){
          try { if (typeof url === 'string' && url.indexOf('#') >= 0) location.hash = url.slice(url.indexOf('#')); }
          catch(_) {}
          return undefined;
        }
      };
    } catch(e) {}
  });
})();<\/script>`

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
  // 兜底垫片紧随 CSP 之后、先于页面脚本注入；同源下自动跳过。
  meta.insertAdjacentHTML("afterend", STORAGE_SHIM)

  rewriteAttributes(doc, base, directory)
  await inlineLocalAssets(doc, base, directory)

  return `<!doctype html>\n${doc.documentElement.outerHTML}`
}
