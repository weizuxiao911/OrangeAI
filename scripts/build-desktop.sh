#!/usr/bin/env bash
set -euo pipefail

# 构建 Tauri 托盘版 橙子AI.app（菜单栏常驻 + 内置 bun server）。
# 关键：bun 的 node_modules 是「.bun 实体 + 符号链接」布局，而 Tauri 复制 bundle
# resources 时会破坏符号链接，导致 server 启动即崩。因此把整个 runtime 打成 tar
# （tar 保留符号链接），Tauri 只复制这一个归档文件，壳启动时解压到数据目录。

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DESKTOP="$ROOT/desktop"
STAGING="$DESKTOP/staging"
TAURI="$DESKTOP/src-tauri"
APP="$ROOT/橙子AI.app"

# 源码默认在 ~/Documents 下，macOS TCC 会让 tauri-build 写 ACL
# 文件时返回 EPERM。把编译目录放到应用数据根（不在受保护目录），
# 只把最终 dmg 拷回仓库。
DATA_ROOT="${CHENGZI_DATA_ROOT:-$HOME/Library/Application Support/橙子AI}"
if [ "$(uname -s)" != "Darwin" ]; then
  DATA_ROOT="${CHENGZI_DATA_ROOT:-$HOME/.cache/橙子AI}"
fi
BUILD_ROOT="${CHENGZI_BUILD_DIR:-$DATA_ROOT/build}"

cd "$ROOT"

echo "[1/5] typecheck"
bun run typecheck

echo "[2/5] webapp build"
bun run webapp:build

echo "[3/5] stage runtime into desktop/staging"
rm -rf "$STAGING"
mkdir -p "$STAGING/payload/app" "$STAGING/payload/runtime"

# 与 build-macos-app.sh 一致的文件集，排除旧依赖垃圾与开发资产
rsync -a \
  --exclude '橙子AI.app' \
  --exclude '.data' \
  --exclude '.cache' \
  --exclude '.git' \
  --exclude 'prototype' \
  --exclude 'docs' \
  --exclude 'scripts' \
  --exclude 'webapp/src' \
  --exclude 'webapp/node_modules' \
  --exclude 'webapp/public' \
  "$ROOT/server" \
  "$ROOT/config" \
  "$ROOT/versions" \
  "$ROOT/node_modules" \
  "$ROOT/package.json" \
  "$ROOT/bun.lock" \
  "$ROOT/tsconfig.base.json" \
  "$STAGING/payload/app/"
rm -rf "$STAGING/payload/app/node_modules/.old_modules-"*
mkdir -p "$STAGING/payload/app/webapp"
rsync -a "$ROOT/webapp/dist" "$STAGING/payload/app/webapp/"

BUN="$(command -v bun)"
cp "$BUN" "$STAGING/payload/runtime/bun"
chmod +x "$STAGING/payload/runtime/bun"

# 打成 tar（保留符号链接），放到 src-tauri 下供 Tauri 作为单个资源复制
echo "  打包 runtime.tar（保留符号链接）..."
tar -C "$STAGING/payload" -cf "$TAURI/resources/runtime.tar" .
echo "  runtime.tar size: $(du -sh "$TAURI/resources/runtime.tar" | cut -f1)"

echo "[4/5] cargo tauri build in $BUILD_ROOT"
mkdir -p "$BUILD_ROOT/desktop"
rsync -a --delete --exclude 'target' --exclude 'staging' "$TAURI/" "$BUILD_ROOT/desktop/src-tauri/"
rsync -a --delete "$DESKTOP/ui/" "$BUILD_ROOT/desktop/ui/"
cd "$BUILD_ROOT/desktop/src-tauri"
if ! cargo tauri build --bundles dmg; then
  echo "  dmg bundling failed; retrying once..."
  cargo tauri build --bundles dmg
fi

echo "[5/5] publish dmg (no .app artifact)"
DMG="$(find "$BUILD_ROOT/desktop/src-tauri/target/release/bundle/dmg" -maxdepth 1 -name '*.dmg' -type f 2>/dev/null | head -1)"
if [ -z "$DMG" ]; then
  echo "tauri build 未产出 dmg" >&2
  exit 1
fi
cp "$DMG" "$ROOT/橙子AI.dmg"
echo "built $ROOT/橙子AI.dmg ($(du -sh "$ROOT/橙子AI.dmg" | cut -f1))"

# 本地打包只交付 dmg：清理旧版本留在仓库根的 .app，以及构建目录里的中间 .app。
rm -rf "$APP"
if compgen -G "$BUILD_ROOT/desktop/src-tauri/target/release/bundle/macos/*.app" > /dev/null; then
  rm -rf "$BUILD_ROOT/desktop/src-tauri/target/release/bundle/macos"/*.app
fi
echo "removed .app artifacts (dmg is the only local output)"
