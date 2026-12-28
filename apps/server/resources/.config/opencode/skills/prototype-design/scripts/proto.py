#!/usr/bin/env python3
"""prototype-design 工具。

  python3 proto.py check <原型目录>                 校验目录式原型（总览 / 页面 / 文档 / 相对链接）
  python3 proto.py check <旧原型.html>              校验旧版单文件原型（PROTO-DATA 数据块，兼容）
  python3 proto.py split <旧原型.html> <输出目录>   把旧版单文件原型拆成目录式原型
"""
import json
import re
import shutil
import sys
import urllib.parse
from html import escape as html_escape
from html.parser import HTMLParser
from pathlib import Path

BEGIN, END = '<!-- PROTO-DATA:BEGIN -->', '<!-- PROTO-DATA:END -->'
SKILL_DIR = Path(__file__).resolve().parent.parent
CSS_ASSET = SKILL_DIR / 'assets' / 'proto.css'
DEVICES = {'web', 'mp', 'h5', 'pad'}
PAGE_SUFFIXES = ('.html', '.htm')
MD_SUFFIXES = ('.md', '.mdx')
SKIP_DIRS = {'assets', 'node_modules', '.git'}
SCHEME = re.compile(r'^[a-z][a-z0-9+.-]*:', re.I)
NUMBERED = re.compile(r'^\d{2,}[-_.]')
# 旧模板 runtime 的设备安全区：[顶部, 底部, 小程序胶囊右侧]
DEV_SAFE = {'web': (0, 0, 0), 'mp': (54, 34, 100), 'h5': (0, 34, 0), 'pad': (24, 20, 0)}
DEV_SIZE = {'web': ('100%', '100vh'), 'mp': ('393px', '852px'), 'h5': ('393px', '852px'), 'pad': ('820px', '1180px')}


def data_of(text):
    if BEGIN in text:
        return text.split(BEGIN, 1)[1].split(END, 1)[0]
    return text


def attrs(tag):
    return dict(re.findall(r'([\w-]+)(?:="([^"]*)")?', tag))


def report(errors, warns, summary=''):
    for w in warns:
        print(f'WARN  {w}')
    for e in errors:
        print(f'ERROR {e}')
    print(f'{"FAIL" if errors else "OK"} {summary}')
    return 1 if errors else 0


# ---------------------------------------------------------------- 旧版单文件校验（兼容）

def check_legacy(path):
    text = Path(path).read_text(encoding='utf-8')
    errors, warns = [], []
    if BEGIN not in text or END not in text:
        errors.append('缺少 PROTO-DATA 标记，不是本技能产出的文件')
    data = data_of(text)
    m = re.search(r'<script type="application/json" id="proto-config">(.*?)</script>', data, re.S)
    if not m:
        return report(['缺少 <script id="proto-config">'], warns)
    try:
        cfg = json.loads(m.group(1))
    except json.JSONDecodeError as e:
        return report([f'proto-config 不是合法 JSON：{e}'], warns)

    devices = cfg.get('devices') or []
    if not devices or not set(devices) <= DEVICES:
        errors.append(f'devices 必须是 {sorted(DEVICES)} 的非空子集，当前 {devices}')
    versions = [v['id'] for v in cfg.get('versions', [])]
    if not versions:
        errors.append('versions 不能为空')
    if len(set(versions)) != len(versions):
        errors.append(f'version id 重复：{versions}')
    pages = {}
    for g in cfg.get('groups', []):
        for p in g.get('pages', []):
            if p['id'] in pages:
                errors.append(f'page id 重复：{p["id"]}')
            sts = [s['id'] for s in p.get('states') or [{'id': 'default'}]]
            if len(set(sts)) != len(sts):
                errors.append(f'{p["id"]} 的 state id 重复')
            pages[p['id']] = sts
    if not pages:
        errors.append('没有任何页面')
    if cfg.get('entry') and cfg['entry'] not in pages:
        errors.append(f'entry 指向不存在的页面：{cfg["entry"]}')

    covered = set()
    for tag, body in re.findall(r'(<template\b[^>]*\bdata-screen="[^"]*"[^>]*>)(.*?)</template>', data, re.S):
        a = attrs(tag)
        p, v, d = a['data-screen'], a.get('data-version', ''), a.get('data-device', '')
        where = f'<template data-screen="{p}"{f" data-version={v}" if v else ""}>'
        if p not in pages:
            errors.append(f'{where} 指向不存在的页面')
            continue
        s = a.get('data-state') or pages[p][0]
        if s not in pages[p]:
            errors.append(f'{where} 的 data-state="{s}" 不在该页 states 中')
        if v and v not in versions:
            errors.append(f'{where} 的 data-version 不存在')
        if d and d not in devices:
            errors.append(f'{where} 的 data-device="{d}" 不在 devices 中')
        if not v or v == versions[0]:
            covered.add((p, s))
        for t in re.findall(r'<[a-zA-Z][^>]*\bdata-(?:goto|state)="[^"]*"[^>]*>', body):
            ta = attrs(t)
            target = ta.get('data-goto') or p
            if target not in pages:
                errors.append(f'{where} 里 data-goto="{target}" 指向不存在的页面')
            elif ta.get('data-state') and ta['data-state'] not in pages[target]:
                errors.append(f'{where} 里 data-state="{ta["data-state"]}" 不在页面 {target} 的 states 中')
    for p, sts in pages.items():
        for s in sts:
            if (p, s) not in covered:
                errors.append(f'页面 {p} 状态 {s} 缺少基准版本（{versions[0] if versions else "?"}）或通用的 <template>')

    docs = re.findall(r'<script type="text/markdown" data-doc="([^"]+)">', data)
    need = {'global'} | {f'spec:{v}' for v in versions} | {f'page:{p}' for p in pages}
    errors += [f'缺少文档 data-doc="{k}"' for k in sorted(need - set(docs))]
    warns += [f'多余文档 data-doc="{k}"（没有对应页面/版本）' for k in sorted(set(docs) - need)]
    for href in re.findall(r'\]\(#goto:([^)]+)\)', data):
        p, _, s = href.partition('/')
        if p not in pages or (s and s not in pages[p]):
            errors.append(f'文档链接 #goto:{href} 目标不存在')
    return report(errors, warns, f'{len(pages)} 页面 · {sum(map(len, pages.values()))} 状态 · {len(versions)} 版本 · 端 {devices}')


# ---------------------------------------------------------------- 目录式原型校验

class HtmlRefs(HTMLParser):
    """收集 HTML 里指向本地资源的引用：href / src / poster / style url() / <style> url()。"""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.refs = []
        self._in_style = False
        self._style = []

    def handle_starttag(self, tag, attrs_):
        values = dict(attrs_)
        for attr in ('href', 'src', 'poster'):
            value = (values.get(attr) or '').strip()
            if value:
                self.refs.append((f'<{tag} {attr}>', value))
        for match in re.finditer(r'url\(([^)]+)\)', values.get('style') or ''):
            value = match.group(1).strip().strip('\'"')
            if value:
                self.refs.append((f'<{tag} style>', value))
        if tag == 'style':
            self._in_style = True
            self._style = []

    def handle_data(self, data):
        if self._in_style:
            self._style.append(data)

    def handle_endtag(self, tag):
        if tag == 'style' and self._in_style:
            for match in re.finditer(r'url\(([^)]+)\)', ''.join(self._style)):
                value = match.group(1).strip().strip('\'"')
                if value:
                    self.refs.append(('<style>', value))
            self._in_style = False
            self._style = []


def markdown_refs(text):
    """提取 Markdown 里的链接、图片与 HTML 引用；跳过代码块和行内代码。"""
    body = re.sub(r'```.*?```', '', text, flags=re.S)
    body = re.sub(r'`[^`\n]*`', '', body)
    refs = []
    for m in re.finditer(r'!?\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+["\'][^"\']*["\'])?\s*\)', body):
        refs.append(('markdown', m.group(1)))
    for m in re.finditer(r'^\s*\[[^\]]+\]:\s*(\S+)', body, re.M):
        refs.append(('markdown-ref', m.group(1)))
    for m in re.finditer(r'<(?:img|a)\b[^>]*\b(?:src|href)=["\']([^"\']+)["\']', body, re.I):
        refs.append(('markdown-html', m.group(1)))
    return refs


def check_dir(root):
    root = Path(root).resolve()
    errors, warns = [], []
    rel = lambda p: p.relative_to(root).as_posix()

    files = sorted(
        p for p in root.rglob('*')
        if p.is_file() and not any(part in SKIP_DIRS for part in p.relative_to(root).parts)
    )
    htmls = [p for p in files if p.suffix.lower() in PAGE_SUFFIXES]
    mds = [p for p in files if p.suffix.lower() in MD_SUFFIXES]

    overview = root / '00-总览.md'
    if not overview.exists():
        fallback = next((p for p in mds if p.parent == root and p.name.lower() in ('readme.md', 'overview.md')), None)
        if fallback is not None:
            warns.append(f'入口文档建议命名为 00-总览.md（当前 {rel(fallback)}）')
        else:
            errors.append('缺少入口文档 00-总览.md')

    specs = [p for p in mds if '设计规范' in rel(p)]
    if not specs:
        errors.append('缺少设计规范文档（放在 设计规范/<版本名>.md）')

    if not htmls:
        errors.append('没有任何页面 HTML（例如 01-首页.html）')

    for p in htmls:
        text = p.read_text(encoding='utf-8', errors='replace')
        if BEGIN in text or 'PROTO-DATA' in text:
            errors.append(f'{rel(p)} 仍是旧版单文件数据块格式（PROTO-DATA），请用 proto.py split 拆成目录')
        low = text.lower()
        if '<html' not in low or '<body' not in low:
            errors.append(f'{rel(p)} 不是完整的 HTML 文档（缺少 <html> / <body>）')
        base = p.stem.split('--')[0]
        if not any(c.exists() for c in (p.parent / f'{base}.md', p.parent / f'{p.stem}.md')):
            errors.append(f'{rel(p)} 缺少同名需求文档（{base}.md）')
        if not NUMBERED.match(p.name):
            warns.append(f'{rel(p)} 建议用两位数字前缀命名（如 01-首页.html），文件树按名称排序')

    referenced = set()
    for p in files:
        suffix = p.suffix.lower()
        if suffix in PAGE_SUFFIXES:
            parser = HtmlRefs()
            try:
                parser.feed(p.read_text(encoding='utf-8', errors='replace'))
            except Exception as error:  # noqa: BLE001 - 个别畸形 HTML 不应中断整体校验
                warns.append(f'{rel(p)}: HTML 解析异常：{error}')
            refs = parser.refs
        elif suffix in MD_SUFFIXES:
            refs = markdown_refs(p.read_text(encoding='utf-8', errors='replace'))
        else:
            continue
        for _where, raw in refs:
            value = raw.strip()
            if not value or value.startswith('#') or value.startswith('//') or SCHEME.match(value):
                continue
            if '{{' in value or '${' in value:
                continue
            if value.lstrip().startswith('/'):
                errors.append(f'{rel(p)}: 请用相对路径（不要以 / 开头）：{raw}')
                continue
            cut = len(value)
            for ch in ('?', '#'):
                pos = value.find(ch)
                if pos >= 0:
                    cut = min(cut, pos)
            target = (p.parent / urllib.parse.unquote(value[:cut])).resolve()
            if target != root and root not in target.parents:
                errors.append(f'{rel(p)}: 链接指到原型目录之外：{raw}')
                continue
            if not target.exists():
                errors.append(f'{rel(p)}: 链接目标不存在：{raw}')
                continue
            referenced.add(target)

    for p in htmls:
        if p.resolve() not in referenced:
            warns.append(f'{rel(p)} 没有被任何页面或文档链接引用')

    pages = sum(1 for p in htmls if '--' not in p.stem)
    states = len(htmls) - pages
    return report(errors, warns, f'{pages} 页面 · {states} 状态 · {len(mds)} 文档 · {len(specs)} 版本')


# ---------------------------------------------------------------- 旧版单文件 → 目录式

SPLIT_NAV_SCRIPT = """(function(){
  function toast(text){
    var el = document.createElement('div');
    el.textContent = text;
    el.style.cssText = 'position:fixed;left:50%;top:45%;transform:translate(-50%,-50%);max-width:72%;padding:10px 16px;border-radius:10px;background:rgba(0,0,0,.78);color:#fff;font-size:14px;line-height:1.5;text-align:center;z-index:9999';
    document.body.appendChild(el);
    setTimeout(function(){ el.style.opacity = 0; }, 1200);
    setTimeout(function(){ el.remove(); }, 1500);
  }
  document.addEventListener('click', function(event){
    var el = event.target.closest ? event.target.closest('[data-toast]') : null;
    if (!el) return;
    var text = el.getAttribute('data-toast');
    if (text) toast(text);
  });
  window.lucide && lucide.createIcons();
})();"""

TOKEN_RE = re.compile(r'<!--.*?-->|<script\b.*?</script>|<style\b.*?</style>|<(/?)([a-zA-Z][\w-]*)([^>]*)>', re.S)


def rewrite_nav(html, nav, back_target):
    """把旧版 data-goto / data-state / data-back 元素改写为普通 <a href> 链接。"""
    out = []
    pos = 0
    pending = {}
    for m in TOKEN_RE.finditer(html):
        out.append(html[pos:m.start()])
        pos = m.end()
        token = m.group(0)
        if token.startswith('<!--') or token.startswith('<script') or token.startswith('<style'):
            out.append(token)
            continue
        closing, name, rest = m.group(1), m.group(2), m.group(3)
        lower = name.lower()
        if closing:
            if pending.get(lower, 0) > 0:
                pending[lower] -= 1
                out.append('</a>')
            else:
                out.append(token)
            continue
        a = attrs(token)
        if lower != 'template' and any(k in a for k in ('data-goto', 'data-state', 'data-back')):
            goto, state = a.get('data-goto'), a.get('data-state')
            target = None
            if goto:
                target = (nav.get(f'goto:{goto}/{state}') if state else None) or nav.get(f'goto:{goto}')
            elif state:
                target = nav.get(f'state:{state}')
            elif 'data-back' in a:
                target = back_target
            if target and not token.rstrip().endswith('/>'):
                href = f'href="{html_escape(target)}"'
                if lower == 'a':
                    tag = re.sub(r'\s+href="[^"]*"', '', token)
                    out.append(f'{tag[:-1].rstrip()} {href}>')
                else:
                    tag = re.sub(r'^<' + re.escape(name), '<a', token)
                    out.append(f'{tag[:-1].rstrip()} {href}>')
                    pending[lower] = pending.get(lower, 0) + 1
                continue
        out.append(token)
    out.append(html[pos:])
    return ''.join(out)


def safe_name(value, fallback='页面'):
    name = re.sub(r'[\\/:*?"<>|\r\n\t]+', '-', str(value or '').strip())
    name = re.sub(r'\s+', ' ', name).strip(' .-')
    return name or fallback


def dedent(text):
    lines = str(text or '').replace('\r\n', '\n').split('\n')
    while lines and not lines[0].strip():
        lines.pop(0)
    while lines and not lines[-1].strip():
        lines.pop()
    if not lines:
        return ''
    indent = min((len(line) - len(line.lstrip()) for line in lines if line.strip()), default=0)
    return '\n'.join(line[indent:] if line.strip() else '' for line in lines).strip('\n')


def read_legacy(path):
    text = Path(path).read_text(encoding='utf-8')
    if BEGIN not in text or END not in text:
        raise ValueError(f'{path} 不是旧版单文件原型（缺少 PROTO-DATA 标记）')
    data = data_of(text)
    m = re.search(r'<script type="application/json" id="proto-config">(.*?)</script>', data, re.S)
    if not m:
        raise ValueError('缺少 <script id="proto-config">')
    cfg = json.loads(m.group(1))
    templates = []
    for m in re.finditer(r'<template\b([^>]*)>(.*?)</template>', data, re.S):
        templates.append({'attrs': attrs('<template ' + m.group(1) + '>'), 'inner': m.group(2)})
    docs = {}
    for m in re.finditer(r'<script type="text/markdown" data-doc="([^"]+)">(.*?)</script>', data, re.S):
        docs[m.group(1)] = dedent(m.group(2))
    return cfg, templates, docs


def find_screen(templates, page_id, state_id, version_id, device, base_version, state_ids):
    default_state = state_ids[0]
    candidates = [
        t for t in templates
        if t['attrs'].get('data-screen') == page_id
        and (t['attrs'].get('data-state') or default_state) == state_id
    ]
    for vv in (version_id, '', base_version):
        for dd in (device, ''):
            for t in candidates:
                if (t['attrs'].get('data-version') or '') == vv and (t['attrs'].get('data-device') or '') == dd:
                    return t
    return None


def page_html(cfg, version, templates, device, page, state, tpl, nav, back_target=None):
    colors = version.get('colors') or {}
    sat, sab, cap = DEV_SAFE.get(device, (0, 0, 0))
    width, height = DEV_SIZE.get(device, ('100%', '100vh'))
    bleed = 'data-bleed' in tpl['attrs']
    padding = '' if bleed else 'padding-top:var(--sat);padding-bottom:var(--sab);'
    heads = '\n'.join(
        t['inner'] for t in templates
        if 'data-head' in t['attrs']
        and (not t['attrs'].get('data-version') or t['attrs'].get('data-version') == version.get('id'))
    )
    title = f'{page.get("name") or page.get("id")} · {cfg.get("title") or "原型"}'
    colors_json = json.dumps(colors, ensure_ascii=False).replace('<', '\\u003c')
    content = rewrite_nav(tpl['inner'], nav, back_target)
    return f'''<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{html_escape(title)}</title>
<script src="https://cdn.tailwindcss.com"></script>
<script>tailwind.config = {{ theme: {{ extend: {{ colors: {colors_json} }} }} }}</script>
<script src="https://unpkg.com/lucide@0.468.0/dist/umd/lucide.min.js"></script>
<style>
:root{{--sat:{sat}px;--sab:{sab}px;--cap:{cap}px}}
*{{-webkit-tap-highlight-color:transparent}}
html,body{{margin:0;min-height:100%}}
body{{font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Helvetica Neue",sans-serif;background:#f4f4f5}}
.proto-viewport{{width:{width};min-height:{height};margin:0 auto;position:relative;overflow:hidden;background:#fff;transform:translateZ(0);box-sizing:border-box;{padding}}}
[data-goto],[data-state],[data-back],[data-toast]{{cursor:pointer}}
</style>
{heads}
</head>
<body class="device-{html_escape(device)}" data-page="{html_escape(str(page.get('id') or ''))}" data-state="{html_escape(str(state.get('id') or ''))}" data-version="{html_escape(str(version.get('id') or ''))}">
<div class="proto-viewport">
{content}
</div>
<script>
{SPLIT_NAV_SCRIPT}
</script>
</body>
</html>
'''


def split(src, out):
    src = Path(src)
    out = Path(out)
    if out.exists() and any(out.iterdir()):
        return report([f'输出目录不是空的：{out}'], [], '')
    cfg, templates, docs = read_legacy(src)
    out.mkdir(parents=True, exist_ok=True)

    versions = cfg.get('versions') or [{'id': 'v1', 'name': '方案一'}]
    base_version = versions[0].get('id')
    devices = [d for d in (cfg.get('devices') or []) if d in DEVICES] or ['mp']
    device = devices[0]
    multi_version = len(versions) > 1

    plan = []
    index = 0
    for group in cfg.get('groups') or []:
        for page in group.get('pages') or []:
            index += 1
            states = page.get('states') or [{'id': 'default', 'name': '默认'}]
            plan.append((index, group, page, states))

    files = {}
    for version in versions:
        vid = version.get('id')
        vdir = out / f'{safe_name(vid)}-{safe_name(version.get("name") or vid)}' if multi_version else out
        vdir.mkdir(parents=True, exist_ok=True)
        for index, group, page, states in plan:
            stem = f'{index:02d}-{safe_name(page.get("name") or page.get("id"))}'
            for si, state in enumerate(states):
                suffix = '' if si == 0 else f'--{safe_name(state.get("name") or state.get("id"))}'
                files[(vid, page.get('id'), state.get('id'))] = vdir / f'{stem}{suffix}.html'

    written = 0
    for version in versions:
        vid = version.get('id')
        nav = {}
        ordered = []
        for index, group, page, states in plan:
            nav[f'goto:{page.get("id")}'] = files[(vid, page.get('id'), states[0].get('id'))].name
            for st in states:
                file = files[(vid, page.get('id'), st.get('id'))].name
                nav[f'goto:{page.get("id")}/{st.get("id")}'] = file
                ordered.append((page, states, st, file))
        for position, (page, states, state, file) in enumerate(ordered):
            state_ids = [s.get('id') for s in states]
            tpl = find_screen(templates, page.get('id'), state.get('id'), vid, device, base_version, state_ids)
            if tpl is None:
                continue
            page_nav = dict(nav)
            for st in states:
                page_nav[f'state:{st.get("id")}'] = files[(vid, page.get('id'), st.get('id'))].name
            back_target = ordered[position - 1][3] if position > 0 else None
            target = files[(vid, page.get('id'), state.get('id'))]
            target.write_text(page_html(cfg, version, templates, device, page, state, tpl, page_nav, back_target), encoding='utf-8')
            written += 1

    spec_dir = out / '设计规范'
    spec_dir.mkdir(parents=True, exist_ok=True)
    for version in versions:
        vid = version.get('id')
        vname = version.get('name') or vid
        spec = docs.get(f'spec:{vid}') or '（原原型缺少该版本的设计规范，待补充）'
        (spec_dir / f'{vid}-{vname}.md').write_text(f'# 设计规范 · {vname}\n\n{spec}\n', encoding='utf-8')
        for index, group, page, states in plan:
            page_file = files[(vid, page.get('id'), states[0].get('id'))]
            doc = docs.get(f'page:{page.get("id")}') or '（原原型缺少该页的需求文档，待补充）'
            page_file.with_suffix('.md').write_text(f'# {page.get("name") or page.get("id")}\n\n{doc}\n', encoding='utf-8')

    if CSS_ASSET.exists():
        (out / 'assets').mkdir(parents=True, exist_ok=True)
        shutil.copyfile(CSS_ASSET, out / 'assets' / 'proto.css')

    lines = [f'# {cfg.get("title") or src.stem}']
    if cfg.get('subtitle'):
        lines += ['', str(cfg['subtitle'])]
    lines += ['', f'> 由旧版单文件原型 `{src.name}` 拆分而来。']
    if len(devices) > 1:
        lines += [f'> 原原型包含多个端（{"、".join(devices)}），拆分只保留主端「{device}」的页面。']
    lines += ['', '## 页面地图']
    for version in versions:
        vid = version.get('id')
        vname = version.get('name') or vid
        if multi_version:
            lines += ['', f'### {version.get("tag") or vid} · {vname}', '']
        else:
            lines += ['']
        spec_rel = f'设计规范/{vid}-{vname}.md'
        lines += [f'- 设计规范：[{spec_rel}]({spec_rel})', '', '| 序号 | 页面 | 状态 | 文件 |', '| --- | --- | --- | --- |']
        for index, group, page, states in plan:
            for state in states:
                file = files[(vid, page.get('id'), state.get('id'))]
                rel = file.relative_to(out).as_posix()
                lines.append(f'| {index} | {page.get("name") or page.get("id")} | {state.get("name") or state.get("id")} | [{rel}]({rel}) |')
    global_doc = docs.get('global') or ''
    if global_doc:
        lines += ['', '---', '', global_doc]
    (out / '00-总览.md').write_text('\n'.join(lines).strip() + '\n', encoding='utf-8')

    print(f'拆分完成：{written} 个页面 HTML → {out}')
    return check_dir(out)


if __name__ == '__main__':
    args = sys.argv[1:]
    if len(args) == 2 and args[0] == 'check':
        target = Path(args[1])
        sys.exit(check_dir(target) if target.is_dir() else check_legacy(target))
    if len(args) == 3 and args[0] == 'split':
        try:
            sys.exit(split(args[1], args[2]))
        except Exception as error:  # noqa: BLE001 - CLI 统一把异常转成退出码
            print(f'ERROR {error}')
            sys.exit(1)
    sys.exit(__doc__)
