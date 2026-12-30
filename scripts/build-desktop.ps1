# 橙子AI · Windows 本地打包：Tauri NSIS 安装包（exe）
#
#   powershell -ExecutionPolicy Bypass -File scripts\build-desktop.ps1
#
# 产出：dist\橙子AI-setup.exe（NSIS 安装器，内含 runtime 归档 + bun）。
# 与 macOS 版 build-desktop.sh 对齐：typecheck → webapp build → 组装 runtime → tauri build → 拷回 dist。
#
# 说明：
# - runtime 用 tar 归档打进安装包（对齐 macOS 方案），壳首次启动解压到应用根 runtime/。
#   Windows 下 node_modules 是真实目录（无 bun 符号链接布局），bsdtar 直接可打包。
# - 编译目录默认在 $env:APP_ROOT\build（避免带空格的源码路径干扰 cargo）。
# 应用根可由 APP_ROOT 覆盖。
#Requires -Version 5.1
[CmdletBinding()]
param(
    # 复用上次 staging（webapp 构建产物与依赖不变时，跳过 typecheck / webapp build / 拷贝，只刷新内置 bun）
    [switch]$ReuseStaging,
    # 沿用现有 resources/runtime.tar（staging 内容没变时省掉重新打包）
    [switch]$SkipTar
)
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

# rustup 默认写入 %USERPROFILE%\.cargo\bin；当前会话 PATH 未必已刷新，显式补上
$env:Path = "$env:USERPROFILE\.cargo\bin;$env:Path"
if (-not (Get-Command cargo -ErrorAction SilentlyContinue)) { throw "cargo 不可用，请先安装 Rust（MSVC 工具链）" }

function Say([string]$Message) {
    Write-Host "[橙子AI] $Message" -ForegroundColor Yellow
}

function Copy-Tree([string]$From, [string]$To) {
    New-Item -ItemType Directory -Force -Path $To | Out-Null
    # robocopy 支持超过 260 字符的长路径（bun 隔离安装布局 .bun 下路径很深），Copy-Item 会失败
    & robocopy $From $To /E /COPY:DAT /DCOPY:DAT /R:1 /W:1 /NFL /NDL /NJH /NJS /NP | Out-Null
    $result = $LASTEXITCODE
    $global:LASTEXITCODE = 0
    if ($result -ge 8) { throw "复制失败（robocopy exit=$result）：$From -> $To" }
}

function Remove-Tree([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path)) { return }
    $full = (Resolve-Path -LiteralPath $Path).Path
    # cmd rmdir 配 \\?\ 前缀可删除超过 260 字符的长路径目录树
    & cmd /c "rmdir /s /q `"\\?\$full`"" | Out-Null
    if (Test-Path -LiteralPath $Path) { Remove-Item -Recurse -Force -LiteralPath $Path }
}

$Root = Split-Path -Parent (Split-Path -Parent $PSCommandPath)
$Desktop = Join-Path $Root "apps\desktop"
$Staging = Join-Path $Desktop "staging"
$Tauri = Join-Path $Desktop "src-tauri"
$Dist = Join-Path $Root "dist"

$AppRoot = if ($env:APP_ROOT) { $env:APP_ROOT } else { "D:\.OrangeAI" }
$BuildRoot = if ($env:BUILD_DIR) { $env:BUILD_DIR } else { (Join-Path $AppRoot "build") }

$Reusable = $ReuseStaging -and (Test-Path (Join-Path $Staging "payload\app\server\src\index.ts"))

if ($Reusable) {
    Say "1/3 复用 staging（-ReuseStaging），刷新内置 bun"
} else {
    Say "1/5 typecheck"
    Push-Location (Join-Path $Root "apps")
    try {
        bun run typecheck
        if ($LASTEXITCODE -ne 0) { throw "typecheck 失败" }

        Say "2/5 webapp build"
        bun run webapp:build
        if ($LASTEXITCODE -ne 0) { throw "webapp 构建失败" }
    } finally {
        Pop-Location
    }

    Say "3/5 组装 staging（payload/app + payload/runtime）"
    if (Test-Path $Staging) { Remove-Tree $Staging }
    $Payload = Join-Path $Staging "payload"
    New-Item -ItemType Directory -Force -Path (Join-Path $Payload "app"), (Join-Path $Payload "runtime") | Out-Null

    # 打包所需文件集（对齐 build-desktop.sh 的 rsync 白名单，排除开发资产与数据目录）
    $AppTarget = Join-Path $Payload "app"
    Copy-Tree (Join-Path $Root "apps\server") (Join-Path $AppTarget "server")
    Copy-Tree (Join-Path $Root "scripts\versions") (Join-Path $AppTarget "versions")
    Copy-Tree (Join-Path $Root "apps\node_modules") (Join-Path $AppTarget "node_modules")
    foreach ($file in @("package.json", "bun.lock", "package-lock.json", "tsconfig.base.json")) {
        $src = Join-Path $Root "apps\$file"
        if (Test-Path $src) { Copy-Item $src $AppTarget }
    }
    Copy-Tree (Join-Path $Root "apps\web\dist") (Join-Path $AppTarget "webapp\dist")
}

# 内置 bun：PATH 里常只有垫片脚本（.ps1/.cmd/sh），真实 exe 在 npm 包 node_modules\bun\bin\ 下。
# 从垫片所在目录解析；再用体积守卫（>1MB）兜底过滤一切误命中的垫片。
$shim = (Get-Command bun -ErrorAction SilentlyContinue | Select-Object -First 1).Source
$bunCandidates = @()
if ($shim) { $bunCandidates += Join-Path (Split-Path -Parent $shim) "node_modules\bun\bin\bun.exe" }
# npm -g 的 bun（npm prefix 可能不在 PATH 前列）
if (Get-Command npm -ErrorAction SilentlyContinue) {
    $npmGlobal = (npm prefix -g)
    if ($npmGlobal) { $bunCandidates += Join-Path $npmGlobal "node_modules\bun\bin\bun.exe" }
}
$bunCandidates += (Get-Command bun -CommandType Application -ErrorAction SilentlyContinue |
    Where-Object { $_.Extension -eq ".exe" }).Source
$bun = $bunCandidates |
    Where-Object { $_ -and (Test-Path $_) -and ((Get-Item $_).Length -gt 1MB) } |
    Select-Object -First 1
if (-not $bun) { throw "找不到 bun.exe（解析不到真实二进制，检查 bun 安装方式）" }

# BigInt 冒烟测试：Bun 1.4.0 Windows 有「BigInt 移位过早上限」的 bug，
# 会炸掉 server 启动链（psychoscript 的 1n << 2**20）。不过关就换 npm 最新版。
# 注意：$ErrorActionPreference = "Stop" 下 stderr 合流会抛异常，冒烟期间临时降级。
$ErrorActionPreference = "Continue"
$smoke = & $bun -e "console.log(typeof (1n << BigInt(1 << 20)))" 2>&1 | Out-String
$ErrorActionPreference = "Stop"
if ($smoke -notmatch "bigint") {
    Say "bun $((& $bun --version 2>&1) -join ' ') 未通过 BigInt 冒烟测试，改用 npm 最新版 bun"
    $bunPkg = Join-Path $Staging "bun-pkg"
    npm install --prefix $bunPkg bun@latest --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw "npm 安装 bun 失败" }
    $bun = Join-Path $bunPkg "node_modules\bun\bin\bun.exe"
    if (-not (Test-Path $bun)) { throw "npm 版 bun.exe 不存在" }
    $ErrorActionPreference = "Continue"
    $smoke = & $bun -e "console.log(typeof (1n << BigInt(1 << 20)))" 2>&1 | Out-String
    $ErrorActionPreference = "Stop"
    if ($smoke -notmatch "bigint") { throw "npm 最新版 bun 仍未通过 BigInt 冒烟测试" }
}
$Payload = Join-Path $Staging "payload"
Copy-Item $bun (Join-Path $Payload "runtime\bun.exe") -Force
Say "  内置 bun：$bun"

# 打成 runtime.tar，供 Tauri 作为单个资源复制进安装包
$TarPath = Join-Path $Tauri "resources\runtime.tar"
if ($SkipTar -and (Test-Path $TarPath)) {
    Say "  跳过 runtime.tar 打包（-SkipTar，沿用现有归档）"
} else {
    Say "  打包 runtime.tar..."
    $ResourcesDir = Join-Path $Tauri "resources"
    New-Item -ItemType Directory -Force -Path $ResourcesDir | Out-Null
    tar -C $Payload -cf $TarPath .
    if ($LASTEXITCODE -ne 0) { throw "runtime.tar 打包失败" }
}
$tarSize = [math]::Round((Get-Item $TarPath).Length / 1MB, 1)
Say "  runtime.tar size: ${tarSize} MB"

Say "$(if ($Reusable) { '2/3' } else { '4/5' }) cargo tauri build（NSIS）在 $BuildRoot"
$BuildTauri = Join-Path $BuildRoot "desktop\src-tauri"
if (Test-Path $BuildTauri) {
    # 重建编译目录，但保留 target/（cargo 增量缓存）
    Get-ChildItem $BuildTauri -Force | Where-Object { $_.Name -ne "target" } | Remove-Item -Recurse -Force
}
New-Item -ItemType Directory -Force -Path $BuildTauri | Out-Null
Copy-Tree $Tauri $BuildTauri
$BuildUi = Join-Path $BuildRoot "desktop\ui"
if (Test-Path $BuildUi) { Remove-Item -Recurse -Force $BuildUi }
Copy-Tree (Join-Path $Desktop "ui") $BuildUi

Push-Location $BuildTauri
try {
    # Tauri CLI：优先本机 cargo tauri，否则用 npm 分发的预编译 CLI（bunx）
    $cargoTauri = Get-Command "cargo-tauri" -ErrorAction SilentlyContinue
    $cargoHomeTauri = Join-Path $env:USERPROFILE ".cargo\bin\cargo-tauri.exe"
    if ($cargoTauri -or (Test-Path $cargoHomeTauri)) {
        cargo tauri build --bundles nsis
    } else {
        bunx @tauri-apps/cli@2.11.4 build --bundles nsis
    }
    if ($LASTEXITCODE -ne 0) { throw "tauri build 失败" }
} finally {
    Pop-Location
}

Say "$(if ($Reusable) { '3/3' } else { '5/5' }) 发布 exe 到 dist"
# bundle 目录会累积历次版本的 setup exe，必须取最新生成的那份
$Bundle = Get-ChildItem (Join-Path $BuildTauri "target\release\bundle\nsis") -Filter "*.exe" -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $Bundle) { throw "tauri build 未产出 NSIS 安装包" }
New-Item -ItemType Directory -Force -Path $Dist | Out-Null
Copy-Item $Bundle.FullName (Join-Path $Dist "橙子AI-setup.exe") -Force
$exeSize = [math]::Round((Get-Item (Join-Path $Dist "橙子AI-setup.exe")).Length / 1MB, 1)
Say "built $Dist\橙子AI-setup.exe (${exeSize} MB)"

# 发布资产名（应用内更新按文件名匹配架构 + setup.exe）与 SHA-256 校验文件
$PkgVersion = (Get-Content (Join-Path $Root "apps\package.json") -Raw | ConvertFrom-Json).version
$ArchName = if ($env:PROCESSOR_ARCHITECTURE -eq "ARM64") { "arm64" } else { "x64" }
$VersionedName = "OrangeAI_${PkgVersion}_${ArchName}-setup.exe"
Copy-Item (Join-Path $Dist "橙子AI-setup.exe") (Join-Path $Dist $VersionedName) -Force
$Hash = (Get-FileHash -Algorithm SHA256 (Join-Path $Dist $VersionedName)).Hash.ToLowerInvariant()
"$Hash  $VersionedName" | Set-Content -Encoding ASCII -Path (Join-Path $Dist "$VersionedName.sha256")
Say "release asset: $Dist\$VersionedName (+ .sha256)"
