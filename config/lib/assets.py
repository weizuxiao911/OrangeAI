"""通用本地资产定位（Python 侧）。

与 assets.sh 共用同一套约定：显式环境变量 CHENGZI_<KIND>_HOME →
共享登记 ~/.config/橙子AI/assets/<kind> → 默认资产根 → 数据根 →
当前目录及本文件所在配置根向上的 .data/<kind> → 调用方额外候选。

这个文件只负责“路径”，不判断资产是否完整；就绪判定由调用方传入。
解析到可用目录时会写入共享登记，之后从任何工作目录都能复用。
"""

from __future__ import annotations

import os
import sys
from pathlib import Path
from typing import Callable, Iterable

DEFAULT_READY: Callable[[Path], bool] = lambda path: path.is_dir()


def _env(name: str) -> str:
    return os.environ.get(name, "")


def registry_dir() -> Path:
    custom = _env("CHENGZI_ASSETS_REGISTRY")
    if custom:
        return Path(custom)
    base = _env("XDG_CONFIG_HOME") or str(Path.home() / ".config")
    return Path(base) / "橙子AI" / "assets"


def registry_file(kind: str) -> Path:
    return registry_dir() / kind


def registered_home(kind: str) -> str:
    try:
        lines = registry_file(kind).read_text(encoding="utf-8").splitlines()
        return lines[0].strip() if lines else ""
    except OSError:
        return ""


def register(kind: str, target: str | Path) -> None:
    path = Path(target)
    if not kind or not path:
        return
    try:
        registry_dir().mkdir(parents=True, exist_ok=True)
        registry_file(kind).write_text(f"{path}\n", encoding="utf-8")
    except OSError:
        # 登记失败不影响本次解析。
        pass


def env_home(kind: str) -> str:
    name = "CHENGZI_" + kind.upper().replace("-", "_") + "_HOME"
    return _env(name)


def default_root() -> Path:
    custom = _env("CHENGZI_ASSETS_HOME")
    if custom:
        return Path(custom)
    data = _env("CHENGZI_DATA_ROOT")
    if data:
        return Path(data) / "assets"
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / "橙子AI" / "assets"
    return Path.home() / ".local" / "share" / "橙子AI" / "assets"


def _ancestors(start: Path) -> Iterable[Path]:
    current = start.resolve()
    while current != current.parent:
        yield current
        current = current.parent


def candidates(kind: str, *extra: str | Path) -> list[str]:
    result: list[str] = []

    def emit(value: str | Path | None) -> None:
        text = str(value) if value else ""
        if text and text not in result:
            result.append(text)

    emit(env_home(kind))
    emit(registered_home(kind))
    emit(default_root() / kind)
    data = _env("CHENGZI_DATA_ROOT")
    if data:
        emit(Path(data) / kind)
    for root in _ancestors(Path.cwd()):
        emit(root / ".data" / kind)
    for root in _ancestors(Path(__file__)):
        emit(root / ".data" / kind)
    for item in extra:
        emit(item)
    return result


def home(
    kind: str,
    ready: Callable[[Path], bool] | None = None,
    *extra: str | Path,
    stick: bool = True,
) -> str:
    """返回第一个可用候选；都不可用时返回最高优先级候选。"""
    check = ready or DEFAULT_READY
    first = ""
    for candidate in candidates(kind, *extra):
        if not first:
            first = candidate
        if not check(Path(candidate)):
            continue
        if stick and not registered_home(kind):
            register(kind, candidate)
        return candidate
    return first


def cli(argv: list[str]) -> int:
    command = argv[0] if argv else "resolve"
    rest = argv[1:]
    if command == "resolve":
        if not rest:
            print("用法: assets.py resolve <kind>", file=sys.stderr)
            return 1
        print(home(rest[0], stick=False), end="")
        return 0
    if command == "candidates":
        if not rest:
            print("用法: assets.py candidates <kind>", file=sys.stderr)
            return 1
        print("\n".join(candidates(rest[0])))
        return 0
    if command == "path":
        if not rest:
            print("用法: assets.py path <kind>", file=sys.stderr)
            return 1
        print(registry_file(rest[0]), end="")
        return 0
    print("用法: assets.py resolve|candidates|path <kind>", file=sys.stderr)
    return 1


if __name__ == "__main__":
    raise SystemExit(cli(sys.argv[1:]))
