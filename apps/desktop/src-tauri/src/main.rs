//! 橙子AI桌面托盘壳（Tauri）。
//!
//! 只做四件事，不渲染任何页面：
//!   1. 常驻托盘（macOS 菜单栏 / Windows 系统托盘），右键菜单 5 项；
//!   2. 拉起并守护内置 bun server（:34096），意外退出自动重启；
//!   3. 「打开工作台」用系统浏览器访问 http://127.0.0.1:34096/；
//!   4. 退出时优雅带走 server（Unix 先 SIGTERM，超时才 SIGKILL；Windows 直接结束进程）。
//!
//! macOS 26 坑：.app 主可执行文件创建的状态栏项会被系统放到屏幕外。
//! 托盘改由「同一份二进制 + --tray-helper」的独立进程创建（见参考实现）。

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs::{self, OpenOptions};
use fs2::FileExt;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
#[cfg(windows)]
use std::os::windows::process::CommandExt;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde_json::json;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Manager};

/// 起始端口：从它开始找第一个空闲端口（最多试 100 个）。
const PORT_START: u16 = 34096;
const PORT_SCAN: u16 = 100;

#[derive(Clone, Copy, PartialEq, Eq)]
enum ServerPhase {
    Stopped,
    Starting,
    Running,
    Stopping,
}

impl ServerPhase {
    fn as_str(self) -> &'static str {
        match self {
            ServerPhase::Stopped => "stopped",
            ServerPhase::Starting => "starting",
            ServerPhase::Running => "running",
            ServerPhase::Stopping => "stopping",
        }
    }
}

struct ShellState {
    server: Mutex<Option<Child>>,
    phase: Mutex<ServerPhase>,
    tray: Mutex<Option<Child>>,
    tray_in: Mutex<Option<ChildStdin>>,
    /// 当前实际监听端口（重启优先复用，避免浏览器标签指向死端口）。
    port: Mutex<u16>,
    /// 重启串行化：同一时刻只允许一次解压 / 启动。
    start_lock: Mutex<()>,
    /// 重启请求序号：连续点击时只让最新一次真正启动。
    start_request: AtomicU64,
    /// 已自动打开过的工作台端口（端口变化时重新打开）。
    opened_port: Mutex<Option<u16>>,
}

/// 优先复用上次端口（重启后浏览器标签仍指向同一地址），被外部占用时再顺延。
fn find_available_port(preferred: u16) -> u16 {
    let usable = |port: u16| std::net::TcpListener::bind(("127.0.0.1", port)).is_ok();
    if (PORT_START..PORT_START + PORT_SCAN).contains(&preferred) && usable(preferred) {
        return preferred;
    }
    for offset in 0..PORT_SCAN {
        let port = PORT_START + offset;
        if usable(port) {
            return port;
        }
    }
    PORT_START
}

fn log(message: &str) {
    let stamp = chrono::Local::now().format("%Y-%m-%d %H:%M:%S%.3f");
    let line = format!("[OrangeAI-shell] {stamp} {message}\n");
    eprintln!("{line}");
    if let Some(dir) = data_dir() {
        let _ = fs::create_dir_all(&dir);
        if let Ok(mut file) = OpenOptions::new()
            .create(true)
            .append(true)
            .open(dir.join("shell.log"))
        {
            let _ = file.write_all(line.as_bytes());
        }
    }
}

/// 应用根：可由 APP_ROOT 覆盖（desktop / Dockerfile 等 launcher 注入）。
/// 缺省：macOS/Linux = ~/.OrangeAI；Windows = D:/.OrangeAI，无 D 盘回退 %USERPROFILE%/.OrangeAI。
fn data_dir() -> Option<PathBuf> {
    if let Some(root) = std::env::var_os("APP_ROOT") {
        return Some(PathBuf::from(root));
    }
    #[cfg(windows)]
    {
        let d_drive = PathBuf::from("D:/.OrangeAI");
        if Path::new("D:\\").exists() {
            return Some(d_drive);
        }
        std::env::var_os("USERPROFILE").map(|home| PathBuf::from(home).join(".OrangeAI"))
    }
    #[cfg(not(windows))]
    {
        std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".OrangeAI"))
    }
}

/// bundle 内资源目录（内含 runtime.tar）：
/// macOS = .app 内 Contents/Resources；Windows = NSIS 安装目录（与 exe 同级）。
fn resources_dir() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    #[cfg(windows)]
    {
        exe.parent().map(|dir| dir.to_path_buf())
    }
    #[cfg(not(windows))]
    {
        // Contents/MacOS/OrangeAI-tray -> Contents/MacOS -> Contents -> Resources
        exe.parent()?.parent()?.join("Resources").into()
    }
}

/// 解压后的 runtime 目录：<data>/runtime（内含 app/ 与 runtime/bun）
fn runtime_dir() -> Option<PathBuf> {
    data_dir().map(|dir| dir.join("runtime"))
}

fn app_dir() -> Option<PathBuf> {
    runtime_dir().map(|dir| dir.join("app"))
}

/// runtime 归档内 bun 二进制的相对路径（Windows 带 .exe 后缀）。
fn runtime_bun_rel() -> &'static str {
    #[cfg(windows)]
    {
        "runtime/bun.exe"
    }
    #[cfg(not(windows))]
    {
        "runtime/bun"
    }
}

fn bun_binary() -> Option<PathBuf> {
    let candidate = runtime_dir()?.join(runtime_bun_rel());
    if candidate.is_file() {
        Some(candidate)
    } else {
        // 开发期兜底：系统 PATH 里的 bun
        Some(PathBuf::from("bun"))
    }
}

/// runtime.tar 的内容指纹（大小 + 修改时间毫秒）。内容变了这个值就变，
/// 用来判断是否需要重新解压——同版本重建 .app 也能被识别。
fn archive_fingerprint(archive: &Path) -> Option<String> {
    let meta = fs::metadata(archive).ok()?;
    let size = meta.len();
    let mtime = meta
        .modified()
        .ok()?
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    Some(format!("{size}:{mtime}"))
}

/// 把 bundle 内的 runtime.tar 解压到数据目录。指纹变化时重新解压，
/// 保证升级（含同版本号重建）都能拿到最新 runtime。
/// tar 保留 bun 的符号链接布局；Tauri 只复制这一个归档文件，不会破坏链接。
fn ensure_runtime_extracted() -> Option<PathBuf> {
    let target = runtime_dir()?;
    let marker = target.join(".extracted");
    let archive = resources_dir()?.join("runtime.tar");
    let fingerprint = match archive_fingerprint(&archive) {
        Some(value) => value,
        None => {
            log(&format!("runtime.tar 不存在或无法读取：{}", archive.display()));
            return None;
        }
    };
    let marker_value = fs::read_to_string(&marker).unwrap_or_default();
    let ready = target.join("app/server/src/index.ts").is_file()
        && target.join(runtime_bun_rel()).is_file();
    if ready && marker_value.trim() == fingerprint {
        return Some(target);
    }
    let _ = fs::create_dir_all(&target);
    if ready {
        log("runtime 指纹变化，重新解压");
    } else {
        log(&format!("首次启动：解压 runtime 到 {}", target.display()));
    }
    // 无论是否曾经 ready，解压前都清空目标，避免上次解压失败留下的残缺文件
    // 让 ready 判断误判为就绪（这会导致缺 @opencode/client 等依赖）。
    let _ = fs::remove_dir_all(target.join("app"));
    let _ = fs::remove_dir_all(target.join("runtime"));
    let _ = fs::remove_file(&marker);
    let status = Command::new("tar")
        .arg("-xf")
        .arg(&archive)
        .arg("-C")
        .arg(&target)
        .status();
    match status {
        Ok(s) if s.success() => {
            let _ = fs::write(&marker, format!("{fingerprint}\n"));
            Some(target)
        }
        Ok(s) => {
            log(&format!("runtime 解压失败（退出码 {s})"));
            let _ = fs::remove_dir_all(target.join("app"));
            let _ = fs::remove_dir_all(target.join("runtime"));
            let _ = fs::remove_file(&marker);
            None
        }
        Err(error) => {
            log(&format!("runtime 解压失败：{error}"));
            let _ = fs::remove_dir_all(target.join("app"));
            let _ = fs::remove_dir_all(target.join("runtime"));
            let _ = fs::remove_file(&marker);
            None
        }
    }
}

fn tray_helper_path() -> Option<PathBuf> {
    // Windows 的进程启动要求 .exe 后缀；macOS 保持原名。
    #[cfg(windows)]
    return data_dir().map(|dir| dir.join("bin/OrangeAI-tray.exe"));
    #[cfg(not(windows))]
    data_dir().map(|dir| dir.join("bin/OrangeAI-tray"))
}

fn workbench_url(port: u16) -> String {
    format!("http://127.0.0.1:{port}/")
}

fn open_url(url: &str) {
    #[cfg(target_os = "macos")]
    let _ = Command::new("open").arg(url).spawn();
    #[cfg(windows)]
    let _ = Command::new("cmd").args(["/c", "start", "", url]).creation_flags(0x0800_0000).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let _ = Command::new("xdg-open").arg(url).spawn();
}

/// 优雅停掉 server：先 SIGTERM 给它 3 秒（我们已修好优雅退出），超时才 SIGKILL。
fn stop_server(state: &ShellState) {
    let Some(mut child) = state.server.lock().unwrap().take() else {
        *state.phase.lock().unwrap() = ServerPhase::Stopped;
        return;
    };
    *state.phase.lock().unwrap() = ServerPhase::Stopping;
    #[cfg(unix)]
    {
        let pid = child.id().to_string();
        let _ = Command::new("kill").args(["-TERM", &pid]).status();
        let deadline = Instant::now() + Duration::from_secs(3);
        while Instant::now() < deadline {
            match child.try_wait() {
                Ok(Some(_)) => {
                    *state.phase.lock().unwrap() = ServerPhase::Stopped;
                    return;
                }
                _ => std::thread::sleep(Duration::from_millis(100)),
            }
        }
        log(&format!("server 未在 3s 内退出（pid={pid}），强制结束"));
    }
    let _ = child.kill();
    let _ = child.wait();
    *state.phase.lock().unwrap() = ServerPhase::Stopped;
}

/// 清掉上次崩溃/强杀残留的 server（按内置 bun 的绝对路径匹配），避免抢占端口。
/// 只在内置 runtime 下执行；开发期 PATH 里的 bun 太宽泛，不能用它 pkill。
#[cfg(unix)]
fn reap_stale_servers(bun: &Path) {
    if !bun.is_absolute() {
        return;
    }
    let pattern = format!("{} ", bun.display());
    let _ = Command::new("pkill").args(["-f", &pattern]).status();
}

fn start_server(handle: &AppHandle) {
    let state = handle.state::<ShellState>();
    let request = state.start_request.fetch_add(1, Ordering::SeqCst) + 1;
    let _guard = state.start_lock.lock().unwrap();
    // 排队期间又来了新的重启请求：交给最新一次执行，避免重复解压 / 重复拉起。
    if state.start_request.load(Ordering::SeqCst) != request {
        return;
    }
    start_server_locked(handle, &state, request);
}

/// 检测是否已获得 macOS「完整磁盘访问权限」：TCC.db 只有拿到该权限后
/// 才能读取；这里用它作为是否还需要引导授权的判据。
#[cfg(target_os = "macos")]
fn has_full_disk_access() -> bool {
    let Some(home) = std::env::var_os("HOME").map(PathBuf::from) else {
        return false;
    };
    fs::File::open(home.join("Library/Application Support/com.apple.TCC/TCC.db")).is_ok()
}

/// 打开 系统设置 → 隐私与安全性 → 完整磁盘访问权限。
#[cfg(target_os = "macos")]
fn open_full_disk_access_settings() {
    let modern = "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_AllFiles";
    let legacy = "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles";
    let failed = !Command::new("/usr/bin/open")
        .arg(modern)
        .status()
        .map(|status| status.success())
        .unwrap_or(false);
    if failed {
        let _ = Command::new("/usr/bin/open").arg(legacy).spawn();
    }
}

/// 用系统对话框引导用户开启完整磁盘访问权限；返回 true 表示用户选择去系统设置。
#[cfg(target_os = "macos")]
fn prompt_full_disk_access() -> bool {
    let script = r#"display dialog "橙子AI 需要「完整磁盘访问权限」才能访问任意位置的工作区文件（包括外接磁盘和其他受保护目录）。点击「打开系统设置」，在「隐私与安全性 → 完整磁盘访问权限」中打开橙子AI（如果未列出，点 + 添加「应用程序/橙子AI.app」），然后重新打开橙子AI。选择「稍后」则只逐项申请文稿、桌面、下载权限。" with title "橙子AI 需要完整磁盘访问权限" buttons {"稍后", "打开系统设置"} default button "打开系统设置" cancel button "稍后"
return "open""#;
    match Command::new("/usr/bin/osascript").arg("-e").arg(script).output() {
        Ok(output) if output.status.success() => {
            String::from_utf8_lossy(&output.stdout).trim() == "open"
        }
        _ => false,
    }
}

#[cfg(target_os = "macos")]
fn prepare_macos_permissions() -> bool {
    if has_full_disk_access() {
        log("已获得完整磁盘访问权限");
        return true;
    }
    log("尚未获得完整磁盘访问权限，弹出授权引导");
    if prompt_full_disk_access() {
        open_full_disk_access_settings();
        log("已打开 系统设置 → 隐私与安全性 → 完整磁盘访问权限；授权后重新打开应用或点托盘「重启 server」");
        return false;
    }
    // 用户选择稍后：退回按文档/桌面/下载目录逐项请求权限，保证应用仍可启动。
    request_macos_folder_access();
    true
}

/// macOS 受保护目录（文稿 / 桌面 / 下载）需要 TCC 授权。主进程先主动访问一次，
/// 让系统用应用身份弹出授权窗口；子进程 bun 之后访问这些目录才能正常工作。
#[cfg(target_os = "macos")]
fn request_macos_folder_access() {
    let Some(home) = std::env::var_os("HOME").map(PathBuf::from) else {
        return;
    };
    for folder in ["Documents", "Desktop", "Downloads"] {
        let path = home.join(folder);
        if !path.is_dir() {
            continue;
        }
        match fs::read_dir(&path) {
            Ok(_) => log(&format!("已获得访问「{}」权限", path.display())),
            Err(error) => log(&format!(
                "访问「{}」失败：{error}（若系统未弹出授权窗，请到 系统设置 → 隐私与安全性 → 文件与文件夹 中允许橙子AI）",
                path.display()
            )),
        }
    }
}

#[cfg(not(target_os = "macos"))]
fn request_macos_folder_access() {}

fn start_server_locked(handle: &AppHandle, state: &ShellState, request: u64) {
    stop_server(state);
    *state.phase.lock().unwrap() = ServerPhase::Starting;
    #[cfg(target_os = "macos")]
    if !prepare_macos_permissions() {
        *state.phase.lock().unwrap() = ServerPhase::Stopped;
        push_tray_state(handle);
        return;
    }

    // 首次启动从 runtime.tar 解压（保留 bun 符号链接布局）
    if ensure_runtime_extracted().is_none() {
        log("runtime 未就绪，无法启动 server");
        *state.phase.lock().unwrap() = ServerPhase::Stopped;
        push_tray_state(handle);
        return;
    }

    let Some(root) = app_dir() else {
        log("找不到 app 资源目录");
        *state.phase.lock().unwrap() = ServerPhase::Stopped;
        push_tray_state(handle);
        return;
    };
    if !root.join("server/src/index.ts").is_file() {
        log(&format!("内置 server 不存在：{}", root.join("server/src/index.ts").display()));
        *state.phase.lock().unwrap() = ServerPhase::Stopped;
        push_tray_state(handle);
        return;
    }

    #[cfg(unix)]
    reap_stale_servers(&bun_binary().unwrap_or_else(|| PathBuf::from("bun")));

    // 解压可能耗时几十秒；若期间又有重启请求，交给最新一次，避免重复启动。
    if state.start_request.load(Ordering::SeqCst) != request {
        return;
    }

    // 优先复用上次端口：重启后浏览器标签仍指向同一地址。
    let port = find_available_port(*state.port.lock().unwrap());
    *state.port.lock().unwrap() = port;
    log(&format!("选定监听端口 {port}"));

    let bun = bun_binary().unwrap_or_else(|| PathBuf::from("bun"));
    let app_root = data_dir().unwrap_or_else(|| PathBuf::from("/tmp/.OrangeAI"));
    let webapp_dir = root.join("webapp/dist");
    let mut command = Command::new(&bun);
    command
        .current_dir(&root)
        .arg("server/src/index.ts")
        .env("APP_ROOT", &app_root)
        .env("WEB_APP", &webapp_dir)
        .env("PORT", port.to_string())
        .env("APP_VERSION", env!("CARGO_PKG_VERSION"))
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    // server 日志写到应用根，托盘「打开日志」定位
    let logs_dir = app_root.join("logs");
    if let Ok(_) = fs::create_dir_all(&logs_dir) {
        if let Ok(file) = OpenOptions::new()
            .create(true)
            .append(true)
            .open(logs_dir.join("server.log"))
        {
            if let Ok(out) = file.try_clone() {
                command.stdout(Stdio::from(out));
            }
            if let Ok(err) = file.try_clone() {
                command.stderr(Stdio::from(err));
            }
        }
    }

    if state.start_request.load(Ordering::SeqCst) != request {
        return;
    }

    match command.spawn() {
        Ok(child) => {
            log(&format!("server 已启动 pid={}", child.id()));
            *state.server.lock().unwrap() = Some(child);
            let h = handle.clone();
            std::thread::spawn(move || wait_healthy(&h));
        }
        Err(error) => {
            log(&format!("server 启动失败：{error}"));
            *state.phase.lock().unwrap() = ServerPhase::Stopped;
        }
    }
    push_tray_state(handle);
}

fn copy_dir_recursive(from: &Path, to: &Path) {
    let _ = fs::create_dir_all(to);
    if let Ok(entries) = fs::read_dir(from) {
        for entry in entries.flatten() {
            let name = entry.file_name();
            if matches!(name.to_str(), Some(".DS_Store" | ".tmp" | ".tts")) {
                continue;
            }
            let src = entry.path();
            let dst = to.join(&name);
            if src.is_dir() {
                copy_dir_recursive(&src, &dst);
            } else {
                let _ = fs::copy(&src, &dst);
            }
        }
    }
}

/// /health 轮询：只有真的 200 才切「运行中」。
fn wait_healthy(handle: &AppHandle) {
    let deadline = Instant::now() + Duration::from_secs(60);
    while Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(300));
        let state = handle.state::<ShellState>();
        let exited = match state.server.lock().unwrap().as_mut() {
            Some(child) => matches!(child.try_wait(), Ok(Some(_))),
            None => true,
        };
        if exited {
            *state.phase.lock().unwrap() = ServerPhase::Stopped;
            push_tray_state(handle);
            return;
        }
        // 用 TCP 连接判断端口在听（不产生 HTTP 噪声）
        let port = *state.port.lock().unwrap();
        if std::net::TcpStream::connect(format!("127.0.0.1:{port}")).is_ok() {
            *state.phase.lock().unwrap() = ServerPhase::Running;
            // 首次就绪自动打开工作台；端口变化时重新打开，避免标签页指向已停的实例。
            let mut opened = state.opened_port.lock().unwrap();
            if *opened != Some(port) {
                *opened = Some(port);
                open_url(&workbench_url(port));
                log(&format!("已自动打开工作台 :{port}"));
            }
            drop(opened);
            push_tray_state(handle);
            log("server 已就绪");
            return;
        }
    }
    log("server 启动超时：60s 未就绪");
}

/// 看护：意外退出自动重启；60s 内连续失败 3 次则退出壳。
fn spawn_server_monitor(handle: &AppHandle) {
    let h = handle.clone();
    std::thread::spawn(move || {
        let mut failures: Vec<Instant> = Vec::new();
        loop {
            std::thread::sleep(Duration::from_secs(2));
            let state = h.state::<ShellState>();
            let exited = match state.server.lock().unwrap().as_mut() {
                Some(child) => matches!(child.try_wait(), Ok(Some(_))),
                None => false,
            };
            if !exited {
                continue;
            }
            state.server.lock().unwrap().take();
            *state.phase.lock().unwrap() = ServerPhase::Stopped;
            push_tray_state(&h);
            let now = Instant::now();
            failures.retain(|at| now.duration_since(*at).as_secs() < 60);
            if failures.len() >= 3 {
                log("server 连续异常退出，壳一并退出");
                h.exit(1);
                return;
            }
            failures.push(now);
            log("server 已退出，自动重启");
            start_server(&h);
        }
    });
}

/// 托盘 helper 看护：被系统杀掉的 helper（签名失效、升级替换）自动重建。
fn spawn_tray_monitor(handle: &AppHandle) {
    let h = handle.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(2));
        let state = h.state::<ShellState>();
        let exited = match state.tray.lock().unwrap().as_mut() {
            Some(child) => matches!(child.try_wait(), Ok(Some(_))),
            None => false,
        };
        if !exited {
            continue;
        }
        state.tray.lock().unwrap().take();
        log("托盘 helper 已退出，自动重建");
        drop(state);
        start_tray_helper(&h);
        std::thread::sleep(Duration::from_secs(5));
    });
}

fn stop_tray_helper(state: &ShellState) {
    if let Some(mut child) = state.tray.lock().unwrap().take() {
        let _ = child.kill();
        let _ = child.wait();
    }
    let _ = state.tray_in.lock().unwrap().take();
}

/// 把当前可执行文件安装到数据目录供托盘 helper 使用。
/// 必须复制成独立文件并重新做 ad-hoc 签名，不能硬链接 .app 内主二进制：
/// 硬链接会让 TCC / proc_pidpath 把主进程身份解析到 .app 外的 helper 路径，
/// 而 bundle 内签名脱离 Info.plist 后校验失败，导致完整磁盘访问权限无法命中。
fn install_tray_helper(current: &Path, target: &Path) -> Result<(), String> {
    if target.exists() {
        fs::remove_file(target).map_err(|error| format!("清理旧 helper 失败：{error}"))?;
    }

    let temp = target.with_extension(format!("tmp-{}", std::process::id()));
    let _ = fs::remove_file(&temp);
    fs::copy(current, &temp).map_err(|error| format!("复制 helper 失败：{error}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&temp, fs::Permissions::from_mode(0o755))
            .map_err(|error| format!("设置 helper 权限失败：{error}"))?;
    }
    // 升级替换 .app 期间可能读到半个二进制；复制出的 bundle 二进制脱离 Info.plist
    // 后签名也无效，统一重新签成独立可执行文件再校验，避免被系统 SIGKILL 或 TCC 拒绝。
    #[cfg(target_os = "macos")]
    {
        let signed = Command::new("/usr/bin/codesign")
            .args(["--force", "--sign", "-", "--identifier", "ai.orangeai.desktop.trayhelper"])
            .arg(&temp)
            .output();
        if !matches!(signed, Ok(output) if output.status.success()) {
            let _ = fs::remove_file(&temp);
            return Err("helper 签名失败".into());
        }
        let checked = Command::new("/usr/bin/codesign").arg("--verify").arg("--strict").arg(&temp).output();
        if !matches!(checked, Ok(output) if output.status.success()) {
            let _ = fs::remove_file(&temp);
            return Err("helper 签名校验失败（源文件可能正在被替换）".into());
        }
    }
    fs::rename(&temp, target).map_err(|error| format!("安装 helper 失败：{error}"))?;
    Ok(())
}

/// 托盘必须由 .app 之外的可执行文件创建：把二进制安装到数据目录再拉起。
fn start_tray_helper(handle: &AppHandle) {
    let Some(target) = tray_helper_path() else {
        log("无法确定托盘 helper 路径");
        return;
    };
    let Ok(current) = std::env::current_exe() else {
        log("取不到当前可执行文件路径");
        return;
    };
    let state = handle.state::<ShellState>();
    stop_tray_helper(&state);
    if let Some(dir) = target.parent() {
        let _ = fs::create_dir_all(dir);
    }
    if let Err(error) = install_tray_helper(&current, &target) {
        log(&format!("托盘 helper 安装失败：{error}"));
        return;
    }

    let mut child = match Command::new(&target)
        .arg("--tray-helper")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
    {
        Ok(child) => child,
        Err(error) => {
            log(&format!("托盘 helper 启动失败：{error}"));
            return;
        }
    };
    let stdout = child.stdout.take();
    let stdin = child.stdin.take();
    log(&format!("托盘 helper 已启动 pid={}", child.id()));
    *state.tray.lock().unwrap() = Some(child);
    *state.tray_in.lock().unwrap() = stdin;

    // 读 helper 点击事件，一行一条 JSON
    if let Some(stdout) = stdout {
        let h = handle.clone();
        std::thread::spawn(move || {
            use std::io::BufRead;
            for line in std::io::BufReader::new(stdout).lines() {
                let Ok(line) = line else { break };
                let Ok(value) = serde_json::from_str::<serde_json::Value>(line.trim()) else {
                    continue;
                };
                if value.get("evt").and_then(|v| v.as_str()) != Some("click") {
                    continue;
                }
                let id = value.get("id").and_then(|v| v.as_str()).unwrap_or("");
                dispatch_menu(&h, id);
            }
        });
    }
}

fn dispatch_menu(handle: &AppHandle, id: &str) {
    match id {
        "open" => {
            let port = *handle.state::<ShellState>().port.lock().unwrap();
            open_url(&workbench_url(port));
        }
        "restart" => {
            let h = handle.clone();
            std::thread::spawn(move || start_server(&h));
        }
        "fda" => {
            #[cfg(target_os = "macos")]
            open_full_disk_access_settings();
        }
        "logs" => {
            let dir = data_dir().map(|d| d.join("logs")).unwrap_or_default();
            let target = if dir.join("server.log").is_file() {
                dir.join("server.log")
            } else {
                dir.clone()
            };
            #[cfg(target_os = "macos")]
            let _ = Command::new("open").arg(&target).spawn();
            #[cfg(windows)]
            {
                let _ = fs::create_dir_all(&dir);
                let _ = Command::new("explorer").arg(&target).spawn();
            }
        }
        "quit" => {
            let state = handle.state::<ShellState>();
            // 让正在排队的重启请求作废，避免退出后又拉起一个新 server。
            state.start_request.fetch_add(1, Ordering::SeqCst);
            stop_server(&state);
            stop_tray_helper(&state);
            handle.exit(0);
        }
        _ => {}
    }
}

/// 推状态给 helper（server 是否运行、阶段、端口）。
fn push_tray_state(handle: &AppHandle) {
    let state = handle.state::<ShellState>();
    let phase = *state.phase.lock().unwrap();
    let port = *state.port.lock().unwrap();
    let running = matches!(phase, ServerPhase::Running);
    let payload = json!({
        "cmd": "state",
        "server": running,
        "phase": phase.as_str(),
        "port": port,
    });
    if let Some(stdin) = state.tray_in.lock().unwrap().as_mut() {
        let _ = writeln!(stdin, "{payload}");
        let _ = stdin.flush();
    };
}

/// helper 进程：只画托盘和菜单，点击事件打到 stdout，状态从 stdin 读。
fn run_tray_helper() {
    tauri::Builder::default()
        .setup(|app| {
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);

            let status = MenuItem::with_id(app, "status", "server：未运行", false, None::<&str>)?;
            let open = MenuItem::with_id(app, "open", "打开工作台", true, None::<&str>)?;
            let restart = MenuItem::with_id(app, "restart", "重启 server", true, None::<&str>)?;
            #[cfg(target_os = "macos")]
            let fda = MenuItem::with_id(app, "fda", "完整磁盘访问授权…", true, None::<&str>)?;
            let logs = MenuItem::with_id(app, "logs", "打开日志", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
            #[cfg(target_os = "macos")]
            let menu = Menu::with_items(app, &[&status, &open, &restart, &fda, &logs, &quit])?;
            #[cfg(not(target_os = "macos"))]
            let menu = Menu::with_items(app, &[&status, &open, &restart, &logs, &quit])?;

            #[cfg(windows)]
            let icon = tauri::image::Image::from_bytes(include_bytes!("../icons/32x32.png"))?;
            #[cfg(not(windows))]
            let icon = tauri::image::Image::from_bytes(include_bytes!("../icons/trayTemplate.png"))?;
            #[allow(unused_mut)]
            let mut tray_builder = TrayIconBuilder::new()
                .icon(icon)
                .menu(&menu)
                .show_menu_on_left_click(true)
                .on_menu_event(|_app, event| {
                    let payload = json!({ "evt": "click", "id": event.id.as_ref() });
                    println!("{payload}");
                    let _ = std::io::stdout().flush();
                });
            // 模板图标是 macOS 菜单栏的渲染约定，Windows 用普通彩色图标。
            #[cfg(target_os = "macos")]
            {
                tray_builder = tray_builder.icon_as_template(true);
            }
            let tray = tray_builder.build(app)?;

            // 读 stdin 状态：更新菜单文案
            let status_item = status.clone();
            std::thread::spawn(move || {
                use std::io::BufRead;
                for line in std::io::stdin().lock().lines() {
                    let Ok(line) = line else { break };
                    let Ok(value) = serde_json::from_str::<serde_json::Value>(line.trim()) else {
                        continue;
                    };
                    if value.get("cmd").and_then(|v| v.as_str()) == Some("state") {
                        let running = value.get("server").and_then(|v| v.as_bool()).unwrap_or(false);
                        let phase = value.get("phase").and_then(|v| v.as_str()).unwrap_or("stopped");
                        let port = value.get("port").and_then(|v| v.as_u64()).unwrap_or(34096);
                        let text = if running {
                            format!("server：运行中 :{port}")
                        } else {
                            format!("server：{} :{port}", match phase {
                                "starting" => "启动中",
                                "stopping" => "关闭中",
                                _ => "未运行",
                            })
                        };
                        let _ = status_item.set_text(text.as_str());
                    }
                }
            });

            log(&format!("托盘（helper）已创建 id={:?}", tray.id()));
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("托盘 helper 运行失败");
}

/// 单实例锁：持有数据目录下的 shell.lock 独占锁，已有实例在时新实例直接退出。
/// 避免多个壳并发解压 runtime.tar（会互相冲突导致解压失败、依赖不全）和推送冲突的托盘状态。
fn acquire_single_instance_lock() -> std::io::Result<std::fs::File> {
    let dir = data_dir().unwrap_or_else(|| PathBuf::from("/tmp/.OrangeAI"));
    fs::create_dir_all(&dir)?;
    let file = OpenOptions::new().create(true).write(true).open(dir.join("shell.lock"))?;
    file.try_lock_exclusive()?;
    Ok(file)
}

fn main() {
    // 托盘 helper 模式：只画托盘
    if std::env::args().any(|arg| arg == "--tray-helper") {
        run_tray_helper();
        return;
    }

    // 已有实例在运行则直接退出（_lock 随进程生命周期持有）
    let _lock = match acquire_single_instance_lock() {
        Ok(lock) => lock,
        Err(_) => {
            eprintln!("[OrangeAI-shell] 另一个实例已在运行，本次启动退出");
            return;
        }
    };

    tauri::Builder::default()
        .setup(|app| {
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            app.manage(ShellState {
                server: Mutex::new(None),
                phase: Mutex::new(ServerPhase::Stopped),
                tray: Mutex::new(None),
                tray_in: Mutex::new(None),
                port: Mutex::new(PORT_START),
                start_lock: Mutex::new(()),
                start_request: AtomicU64::new(0),
                opened_port: Mutex::new(None),
            });
            log("橙子AI托盘壳启动");

            start_tray_helper(app.handle());
            let h = app.handle().clone();
            std::thread::spawn(move || start_server(&h));
            spawn_server_monitor(app.handle());
            spawn_tray_monitor(app.handle());

            // SIGINT/SIGTERM：带走 server 与 helper
            let h = app.handle().clone();
            let _ = ctrlc::set_handler(move || {
                let state = h.state::<ShellState>();
                state.start_request.fetch_add(1, Ordering::SeqCst);
                stop_server(&state);
                stop_tray_helper(&state);
                h.exit(0);
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("橙子AI托盘壳运行失败");
}
