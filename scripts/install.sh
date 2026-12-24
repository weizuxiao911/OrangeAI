#!/usr/bin/env bash
# 橙子AI · macOS 一键安装
#
#   curl -fsSL https://raw.githubusercontent.com/weizuxiao911/OrangeAI/dev/scripts/install.sh | bash
#
# 环境变量：
#   ORANGEAI_REPO     GitHub 仓库，默认 weizuxiao911/OrangeAI
#   ORANGEAI_VERSION  Release tag；默认 auto（按当前平台和架构选最新版本）
#   ORANGEAI_DMG      本地 dmg 路径（跳过下载，便于测试）
set -euo pipefail

REPO="${ORANGEAI_REPO:-weizuxiao911/OrangeAI}"
VERSION="${ORANGEAI_VERSION:-auto}"

say() { printf '\033[1;33m[橙子AI]\033[0m %s\n' "$*"; }
fail() { printf '\033[1;31m[橙子AI]\033[0m %s\n' "$*" >&2; exit 1; }

[[ "$(uname -s)" == "Darwin" ]] || fail "这个脚本只支持 macOS。Windows 请使用 install.ps1。"

case "$(uname -m)" in
  arm64) ARCH_PATTERN='arm64|aarch64' ;;
  x86_64) ARCH_PATTERN='x86_64|x64|intel' ;;
  *) ARCH_PATTERN='' ;;
esac

tmp="$(mktemp -d "${TMPDIR:-/tmp}/orangeai.XXXXXX")"
mounted=""
cleanup() {
  if [[ -n "$mounted" ]]; then hdiutil detach "$mounted" >/dev/null 2>&1 || true; fi
  rm -rf "$tmp"
}
trap cleanup EXIT

dmg="${ORANGEAI_DMG:-}"

if [[ -z "$dmg" ]]; then
  if [[ "$VERSION" == "auto" ]]; then
    # tag 格式为 <platform>-<arch>-v<version>，按当前平台+架构筛选，取版本最大的。
    arch_tag="$(uname -m)"
    case "$arch_tag" in
      arm64) arch_tag='arm64' ;;
      x86_64) arch_tag='amd64' ;;
    esac
    say "读取 Release：$REPO@macos-$arch_tag"
    all="$(curl -fsSL -H 'Accept: application/vnd.github+json' -H 'User-Agent: orangeai-install' \
      "https://api.github.com/repos/$REPO/releases?per_page=100")" \
      || fail "无法读取 Release。请检查网络，或到 https://github.com/$REPO/releases 手动下载。"
    # 从 tag_name 中挑出匹配 macos-<arch>-v<数字.数字.数字> 的行，按版本排序取最大。
    best="$(printf '%s' "$all" \
      | grep -o '"tag_name"[[:space:]]*:[[:space:]]*"macos-'"$arch_tag"'-v[0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*"' \
      | sed 's/.*"macos-.*-v//; s/"$//' \
      | sort -t. -k1,1n -k2,2n -k3,3n | tail -1 || true)"
    [[ -n "$best" ]] || fail "没有找到 macos-$arch_tag 的 Release。可先到 https://github.com/$REPO/releases 查看；也可用 ORANGEAI_VERSION 指定 tag。"
    a="${best%%.*}"; rest="${best#*.}"; b="${rest%%.*}"; c="${rest##*.}"
    VERSION="macos-$arch_tag-v$a.$b.$c"
    say "选定版本：$VERSION"
    json="$(curl -fsSL -H 'Accept: application/vnd.github+json' -H 'User-Agent: orangeai-install' \
      "https://api.github.com/repos/$REPO/releases/tags/$VERSION")" \
      || fail "无法读取 Release $VERSION。"
  else
    say "读取 Release：$REPO@$VERSION"
    json="$(curl -fsSL -H 'Accept: application/vnd.github+json' -H 'User-Agent: orangeai-install' \
      "https://api.github.com/repos/$REPO/releases/tags/$VERSION")" \
      || fail "无法读取 Release $VERSION。请检查 tag 是否正确，或到 https://github.com/$REPO/releases 手动下载。"
  fi

  urls="$(printf '%s' "$json" \
    | grep -o '"browser_download_url"[[:space:]]*:[[:space:]]*"[^"]*"' \
    | sed 's/.*"\(https[^"]*\)"$/\1/')"

  # 优先按架构匹配 dmg 文件名（含 macos-<arch>），否则退回任意 dmg。
  dmg="$(printf '%s\n' "$urls" | grep -i '\.dmg$' | grep -i "$arch_tag" | head -1 || true)"
  if [[ -z "$dmg" && -n "$ARCH_PATTERN" ]]; then
    dmg="$(printf '%s\n' "$urls" | grep -i '\.dmg$' | grep -E -i "$ARCH_PATTERN" | head -1 || true)"
  fi
  if [[ -z "$dmg" ]]; then
    dmg="$(printf '%s\n' "$urls" | grep -i '\.dmg$' | head -1 || true)"
  fi
  [[ -n "$dmg" ]] || fail "Release 里没有 dmg。可以改用源码安装：git clone 后 bun install && bun run start。"

  say "下载 $(basename "$dmg")"
  curl -fL --progress-bar -o "$tmp/app.dmg" "$dmg" || fail "下载失败。"
  downloaded="$tmp/app.dmg"

  # 发布同时上传 <dmg>.sha256 时校验安装包；旧版本没有校验资产则跳过
  sha_url="$(printf '%s\n' "$urls" | grep -i '\.dmg\.sha256$' | grep -i "$(basename "$dmg")" | head -1 || true)"
  if [[ -n "$sha_url" ]]; then
    curl -fsSL -o "$tmp/app.dmg.sha256" "$sha_url" || fail "下载校验文件失败。"
    expected="$(awk 'NR==1 {print tolower($1)}' "$tmp/app.dmg.sha256")"
    actual="$(shasum -a 256 "$downloaded" | awk '{print tolower($1)}')"
    [[ -n "$expected" && "$expected" == "$actual" ]] || fail "安装包校验失败（SHA-256 不匹配），已中止。"
    say "SHA-256 校验通过"
  else
    say "该版本未提供 .sha256 校验文件，跳过校验"
  fi
else
  say "使用本地 dmg：$dmg"
  downloaded="$dmg"
fi

say "挂载安装包"
mountpoint="$tmp/mnt"
mkdir -p "$mountpoint"
hdiutil attach "$downloaded" -nobrowse -readonly -mountpoint "$mountpoint" >/dev/null || fail "挂载 dmg 失败。"
mounted="$mountpoint"

app="$(find "$mountpoint" -maxdepth 1 -name '*.app' -print -quit)"
[[ -n "$app" ]] || fail "dmg 里没有找到 .app。"

name="$(basename "$app")"
target="/Applications/$name"
if [[ ! -w /Applications ]]; then
  target="$HOME/Applications/$name"
  mkdir -p "$HOME/Applications"
fi

if [[ -e "$target" ]]; then
  say "替换旧版本：$target"
  rm -rf "$target"
fi
say "安装到 $target"
ditto "$app" "$target" || fail "复制失败。可以手动把 dmg 里的应用拖进「应用程序」。"

xattr -dr com.apple.quarantine "$target" 2>/dev/null || true

hdiutil detach "$mountpoint" >/dev/null 2>&1 || true
mounted=""

say "完成，正在启动。"
open "$target" || true

cat <<'EOF'

如果系统仍提示「无法验证开发者」：
  系统设置 → 隐私与安全性 → 仍要打开
  或右键应用图标 → 打开

应用根：~/.OrangeAI（可用 APP_ROOT 覆盖）
项目目录：应用根下 projects/
EOF
