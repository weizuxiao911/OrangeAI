/**
 * Build a preview document for a workspace HTML file.
 *
 * The preview iframe runs with `allow-scripts` only (opaque origin), so page
 * scripts can run their own JavaScript but cannot read the workbench origin,
 * DOM, storage or local control APIs. Local image/font/CSS/script references
 * are inlined at build time; runtime asset reads go through a whitelisted
 * `postMessage` bridge restricted to `/api/fs/read/*` for the same directory.
 * The bridge also carries picker/selection messages and `window.bridge` workspace APIs.
 */
const REMOTE = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#|\?)/i

const MAX_INLINE_ASSET_BYTES = 8 * 1024 * 1024
const MAX_INLINE_BUDGET_BYTES = 32 * 1024 * 1024
const MAX_INLINE_ASSETS = 64

interface AssetBudget {
  bytes: number
  items: number
}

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

const mimeTypeOf = (path: string): string => {
  const dot = path.lastIndexOf(".")
  const extension = dot < 0 ? "" : path.slice(dot + 1).toLowerCase()
  switch (extension) {
    case "png":
      return "image/png"
    case "jpg":
    case "jpeg":
      return "image/jpeg"
    case "gif":
      return "image/gif"
    case "webp":
      return "image/webp"
    case "svg":
      return "image/svg+xml"
    case "ico":
      return "image/x-icon"
    case "woff":
      return "font/woff"
    case "woff2":
      return "font/woff2"
    case "ttf":
      return "font/ttf"
    case "mp4":
      return "video/mp4"
    case "webm":
      return "video/webm"
    case "mp3":
      return "audio/mpeg"
    case "wav":
      return "audio/wav"
    case "json":
      return "application/json"
    case "css":
      return "text/css"
    case "js":
    case "mjs":
      return "text/javascript"
    default:
      return "application/octet-stream"
  }
}

const base64Of = (bytes: Uint8Array): string => {
  let binary = ""
  const chunk = 0x8000
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk))
  }
  return btoa(binary)
}

const readAssetBytes = async (
  path: string,
  directory: string,
  budget: AssetBudget,
): Promise<{ readonly body: Uint8Array; readonly type: string } | null> => {
  if (budget.items <= 0 || budget.bytes <= 0) return null
  const response = await fetch(assetUrl(path, directory), {
    headers: { "x-opencode-directory": encodeURIComponent(directory) },
  }).catch(() => null)
  if (response === null || !response.ok) return null
  const declared = Number(response.headers.get("content-length") ?? "0")
  if (Number.isFinite(declared) && declared > MAX_INLINE_ASSET_BYTES) return null
  const buffer = await response.arrayBuffer().catch(() => null)
  if (buffer === null) return null
  const bytes = new Uint8Array(buffer)
  if (bytes.byteLength > MAX_INLINE_ASSET_BYTES || bytes.byteLength > budget.bytes) return null
  budget.bytes -= bytes.byteLength
  budget.items -= 1
  const headerType = response.headers.get("content-type")?.split(";")[0]?.trim()
  return {
    body: bytes,
    type: headerType && headerType.length > 0 ? headerType : mimeTypeOf(path),
  }
}

const dataUrlOf = (asset: { readonly body: Uint8Array; readonly type: string }): string =>
  `data:${asset.type};base64,${base64Of(asset.body)}`

const resolveAssetUrl = async (
  value: string,
  base: string,
  directory: string,
  budget: AssetBudget,
): Promise<string | undefined> => {
  const trimmed = value.trim()
  if (trimmed.length === 0 || isRemote(trimmed)) return undefined
  const [pathPart, suffix] = splitSuffix(trimmed)
  if (pathPart.length === 0) return undefined
  const path = normalizePath(base, pathPart)
  const asset = await readAssetBytes(path, directory, budget)
  if (asset !== null) return dataUrlOf(asset)
  return `${assetUrl(path, directory)}${suffix}`
}

const inlineCss = async (
  css: string,
  base: string,
  directory: string,
  budget: AssetBudget,
): Promise<string> => {
  const pattern = /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi
  const matches = [...css.matchAll(pattern)]
  if (matches.length === 0) return css
  let output = ""
  let cursor = 0
  for (const match of matches) {
    const index = match.index ?? 0
    output += css.slice(cursor, index)
    const quote = match[1] ?? ""
    const value = match[2] ?? ""
    const next = await resolveAssetUrl(value, base, directory, budget)
    output += next === undefined ? match[0] : `url(${quote}${next}${quote})`
    cursor = index + match[0].length
  }
  return output + css.slice(cursor)
}

const rewriteAttributes = async (
  doc: Document,
  base: string,
  directory: string,
  budget: AssetBudget,
): Promise<void> => {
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
      const next = await resolveAssetUrl(value, base, directory, budget)
      if (next !== undefined) element.setAttribute(attribute, next)
    }
  }
  for (const element of doc.querySelectorAll("[style]")) {
    const value = element.getAttribute("style")
    if (value === null) continue
    element.setAttribute("style", await inlineCss(value, base, directory, budget))
  }
  for (const element of doc.querySelectorAll("style")) {
    element.textContent = await inlineCss(element.textContent ?? "", base, directory, budget)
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
  budget: AssetBudget,
): Promise<void> => {
  let budgetItems = 16
  for (const link of Array.from(doc.querySelectorAll('link[rel~="stylesheet"][href]'))) {
    if (budgetItems <= 0) break
    const href = link.getAttribute("href")
    if (href === null || isRemote(href)) continue
    const cssPath = normalizePath(base, splitSuffix(href)[0] ?? "")
    const css = await readText(cssPath, directory)
    if (css === null) continue
    const style = doc.createElement("style")
    style.textContent = await inlineCss(css, dirOf(cssPath), directory, budget)
    link.replaceWith(style)
    budgetItems -= 1
  }
  for (const script of Array.from(doc.querySelectorAll("script[src]"))) {
    if (budgetItems <= 0) break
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
    budgetItems -= 1
  }
}

const CSP = [
  "default-src 'none'",
  "img-src http: https: data: blob:",
  "media-src http: https: data: blob:",
  // 全量执行：允许内联与外部样式/脚本（如 Tailwind CDN）、外链字体与脚本内 fetch。
  "style-src 'unsafe-inline' http: https: data:",
  "script-src 'unsafe-inline' http: https: data: blob:",
  "font-src data: http: https:",
  "connect-src http: https: data: blob:",
  "frame-src 'none'",
  "form-action 'none'",
].join("; ")

/** 序列化后转义 `<`，路径里出现 `</script>` 也不会提前闭合注入的脚本。 */
const embed = (value: string): string => JSON.stringify(value).replace(/</g, "\\u003c")

/**
 * 运行时垫片：
 * 1) 把脚本里构造的相对地址改到文件读取接口；
 * 2) 本地资源读取通过白名单 postMessage 交给父页面，再由父页面校验目录后
 *    调 `/api/fs/read/*`，预览脚本自己不能直接访问工作台 API；
 * 3) 其它 API 请求保持原样：不透明源会带上 `Origin: null`，被边缘守卫拒绝。
 */
export const runtimeUrlShim = (directory: string, base: string, parentOrigin = ""): string => String.raw`<script>(function(){
  var MARK = "orangeai-preview";
  var PARENT_ORIGIN = ${embed(parentOrigin)};
  var DIR = ${embed(directory)};
  var BASE = ${embed(base)};
  function post(message, transfer){
    if (!window.parent || window.parent === window) return;
    try { window.parent.postMessage(message, PARENT_ORIGIN || "*", transfer || []); }
    catch (e) { try { window.parent.postMessage(message, "*"); } catch (_) {} }
  }
  var pendingAssets = {};
  var requestSeq = 0;
  function requestAsset(url){
    return new Promise(function(resolve, reject){
      var id = ++requestSeq;
      var timer = setTimeout(function(){
        if (!pendingAssets[id]) return;
        delete pendingAssets[id];
        reject(new Error("asset request timeout"));
      }, 15000);
      pendingAssets[id] = {
        resolve: function(value){ clearTimeout(timer); resolve(value); },
        reject: function(error){ clearTimeout(timer); reject(error); }
      };
      post({ source: MARK, type: "asset", id: id, url: String(url) });
    });
  }
  window.addEventListener("message", function(event){
    if (event.source !== window.parent) return;
    if (PARENT_ORIGIN && PARENT_ORIGIN !== "*" && event.origin !== PARENT_ORIGIN) return;
    var data = event.data;
    if (!data || data.source !== MARK || data.type !== "asset-response") return;
    var pending = pendingAssets[data.id];
    if (!pending) return;
    delete pendingAssets[data.id];
    pending.resolve({
      ok: data.ok === true,
      status: typeof data.status === "number" ? data.status : (data.ok === true ? 200 : 404),
      contentType: typeof data.contentType === "string" ? data.contentType : "",
      body: data.body
    });
  });
  function encodePath(p){ return p.split('/').map(encodeURIComponent).join('/'); }
  function normalizePath(target){
    var raw = target.charAt(0) === '/' ? target.slice(1) : (BASE ? BASE + '/' + target : target);
    var parts = raw.split('/'), out = [];
    for (var i = 0; i < parts.length; i++) {
      var part = parts[i];
      if (!part || part === '.') continue;
      if (part === '..') { out.pop(); continue; }
      out.push(part);
    }
    return out.join('/');
  }
  var REMOTE = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#|\?)/i;
  function fixUrl(value){
    if (typeof value !== 'string') return value;
    var trimmed = value.trim();
    if (!trimmed || REMOTE.test(trimmed)) return value;
    var cut = trimmed.search(/[?#]/);
    var pathPart = cut < 0 ? trimmed : trimmed.slice(0, cut);
    var suffix = cut < 0 ? '' : trimmed.slice(cut);
    // App API paths stay direct so the opaque-origin request is rejected by the
    // edge guard instead of being converted into a file-read request.
    if (!pathPart || pathPart.indexOf('/api/') === 0) return value;
    return '/api/fs/read/' + encodePath(normalizePath(pathPart)) + '?location%5Bdirectory%5D=' + encodeURIComponent(DIR) + suffix;
  }
  function isLocalAsset(value){
    return typeof value === 'string' && value.indexOf('/api/fs/read/') === 0;
  }
  function objectUrl(res){
    return URL.createObjectURL(new Blob([res.body], { type: res.contentType || 'application/octet-stream' }));
  }
  function applySrc(target, setter, value){
    var fixed = fixUrl(value);
    if (isLocalAsset(fixed)) {
      requestAsset(fixed).then(function(res){
        if (!res.ok) return;
        setter.call(target, objectUrl(res));
      }).catch(function(){});
      return;
    }
    setter.call(target, fixed);
  }
  function wrapSrc(proto){
    if (!proto) return;
    var desc = Object.getOwnPropertyDescriptor(proto, 'src');
    if (!desc || !desc.set || !desc.get) return;
    Object.defineProperty(proto, 'src', {
      configurable: true,
      enumerable: desc.enumerable,
      get: desc.get,
      set: function(value){ applySrc(this, desc.set, value); }
    });
  }
  wrapSrc(window.HTMLImageElement && HTMLImageElement.prototype);
  wrapSrc(window.HTMLMediaElement && HTMLMediaElement.prototype);
  wrapSrc(window.HTMLSourceElement && HTMLSourceElement.prototype);
  if (window.HTMLScriptElement) {
    var scriptDesc = Object.getOwnPropertyDescriptor(HTMLScriptElement.prototype, 'src');
    if (scriptDesc && scriptDesc.set && scriptDesc.get) {
      Object.defineProperty(HTMLScriptElement.prototype, 'src', {
        configurable: true,
        enumerable: scriptDesc.enumerable,
        get: scriptDesc.get,
        set: function(value){ scriptDesc.set.call(this, fixUrl(value)); }
      });
    }
  }
  var nativeSetAttribute = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function(name, value){
    var lower = String(name).toLowerCase();
    var isMedia = this instanceof HTMLImageElement || this instanceof HTMLMediaElement || this instanceof HTMLSourceElement;
    if ((lower === 'src' || lower === 'poster') && isMedia) {
      var fixed = fixUrl(value);
      if (isLocalAsset(fixed)) {
        var target = this;
        requestAsset(fixed).then(function(res){
          if (!res.ok) return;
          nativeSetAttribute.call(target, name, objectUrl(res));
        }).catch(function(){});
        return undefined;
      }
      value = fixed;
    } else if (lower === 'src' && this instanceof HTMLScriptElement) {
      value = fixUrl(value);
    }
    return nativeSetAttribute.call(this, name, value);
  };
  var nativeFetch = window.fetch;
  if (typeof nativeFetch === 'function') {
    window.fetch = function(input, init){
      var fixed = input;
      if (typeof input === 'string') fixed = fixUrl(input);
      else if (input instanceof URL) fixed = fixUrl(input.href);
      if (isLocalAsset(fixed)) {
        return requestAsset(fixed).then(function(res){
          var headers = res.contentType ? { 'content-type': res.contentType } : {};
          if (!res.ok) return new Response(null, { status: res.status || 404, headers: headers });
          return new Response(res.body, { status: res.status || 200, headers: headers });
        });
      }
      return nativeFetch.call(this, fixed, init);
    };
  }
  var nativeOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function(method, url){
    var args = Array.prototype.slice.call(arguments);
    if (typeof url === 'string') args[1] = fixUrl(url);
    return nativeOpen.apply(this, args);
  };
})();</script>`

/**
 * 预览交互桥：把元素选择/文本选区/退出键、以及相对链接点击通过 `postMessage`
 * 白名单协议交给父页面。父页面不再直接访问 iframe 的 contentDocument。
 * `base` 是当前预览文件相对工作目录的所在目录，用来解析页面里的相对链接。
 */
export const previewBridgeScript = (parentOrigin = "", base = ""): string => String.raw`<script>(function(){
  var MARK = "orangeai-preview";
  var PARENT_ORIGIN = ${embed(parentOrigin)};
  var BASE = ${embed(base)};
  function post(type, payload){
    if (!window.parent || window.parent === window) return;
    var message = payload || {};
    message.source = MARK;
    message.type = type;
    try { window.parent.postMessage(message, PARENT_ORIGIN || "*"); }
    catch (e) { try { window.parent.postMessage(message, "*"); } catch (_) {} }
  }
  var pendingBridge = {};
  var bridgeSeq = 0;
  function bridgeCall(method, params, timeoutMs){
    return new Promise(function(resolve, reject){
      if (!window.parent || window.parent === window) { reject(new Error("页面桥不可用")); return; }
      var id = ++bridgeSeq;
      var timer = null;
      if (timeoutMs && timeoutMs > 0) {
        timer = setTimeout(function(){
          if (!pendingBridge[id]) return;
          delete pendingBridge[id];
          reject(new Error("请求超时"));
        }, timeoutMs);
      }
      pendingBridge[id] = {
        resolve: function(value){ if (timer) clearTimeout(timer); resolve(value); },
        reject: function(error){ if (timer) clearTimeout(timer); reject(error); }
      };
      post("bridge", { id: id, method: method, params: params || {} });
    });
  }
  function bridgeRead(path){ return bridgeCall("fs.read", { path: String(path == null ? "" : path) }, 30000); }
  function bridgeWrite(path, content){ return bridgeCall("fs.write", { path: String(path == null ? "" : path), content: String(content == null ? "" : content) }, 30000); }
  function bridgeList(path){ return bridgeCall("fs.list", { path: String(path == null ? "" : path) }, 30000); }
  function bridgePrompt(text){ return bridgeCall("ai.prompt", { text: String(text == null ? "" : text) }, 30000); }
  function bridgeAsk(text, options){ return bridgeCall("ai.ask", { text: String(text == null ? "" : text), options: options == null ? null : options }, 0); }
  function bridgeOpen(path){ return bridgeCall("openFile", { path: String(path == null ? "" : path) }, 30000); }
  var bridge = {
    version: 1,
    fs: { read: bridgeRead, write: bridgeWrite, list: bridgeList, readFile: bridgeRead, writeFile: bridgeWrite, listDir: bridgeList },
    ai: { prompt: bridgePrompt, ask: bridgeAsk, run: bridgeAsk },
    readFile: bridgeRead, writeFile: bridgeWrite, listDir: bridgeList,
    read: bridgeRead, write: bridgeWrite, list: bridgeList,
    prompt: bridgePrompt, ask: bridgeAsk, runAI: bridgeAsk,
    openFile: bridgeOpen
  };
  try { window.bridge = bridge; } catch (e) {}
  function clip(value, max){
    value = String(value == null ? "" : value);
    return value.length > max ? value.slice(0, max) + "…" : value;
  }
  function selectorOf(element){
    var parts = [];
    var node = element;
    while (node && parts.length < 6) {
      if (node.id && String(node.id).length > 0) {
        var id = window.CSS && CSS.escape ? CSS.escape(node.id) : node.id;
        parts.unshift("#" + id);
        break;
      }
      var tag = node.tagName ? node.tagName.toLowerCase() : "";
      var parent = node.parentElement;
      if (!parent) { parts.unshift(tag); break; }
      var siblings = [];
      for (var i = 0; i < parent.children.length; i++) {
        if (parent.children[i].tagName === node.tagName) siblings.push(parent.children[i]);
      }
      var index = siblings.indexOf(node) + 1;
      parts.unshift(siblings.length > 1 ? tag + ":nth-of-type(" + index + ")" : tag);
      node = parent;
    }
    return parts.join(" > ");
  }
  var pickerEnabled = false;
  var marked = null, markedOutline = "", markedOffset = "";
  function clearHighlight(){
    if (!marked) return;
    marked.style.outline = markedOutline;
    marked.style.outlineOffset = markedOffset;
    marked = null;
  }
  function highlight(element){
    if (marked === element) return;
    clearHighlight();
    marked = element;
    markedOutline = element.style.outline;
    markedOffset = element.style.outlineOffset;
    element.style.outline = "2px solid #f08b33";
    element.style.outlineOffset = "-2px";
  }
  function elementOf(event){
    var target = event && event.target;
    return target && typeof target === "object" && target.nodeType === 1 ? target : null;
  }
  function rectOf(element){
    var rect = element.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  }
  function rangeRect(range){
    var rect = range.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  }
  function listContext(range){
    var node = range.startContainer;
    var startElement = node.nodeType === 1 ? node : node.parentElement;
    var list = startElement && startElement.closest ? startElement.closest("ol, ul") : null;
    if (!list) return null;
    var item = startElement && startElement.closest ? startElement.closest("li") : null;
    var ordered = list.tagName === "OL";
    var start = 1;
    if (ordered) {
      var base = Number(list.getAttribute("start") || "1");
      var index = item ? Array.prototype.indexOf.call(list.children, item) : 0;
      start = base + Math.max(0, index);
    }
    return { ordered: ordered, start: start };
  }
  function fragmentOf(range){
    var holder = document.createElement("div");
    holder.appendChild(range.cloneContents());
    var hidden = holder.querySelectorAll('[aria-hidden="true"]');
    for (var i = 0; i < hidden.length; i++) hidden[i].remove();
    return holder.innerHTML;
  }
  document.addEventListener("pointerover", function(event){
    if (!pickerEnabled) return;
    var target = elementOf(event);
    if (target) highlight(target);
  }, true);
  document.addEventListener("pointerup", function(){
    setTimeout(function(){
      var selection = document.getSelection();
      if (!selection || selection.isCollapsed || selection.rangeCount === 0) return;
      var text = String(selection.toString()).trim();
      if (text.length === 0) return;
      var range = selection.getRangeAt(0);
      var node = range.commonAncestorContainer;
      var element = node.nodeType === 1 ? node : node.parentElement;
      post("select", {
        text: text,
        title: element ? selectorOf(element) : "选中文本",
        rect: rangeRect(range),
        rich: fragmentOf(range),
        list: listContext(range)
      });
    }, 0);
  }, true);
  document.addEventListener("click", function(event){
    if (!pickerEnabled) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    var selection = document.getSelection();
    if (selection && !selection.isCollapsed && String(selection.toString()).trim().length > 0) return;
    var target = elementOf(event);
    if (!target) return;
    clearHighlight();
    pickerEnabled = false;
    post("element", {
      title: selectorOf(target),
      html: clip(target.outerHTML, 1500),
      text: clip(String(target.textContent || "").replace(/\s+/g, " ").trim(), 300),
      rect: rectOf(target)
    });
  }, true);
  /**
   * 相对链接点击：解析成工作目录内的相对路径交给父页面在工作区打开
   * （目录式原型靠它从一页跳到下一页）。外链、锚点、查询串、绝对路径不拦。
   */
  function resolveLocalHref(raw){
    if (typeof raw !== "string") return null;
    var value = raw.trim();
    if (value.length === 0) return null;
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#|\?)/i.test(value)) return null;
    var cut = value.search(/[?#]/);
    var pathPart = cut < 0 ? value : value.slice(0, cut);
    if (pathPart.length === 0 || pathPart.charAt(0) === "/") return null;
    try { pathPart = decodeURIComponent(pathPart); } catch (e) {}
    var rawPath = BASE ? BASE + "/" + pathPart : pathPart;
    var parts = rawPath.split("/"), out = [];
    for (var i = 0; i < parts.length; i++) {
      var part = parts[i];
      if (!part || part === ".") continue;
      if (part === "..") { if (out.length === 0) return null; out.pop(); continue; }
      out.push(part);
    }
    return out.length > 0 ? out.join("/") : null;
  }
  document.addEventListener("click", function(event){
    if (pickerEnabled) return;
    var target = elementOf(event);
    var link = target && target.closest ? target.closest("a[href]") : null;
    if (!link) return;
    var path = resolveLocalHref(link.getAttribute("href"));
    if (!path) return;
    event.preventDefault();
    post("open-file", { path: path });
  }, true);
  document.addEventListener("keydown", function(event){
    if (event.key === "Escape") post("escape", {});
  }, true);
  window.addEventListener("message", function(event){
    if (event.source !== window.parent) return;
    if (PARENT_ORIGIN && PARENT_ORIGIN !== "*" && event.origin !== PARENT_ORIGIN) return;
    var data = event.data;
    if (!data || data.source !== MARK) return;
    if (data.type === "bridge-response") {
      var pending = pendingBridge[data.id];
      if (!pending) return;
      delete pendingBridge[data.id];
      if (data.ok === true) pending.resolve(data.result);
      else pending.reject(new Error(typeof data.error === "string" && data.error.length > 0 ? data.error : "操作失败"));
      return;
    }
    if (data.type === "picker") {
      pickerEnabled = data.enabled === true;
      if (!pickerEnabled) clearHighlight();
      return;
    }
    if (data.type === "copy") {
      // 工作区「复制」按钮：让 iframe 自己执行原生 copy，结果与手动 Ctrl/Cmd+C 一致。
      var copied = false;
      try { copied = document.execCommand("copy"); } catch (e) {}
      post("copy-result", { id: data.id, ok: copied });
    }
  });
  function ready(){ post("ready", {}); }
  ready();
  window.addEventListener("load", function(){ setTimeout(ready, 0); });
})();</script>`

/**
 * 预览兜底垫片：
 * 1) 仅当浏览器拒绝访问 localStorage/sessionStorage（opaque origin 抛
 *    SecurityError）时才安装内存版实现；
 * 2) 包住 history.replaceState/pushState：srcdoc 文档无法改 URL，原型每次
 *    render 调用会抛 SecurityError 中断渲染导致白屏，兜底退写 location.hash。
 */
const STORAGE_SHIM = String.raw`<script>(function(){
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
})();</script>`

export const buildHtmlPreview = async (
  source: string,
  filePath: string,
  directory: string,
  parentOrigin?: string,
): Promise<string> => {
  const doc = new DOMParser().parseFromString(source, "text/html")
  const base = dirOf(filePath)
  const origin = parentOrigin ?? (typeof location !== "undefined" ? location.origin : "")
  const safeOrigin = origin && origin !== "null" ? origin : "*"

  // The CSP must be present before any page resource is parsed.
  const head = doc.head
  const meta = doc.createElement("meta")
  meta.setAttribute("http-equiv", "Content-Security-Policy")
  meta.setAttribute("content", CSP)
  head.prepend(meta)
  // 垫片紧随 CSP 之后、先于页面脚本注入。
  meta.insertAdjacentHTML(
    "afterend",
    runtimeUrlShim(directory, base, safeOrigin) +
      previewBridgeScript(safeOrigin, base) +
      STORAGE_SHIM,
  )

  const budget: AssetBudget = { bytes: MAX_INLINE_BUDGET_BYTES, items: MAX_INLINE_ASSETS }
  await rewriteAttributes(doc, base, directory, budget)
  await inlineLocalAssets(doc, base, directory, budget)

  return `<!doctype html>\n${doc.documentElement.outerHTML}`
}
