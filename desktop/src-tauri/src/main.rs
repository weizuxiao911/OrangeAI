//! 橙子AI桌面托盘壳（Tauri）。
//!
//! 只做四件事，不渲染任何页面：
//!   1. 常驻 macOS 菜单栏（托盘），右键菜单 5 项；
//!   2. 拉起并守护内置 bun server（:34096），意外退出自动重启；
//!   3. 「打开工作台」用系统浏览器访问 http://127.0.0.1:34096/；
//!   4. 退出时优雅带走 server（先 SIGTERM，超时才 SIGKILL）。
//!
//! macOS 26 坑：.app 主可执行文件创建的状态栏项会被系统放到屏幕外。
//! 托盘改由「同一份二进制 + --tray-helper」的独立进程创建（见参考实现）。

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs::{self, OpenOptions};
use fs2::FileExt;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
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
    /// 当前实际监听端口（从 PORT_START 起探测到的第一个空闲端口）。
    port: Mutex<u16>,
    /// 本次启动是否已自动打开过工作台（首次就绪打开一次，重启不再弹）。
    opened: Mutex<bool>,
}

/// 从 PORT_START 起找第一个可 bind 的端口。客户端机器若占用 34096 会自动顺延。
fn find_available_port() -> u16 {
    for offset in 0..PORT_SCAN {
        let port = PORT_START + offset;
        if std::net::TcpListener::bind(("127.0.0.1", port)).is_ok() {
            return port;
        }
    }
    PORT_START
}

fn log(message: &str) {
    let stamp = chrono::Local::now().format("%Y-%m-%d %H:%M:%S%.3f");
    let line = format!("[chengzi-shell] {stamp} {message}\n");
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

/// 用户数据目录：~/Library/Application Support/橙子AI
fn data_dir() -> Option<PathBuf> {
    std::env::var_os("HOME").map(|home| PathBuf::from(home).join("Library/Application Support/橙子AI"))
}

/// .app 内 Resources 目录（内含 app/ 与 runtime/bun）
fn resources_dir() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    // Contents/MacOS/chengzi-tray -> Contents/MacOS -> Contents -> Resources
    exe.parent()?.parent()?.join("Resources").into()
}

/// 解压后的 runtime 目录：<data>/runtime（内含 app/ 与 runtime/bun）
fn runtime_dir() -> Option<PathBuf> {
    data_dir().map(|dir| dir.join("runtime"))
}

fn app_dir() -> Option<PathBuf> {
    runtime_dir().map(|dir| dir.join("app"))
}

fn bun_binary() -> Option<PathBuf> {
    let candidate = runtime_dir()?.join("runtime/bun");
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
        && target.join("runtime/bun").is_file();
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
    data_dir().map(|dir| dir.join("bin/chengzi-tray"))
}

fn workbench_url(port: u16) -> String {
    format!("http://127.0.0.1:{port}/")
}

fn open_url(url: &str) {
    #[cfg(target_os = "macos")]
    let _ = Command::new("open").arg(url).spawn();
    #[cfg(not(target_os = "macos"))]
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

/// 清掉上次崩溃/强杀残留的 server（按 bundle 路径匹配），避免抢占端口。
#[cfg(unix)]
fn reap_stale_servers(root: &Path) {
    let _ = Command::new("pkill").args(["-f", &root.display().to_string()]).status();
}

fn start_server(handle: &AppHandle) {
    let state = handle.state::<ShellState>();
    stop_server(&state);
    *state.phase.lock().unwrap() = ServerPhase::Starting;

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
    reap_stale_servers(&root);

    // 从起始端口探测一个空闲端口，传给 server，并记录到状态供菜单/健康检测使用。
    let port = find_available_port();
    *state.port.lock().unwrap() = port;
    log(&format!("选定监听端口 {port}"));

    let bun = bun_binary().unwrap_or_else(|| PathBuf::from("bun"));
    let data = data_dir().unwrap_or_else(|| PathBuf::from("/tmp/chengzi-ai"));
    let config_dir = data.join(".config/opencode");
    // 首次启动：从 bundle 的 config/ 复制应用配置模板到数据目录
    if !config_dir.exists() {
        let bundled = root.join("config");
        if bundled.is_dir() {
            let _ = fs::create_dir_all(config_dir.parent().unwrap_or(&data));
            copy_dir_recursive(&bundled, &config_dir);
        }
    }
    // 只有用户显式设置 CHENGZI_WORKSPACE 才透传；默认路径交给 server 处理，
    // 避免被当作"显式指定"而跳过自动创建目录。
    let explicit_workspace = std::env::var("CHENGZI_WORKSPACE").ok();

    let mut command = Command::new(&bun);
    command
        .current_dir(&root)
        .arg("server/src/index.ts")
        .env("CHENGZI_DATA_ROOT", &data)
        .env("CHENGZI_CONFIG_DIR", &config_dir)
        .env("CHENGZI_PORT", port.to_string())
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    if let Some(workspace) = explicit_workspace {
        command.env("CHENGZI_WORKSPACE", workspace);
    }

    // server 日志写到数据目录，托盘「打开日志」定位
    let logs_dir = data.join("logs");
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
            let src = entry.path();
            let dst = to.join(entry.file_name());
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
            // 首次就绪自动打开工作台；server 后续重启不再弹浏览器。
            let mut opened = state.opened.lock().unwrap();
            if !*opened {
                *opened = true;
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

fn stop_tray_helper(state: &ShellState) {
    if let Some(mut child) = state.tray.lock().unwrap().take() {
        let _ = child.kill();
        let _ = child.wait();
    }
    let _ = state.tray_in.lock().unwrap().take();
}

/// 托盘必须由 .app 之外的可执行文件创建：复制二进制到数据目录再拉起。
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
    // 每次都复制：内容变了但大小相同也会漏判，正确性优先
    if let Err(error) = fs::copy(&current, &target) {
        log(&format!("托盘 helper 复制失败：{error}"));
        return;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&target, fs::Permissions::from_mode(0o755));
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
        "logs" => {
            let dir = data_dir().map(|d| d.join("logs")).unwrap_or_default();
            let target = if dir.join("server.log").is_file() {
                dir.join("server.log")
            } else {
                dir
            };
            #[cfg(target_os = "macos")]
            let _ = Command::new("open").arg(&target).spawn();
        }
        "quit" => {
            let state = handle.state::<ShellState>();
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
            let logs = MenuItem::with_id(app, "logs", "打开日志", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&status, &open, &restart, &logs, &quit])?;

            let icon = tauri::image::Image::from_bytes(include_bytes!("../icons/trayTemplate.png"))?;
            let tray = TrayIconBuilder::new()
                .icon(icon)
                .icon_as_template(true)
                .menu(&menu)
                .show_menu_on_left_click(true)
                .on_menu_event(|_app, event| {
                    let payload = json!({ "evt": "click", "id": event.id.as_ref() });
                    println!("{payload}");
                    let _ = std::io::stdout().flush();
                })
                .build(app)?;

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
    let dir = data_dir().unwrap_or_else(|| PathBuf::from("/tmp/chengzi-ai"));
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
            eprintln!("[chengzi-shell] 另一个实例已在运行，本次启动退出");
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
                opened: Mutex::new(false),
            });
            log("橙子AI托盘壳启动");

            start_tray_helper(app.handle());
            let h = app.handle().clone();
            std::thread::spawn(move || start_server(&h));
            spawn_server_monitor(app.handle());

            // SIGINT/SIGTERM：带走 server 与 helper
            let h = app.handle().clone();
            let _ = ctrlc::set_handler(move || {
                let state = h.state::<ShellState>();
                stop_server(&state);
                stop_tray_helper(&state);
                h.exit(0);
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("橙子AI托盘壳运行失败");
}
