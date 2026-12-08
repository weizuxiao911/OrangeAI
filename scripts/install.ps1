# 橙子AI · Windows 一键安装（本地服务 + 浏览器）
#
#   powershell -ExecutionPolicy Bypass -c "irm https://raw.githubusercontent.com/weizuxiao911/OrangeAI/dev/scripts/install.ps1 | iex"
#
# 环境变量：
#   ORANGEAI_REPO     GitHub 仓库，默认 weizuxiao911/OrangeAI
#   ORANGEAI_VERSION  Release tag，默认 auto（按 windows-<arch> 选最新）
#
#Requires -Version 5.1
[CmdletBinding()]
param(
    [string]$Repo = $(if ($env:ORANGEAI_REPO) { $env:ORANGEAI_REPO } else { "weizuxiao911/OrangeAI" }),
    [string]$Version = $(if ($env:ORANGEAI_VERSION) { $env:ORANGEAI_VERSION } else { "latest" }),
    [switch]$NoLaunch
)

$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$ProgressPreference = "SilentlyContinue"

function Say([string]$Message) {
    Write-Host "[橙子AI] $Message" -ForegroundColor Yellow
}
function Fail([string]$Message) {
    Write-Host "[橙子AI] $Message" -ForegroundColor Red
    exit 1
}

if (-not $IsWindows -and $env:OS -ne "Windows_NT") {
    Fail "这个脚本只支持 Windows。macOS 请使用 install.sh。"
}

# 应用根：APP_ROOT 覆盖 > D:/.OrangeAI（D 盘存在）> %USERPROFILE%/.OrangeAI
if ($env:APP_ROOT) {
    $Root = $env:APP_ROOT
} elseif (Test-Path "D:\") {
    $Root = "D:\.OrangeAI"
} else {
    $Root = Join-Path $env:USERPROFILE ".OrangeAI"
}
$AppDir = Join-Path $Root "app"
$DataDir = Join-Path $Root "data"
$Workspace = Join-Path $DataDir "workspaces"
$Launcher = Join-Path $Root "Start-OrangeAI.cmd"

New-Item -ItemType Directory -Force -Path $Root, $DataDir, $Workspace | Out-Null

# 1. Bun
$bun = Get-Command bun -ErrorAction SilentlyContinue
if (-not $bun) {
    Say "未找到 Bun，开始安装…"
    $bunHome = Join-Path $env:USERPROFILE ".bun\bin"
    if (-not (Test-Path (Join-Path $bunHome "bun.exe"))) {
        & powershell -NoProfile -ExecutionPolicy Bypass -Command "irm bun.sh/install.ps1 | iex"
        if ($LASTEXITCODE -ne 0) { Fail "Bun 安装失败，请手动安装后重试：https://bun.sh" }
    }
    $env:Path = "$bunHome;$env:Path"
    $bun = Get-Command bun -ErrorAction SilentlyContinue
    if (-not $bun) { Fail "Bun 安装后仍不可用，请重开终端再试。路径：$bunHome" }

    $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
    if ($userPath -notlike "*$bunHome*") {
        [Environment]::SetEnvironmentVariable("Path", "$userPath;$bunHome", "User")
    }
}
Say "Bun：$((& bun --version))"

# 2. 源码包
$headers = @{ "User-Agent" = "orangeai-install"; "Accept" = "application/vnd.github+json" }

# GitHub 全仓库只有一个 Latest 标签，平台版本必须按 tag 自行解析。
$archRaw = if ($env:PROCESSOR_ARCHITECTURE) { $env:PROCESSOR_ARCHITECTURE.ToUpperInvariant() } else { "" }
$Arch = if ($archRaw -eq "ARM64") { "arm64" } else { "amd64" }

$tag = $Version
if ($Version -eq "latest") {
    Say "查询 windows-$Arch 最新版本…"
    $releases = Invoke-RestMethod -Uri "https://api.github.com/repos/$Repo/releases?per_page=100" -Headers $headers
    $best = $null
    foreach ($item in $releases) {
        if ($item.tag_name -match "^windows-$Arch-v(\d+)\.(\d+)\.(\d+)$") {
            $candidate = [pscustomobject]@{
                Tag = $item.tag_name
                Version = [version]("{0}.{1}.{2}" -f $matches[1], $matches[2], $matches[3])
            }
            if ($null -eq $best -or $candidate.Version -gt $best.Version) { $best = $candidate }
        }
    }
    if ($null -eq $best) {
        Fail "没有找到 windows-$Arch 的 Release。可到 https://github.com/$Repo/releases 查看，或用 ORANGEAI_VERSION 指定 tag。"
    }
    $tag = $best.Tag
}

Say "读取 Release：$Repo@$tag"
$api = "https://api.github.com/repos/$Repo/releases/tags/$tag"
try {
    $release = Invoke-RestMethod -Uri $api -Headers $headers
} catch {
    Fail "无法读取 Release。请检查网络，或到 https://github.com/$Repo/releases 手动下载源码。"
}
$zipUrl = $release.zipball_url
if (-not $zipUrl) { Fail "Release 没有源码包地址。" }

$tmp = Join-Path $env:TEMP ("orangeai-" + [Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Force -Path $tmp | Out-Null
$zip = Join-Path $tmp "source.zip"

try {
    Say "下载源码包…"
    Invoke-WebRequest -Uri $zipUrl -Headers $headers -OutFile $zip
    Expand-Archive -Path $zip -DestinationPath $tmp -Force

    $source = Get-ChildItem -Path $tmp -Directory | Select-Object -First 1
    if (-not $source) { Fail "源码包解压失败。" }

    if (Test-Path $AppDir) {
        Say "更新安装目录…"
        Remove-Item -Recurse -Force $AppDir
    }
    Move-Item -Path $source.FullName -Destination $AppDir
} finally {
    Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
}

# 3. 构建 webapp
Say "安装依赖（首次可能需要几分钟）…"
Push-Location $AppDir
try {
    & bun install
    if ($LASTEXITCODE -ne 0) { Fail "bun install 失败。" }
    Say "构建 webapp…"
    & bun run webapp:build
    if ($LASTEXITCODE -ne 0) { Fail "webapp 构建失败。" }
} finally {
    Pop-Location
}

# 4. 启动脚本 + 快捷方式
$launcherBody = @"
@echo off
title 橙子AI
set "DATA_DIR=$DataDir"
cd /d "$AppDir"
start "" "http://127.0.0.1:34096/"
bun server\src\index.ts
echo.
echo 橙子AI已停止。按任意键关闭窗口。
pause >nul
"@
Set-Content -Path $Launcher -Value $launcherBody -Encoding OEM

$shell = New-Object -ComObject WScript.Shell
foreach ($dir in @(
        (Join-Path ([Environment]::GetFolderPath("Programs")) "橙子AI.lnk"),
        (Join-Path ([Environment]::GetFolderPath("Desktop")) "橙子AI.lnk")
    )) {
    $shortcut = $shell.CreateShortcut($dir)
    $shortcut.TargetPath = "cmd.exe"
    $shortcut.Arguments = "/c `"$Launcher`""
    $shortcut.WorkingDirectory = $Root
    $shortcut.Description = "橙子AI工作台"
    $shortcut.Save()
}

Say "安装完成：$AppDir"
Say "数据目录：$DataDir"

if (-not $NoLaunch) {
    Say "启动本地服务…"
    Start-Process -FilePath $Launcher
    $deadline = (Get-Date).AddSeconds(90)
    $ready = $false
    while ((Get-Date) -lt $deadline) {
        Start-Sleep -Seconds 2
        try {
            $health = Invoke-RestMethod -Uri "http://127.0.0.1:34096/health" -TimeoutSec 3
            if ($health.status -eq "ok") { $ready = $true; break }
        } catch { }
    }
    if ($ready) {
        Start-Process "http://127.0.0.1:34096/"
        Say "已在浏览器打开 http://127.0.0.1:34096/"
    } else {
        Say "服务启动较慢，请稍后手动打开 http://127.0.0.1:34096/（窗口不要关闭）。"
    }
}
