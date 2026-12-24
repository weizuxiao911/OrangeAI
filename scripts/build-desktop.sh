#!/usr/bin/env bash
set -euo pipefail

# 构建 Tauri 托盘版 橙子AI.app（菜单栏常驻 + 内置 bun server）。
# 关键：bun 的 node_modules 是「.bun 实体 + 符号链接」布局，而 Tauri 复制 bundle
# resources 时会破坏符号链接，导致 server 启动即崩。因此把整个 runtime 打成 tar
# （tar 保留符号链接），Tauri 只复制这一个归档文件，壳启动时解压到数据目录。

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DESKTOP="$ROOT/apps/desktop"
STAGING="$DESKTOP/staging"
TAURI="$DESKTOP/src-tauri"
APP="$ROOT/橙子AI.app"
DIST="$ROOT/dist"

# 源码默认在 ~/Documents 下，macOS TCC 会让 tauri-build 写 ACL
# 文件时返回 EPERM。把编译目录放到应用根（不在受保护目录），
# 只把最终 dmg 拷回仓库。应用根可由 APP_ROOT 覆盖。
APP_ROOT="${APP_ROOT:-$HOME/.OrangeAI}"
BUILD_ROOT="${BUILD_DIR:-$APP_ROOT/build}"

cd "$ROOT"

echo "[1/5] typecheck"
(cd "$ROOT/apps" && bun run typecheck)

echo "[2/5] webapp build"
(cd "$ROOT/apps" && bun run webapp:build)

echo "[3/5] stage runtime into desktop/staging"
rm -rf "$STAGING"
mkdir -p "$STAGING/payload/app" "$STAGING/payload/runtime"

# 打包所需文件集，排除旧依赖垃圾与开发资产
# 出厂配置模板随 apps/server/resources/.config/opencode 一同打进包。
rsync -a \
  --exclude '橙子AI.app' \
  --exclude '.data' \
  --exclude '.cache' \
  --exclude '.git' \
  "$ROOT/apps/server" \
  "$ROOT/scripts/versions" \
  "$ROOT/apps/node_modules" \
  "$ROOT/apps/package.json" \
  "$ROOT/apps/bun.lock" \
  "$ROOT/apps/tsconfig.base.json" \
  "$STAGING/payload/app/"
rm -rf "$STAGING/payload/app/node_modules/.old_modules-"*
if [ "$(uname -s)" = "Darwin" ] && command -v swiftc >/dev/null 2>&1; then
  mkdir -p "$STAGING/payload/app/server/resources/computer-use"
  swiftc -O -o "$STAGING/payload/app/server/resources/computer-use/computer-use-helper" \
    "$ROOT/apps/server/src/computer/helper.swift" "$ROOT/apps/server/src/computer/main.swift"
  swiftc -O -emit-library -o "$STAGING/payload/app/server/resources/computer-use/computer-use-helper.dylib" \
    "$ROOT/apps/server/src/computer/helper.swift"
  codesign -f -s - "$STAGING/payload/app/server/resources/computer-use/computer-use-helper.dylib"
fi
mkdir -p "$STAGING/payload/app/webapp"
rsync -a "$ROOT/apps/web/dist" "$STAGING/payload/app/webapp/"

BUN="$(command -v bun)"
cp "$BUN" "$STAGING/payload/runtime/bun"
chmod +x "$STAGING/payload/runtime/bun"

# 打成 tar（保留符号链接），放到 src-tauri 下供 Tauri 作为单个资源复制
echo "  打包 runtime.tar（保留符号链接）..."
tar -C "$STAGING/payload" -cf "$TAURI/resources/runtime.tar" .
echo "  runtime.tar size: $(du -sh "$TAURI/resources/runtime.tar" | cut -f1)"

echo "[4/5] cargo tauri build (app) in $BUILD_ROOT"
mkdir -p "$BUILD_ROOT/desktop"
rsync -a --delete --exclude 'target' --exclude 'staging' --exclude 'launcher' "$TAURI/" "$BUILD_ROOT/desktop/src-tauri/"
rsync -a --delete "$DESKTOP/ui/" "$BUILD_ROOT/desktop/ui/"
cd "$BUILD_ROOT/desktop/src-tauri"
# 没有 Developer ID 证书时用 ad-hoc 签名把 Info.plist 与资源封进 bundle；
# 否则 Tauri 只保留链接器签名，下载后 macOS 会判「已损坏，无法打开」。
# 有 Developer ID 证书时直接：APPLE_SIGNING_IDENTITY="Developer ID Application: ..." bash scripts/build-desktop.sh
export APPLE_SIGNING_IDENTITY="${APPLE_SIGNING_IDENTITY:--}"
echo "  macOS signing identity: $APPLE_SIGNING_IDENTITY"
if ! cargo tauri build --bundles app; then
  echo "  app bundling failed; retrying once..."
  cargo tauri build --bundles app
fi
APP_BUILT="$BUILD_ROOT/desktop/src-tauri/target/release/bundle/macos/橙子AI.app"
if [ ! -d "$APP_BUILT" ]; then
  echo "tauri build 未产出 app bundle：$APP_BUILT" >&2
  exit 1
fi
if ! codesign --verify --deep --strict "$APP_BUILT" >/dev/null 2>&1; then
  echo "  app 签名校验失败，重新签名..."
  codesign --force --deep --options runtime --entitlements "$DESKTOP/src-tauri/Entitlements.plist" --sign "$APPLE_SIGNING_IDENTITY" "$APP_BUILT"
  codesign --verify --deep --strict "$APP_BUILT"
fi

LAUNCHER="$DESKTOP/launcher/首次打开橙子AI.command"
if [ ! -f "$LAUNCHER" ]; then
  echo "找不到绿色启动器：$LAUNCHER" >&2
  exit 1
fi
chmod +x "$LAUNCHER"

echo "[5/5] publish dmg (launcher + Applications link, no .app artifact)"
DMG_STAGE="$BUILD_ROOT/desktop/dmg-stage"
rm -rf "$DMG_STAGE"
mkdir -p "$DMG_STAGE" "$DIST"
/usr/bin/ditto "$APP_BUILT" "$DMG_STAGE/橙子AI.app"
ln -s /Applications "$DMG_STAGE/Applications"
cp "$LAUNCHER" "$DMG_STAGE/首次打开橙子AI.command"
chmod +x "$DMG_STAGE/首次打开橙子AI.command"
xattr -cr "$DMG_STAGE/橙子AI.app" "$DMG_STAGE/首次打开橙子AI.command" 2>/dev/null || true
rm -f "$DIST/橙子AI.dmg"
hdiutil create -volname "橙子AI" -srcfolder "$DMG_STAGE" -ov -format UDZO -imagekey zlib-level=9 "$DIST/橙子AI.dmg" >/dev/null
rm -rf "$DMG_STAGE"
VERSION="$(sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([0-9.]*\)".*/\1/p' "$ROOT/apps/package.json" | head -1)"
ARCH="$(uname -m)"
if [ "$ARCH" = "arm64" ]; then ARCH="aarch64"; fi
VERSIONED_NAME="OrangeAI_${VERSION}_${ARCH}.dmg"
mkdir -p "$BUILD_ROOT/desktop/src-tauri/target/release/bundle/dmg"
cp "$DIST/橙子AI.dmg" "$BUILD_ROOT/desktop/src-tauri/target/release/bundle/dmg/$VERSIONED_NAME"
# 发布资产名直接生成到 dist，并附 SHA-256 校验文件（应用内更新读取 GitHub Release 的 digest）
cp "$DIST/橙子AI.dmg" "$DIST/$VERSIONED_NAME"
(cd "$DIST" && shasum -a 256 "$VERSIONED_NAME" > "$VERSIONED_NAME.sha256")
echo "built $DIST/橙子AI.dmg ($(du -sh "$DIST/橙子AI.dmg" | cut -f1))"
echo "release asset: $DIST/$VERSIONED_NAME"
echo "checksum: $DIST/$VERSIONED_NAME.sha256"

# 本地打包只交付 dmg：清理旧版本留在仓库根的 .app，以及构建目录里的中间 .app。
rm -rf "$APP"
if compgen -G "$BUILD_ROOT/desktop/src-tauri/target/release/bundle/macos/*.app" > /dev/null; then
  rm -rf "$BUILD_ROOT/desktop/src-tauri/target/release/bundle/macos"/*.app
fi
echo "removed .app artifacts (dmg is the only local output)"
