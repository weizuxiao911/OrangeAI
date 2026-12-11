#!/usr/bin/env python3
"""prototype-design 工具。

  python3 proto.py build <数据片段或已有原型.html> <输出.html>   用最新运行时包裹数据块（新建 / 升级运行时）
  python3 proto.py check <原型.html>                            校验数据块，有错误时退出码为 1
"""
import json
import re
import sys
from pathlib import Path

BEGIN, END = '<!-- PROTO-DATA:BEGIN -->', '<!-- PROTO-DATA:END -->'
TEMPLATE = Path(__file__).resolve().parent.parent / 'assets' / 'template.html'
DEVICES = {'web', 'mp', 'h5', 'pad'}


def data_of(text):
    if BEGIN in text:
        return text.split(BEGIN, 1)[1].split(END, 1)[0]
    return text


def build(src, out):
    data = data_of(Path(src).read_text(encoding='utf-8'))
    head, rest = TEMPLATE.read_text(encoding='utf-8').split(BEGIN, 1)
    Path(out).write_text(f'{head}{BEGIN}\n{data.strip()}\n{END}{rest.split(END, 1)[1]}', encoding='utf-8')
    print(f'built {out}')


def attrs(tag):
    return dict(re.findall(r'([\w-]+)(?:="([^"]*)")?', tag))


def check(path):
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


def report(errors, warns, summary=''):
    for w in warns:
        print(f'WARN  {w}')
    for e in errors:
        print(f'ERROR {e}')
    print(f'{"FAIL" if errors else "OK"} {summary}')
    return 1 if errors else 0


if __name__ == '__main__':
    if len(sys.argv) == 4 and sys.argv[1] == 'build':
        build(sys.argv[2], sys.argv[3])
    elif len(sys.argv) == 3 and sys.argv[1] == 'check':
        sys.exit(check(sys.argv[2]))
    else:
        sys.exit(__doc__)
