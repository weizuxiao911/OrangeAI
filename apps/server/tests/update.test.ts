import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { createEmbeddedHost, type EmbeddedHost } from "../src/host.ts"
import { createLogger } from "../src/logging.ts"
import { createServer, type EmbeddedServer } from "../src/server.ts"
import { baseConfig, rawRequest } from "./test-helpers.ts"
import { MAC_UPDATE_SCRIPT } from "../src/update/scripts.ts"
import {
  UpdateError,
  createUpdateService,
  macBundleFromExe,
  type SpawnDetachedOptions,
  type UpdateErrorCode,
  type UpdateService,
} from "../src/update/service.ts"

const logger = createLogger("error")
const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex")

const version = "9.8.7"
const assetName = `OrangeAI_${version}_aarch64.dmg`

interface Fixture {
  readonly root: string
  readonly appRoot: string
  readonly bundle: string
  readonly exe: string
  readonly env: NodeJS.ProcessEnv
}

const makeFixture = async (): Promise<Fixture> => {
  const root = await mkdtemp(join(tmpdir(), "OrangeAI-update-"))
  const appRoot = join(root, "app-root")
  const bundle = join(root, "Applications", "橙子AI.app")
  const exe = join(bundle, "Contents", "MacOS", "OrangeAI-tray")
  await mkdir(join(bundle, "Contents", "MacOS"), { recursive: true })
  await writeFile(join(bundle, "Contents", "Info.plist"), "<plist><dict></dict></plist>")
  await writeFile(exe, "#!/bin/sh\n")
  await chmod(exe, 0o755)
  await mkdir(appRoot, { recursive: true })
  return {
    root,
    appRoot,
    bundle,
    exe,
    env: { ORANGEAI_DESKTOP_EXE: exe, ORANGEAI_SHELL_PID: "424242" },
  }
}

const makeService = (
  fixture: Fixture,
  overrides: Partial<Parameters<typeof createUpdateService>[0]> = {},
): UpdateService =>
  createUpdateService({
    appRoot: fixture.appRoot,
    logger,
    env: fixture.env,
    platform: "macos",
    arch: "arm64",
    ...overrides,
  })

const waitFor = async <T>(
  probe: () => Promise<T | null>,
  timeoutMs = 3000,
): Promise<T> => {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await probe()
    if (value !== null) return value
    if (Date.now() > deadline) throw new Error("waitFor timed out")
    await Bun.sleep(15)
  }
}

const expectUpdateError = async (promise: Promise<unknown>, code: UpdateErrorCode, status?: number): Promise<UpdateError> => {
  try {
    await promise
  } catch (error) {
    expect(error).toBeInstanceOf(UpdateError)
    const updateError = error as UpdateError
    expect(updateError.code).toBe(code)
    if (status !== undefined) expect(updateError.status).toBe(status)
    return updateError
  }
  throw new Error(`expected UpdateError ${code}`)
}

describe("update capability detection", () => {
  test("derives the .app bundle from the shell executable path", () => {
    expect(macBundleFromExe("/Applications/橙子AI.app/Contents/MacOS/OrangeAI-tray")).toBe(
      "/Applications/橙子AI.app",
    )
    expect(macBundleFromExe("/Users/a/Applications/橙子AI.app/Contents/MacOS/OrangeAI-tray")).toBe(
      "/Users/a/Applications/橙子AI.app",
    )
    expect(macBundleFromExe("/usr/local/bin/bun")).toBeNull()
  })

  test("reports unsupported outside a desktop shell and on unknown platforms", async () => {
    const fixture = await makeFixture()
    try {
      const service = makeService(fixture, { env: {} })
      const capability = await service.capability()
      expect(capability.supported).toBe(false)
      expect(capability.mode).toBe("unavailable")
      expect(capability.reason).toContain("桌面应用")

      const linux = makeService(fixture, { platform: "linux" })
      const linuxCapability = await linux.capability()
      expect(linuxCapability.supported).toBe(false)
    } finally {
      await rm(fixture.root, { recursive: true, force: true })
    }
  })

  test("reports supported for a writable desktop shell bundle", async () => {
    const fixture = await makeFixture()
    try {
      const service = makeService(fixture)
      const capability = await service.capability()
      expect(capability).toMatchObject({
        supported: true,
        mode: "desktop",
        platform: "macos",
        arch: "arm64",
      })
    } finally {
      await rm(fixture.root, { recursive: true, force: true })
    }
  })

  test("rejects missing shell executable", async () => {
    const fixture = await makeFixture()
    try {
      const service = makeService(fixture, {
        env: { ORANGEAI_DESKTOP_EXE: join(fixture.root, "missing"), ORANGEAI_SHELL_PID: "1" },
      })
      const capability = await service.capability()
      expect(capability.supported).toBe(false)
    } finally {
      await rm(fixture.root, { recursive: true, force: true })
    }
  })
})

describe("update download and staging", () => {
  const payload = new TextEncoder().encode("orange-update-payload-".repeat(2048))
  const digest = sha256(payload)
  let server: ReturnType<typeof Bun.serve>
  let base = ""

  beforeAll(() => {
    server = Bun.serve({
      port: 0,
      fetch: async (request) => {
        const url = new URL(request.url)
        if (url.pathname === "/asset") {
          return new Response(payload, { headers: { "content-type": "application/octet-stream" } })
        }
        if (url.pathname === "/redirect") {
          return new Response(null, { status: 302, headers: { location: "/asset" } })
        }
        if (url.pathname === "/other") {
          return new Response(new TextEncoder().encode("tampered-payload"), {
            headers: { "content-type": "application/octet-stream" },
          })
        }
        if (url.pathname === "/oversize") {
          return new Response(new Uint8Array(payload.byteLength + 64).fill(7))
        }
        if (url.pathname === "/slow") {
          let offset = 0
          const stream = new ReadableStream<Uint8Array>({
            async pull(controller) {
              if (offset >= payload.byteLength) {
                controller.close()
                return
              }
              const chunk = payload.slice(offset, offset + 1024)
              offset += chunk.byteLength
              await Bun.sleep(15)
              controller.enqueue(chunk)
            },
          })
          return new Response(stream)
        }
        return new Response("not found", { status: 404 })
      },
    })
    base = `http://127.0.0.1:${server.port}`
  })

  afterAll(() => {
    server.stop(true)
  })

  const downloadInput = (path: string, overrides: Record<string, unknown> = {}) => ({
    version,
    url: `${base}${path}`,
    sha256: digest,
    size: payload.byteLength,
    assetName,
    ...overrides,
  })

  test("downloads, verifies SHA-256, stages and survives a service restart", async () => {
    const fixture = await makeFixture()
    try {
      const service = makeService(fixture, { downloadHosts: ["127.0.0.1"], allowInsecure: true })
      const initial = await service.startDownload(downloadInput("/redirect"))
      expect(initial.phase).toBe("downloading")
      expect(initial.total).toBe(payload.byteLength)

      const ready = await waitFor(async () => {
        const current = await service.status(version)
        return current.phase === "ready" ? current : null
      })
      expect(ready.received).toBe(payload.byteLength)
      expect(ready.assetName).toBe(assetName)

      const artifact = join(fixture.appRoot, "tmp", "updates", version, "artifact.dmg")
      expect(new Uint8Array(await readFile(artifact))).toEqual(payload)

      // 新的 service 实例（模拟重启）仍能从磁盘读到暂存状态
      const restarted = makeService(fixture, { downloadHosts: ["127.0.0.1"], allowInsecure: true })
      expect((await restarted.status(version)).phase).toBe("ready")

      // 同样的包再次请求下载直接返回 ready，不重复下载
      const again = await restarted.startDownload(downloadInput("/asset"))
      expect(again.phase).toBe("ready")
    } finally {
      await rm(fixture.root, { recursive: true, force: true })
    }
  })

  test("fails on checksum mismatch and removes the partial file", async () => {
    const fixture = await makeFixture()
    try {
      const service = makeService(fixture, { downloadHosts: ["127.0.0.1"], allowInsecure: true })
      await service.startDownload(downloadInput("/other", { sha256: "0".repeat(64), size: 16 }))
      const failed = await waitFor(async () => {
        const current = await service.status(version)
        return current.phase === "error" ? current : null
      })
      expect(failed.error).toContain("校验")
      const dir = join(fixture.appRoot, "tmp", "updates", version)
      await expect(stat(join(dir, "artifact.dmg"))).rejects.toThrow()
      await expect(stat(join(dir, "artifact.dmg.part"))).rejects.toThrow()
    } finally {
      await rm(fixture.root, { recursive: true, force: true })
    }
  })

  test("rejects download sizes larger than declared and oversized streams", async () => {
    const fixture = await makeFixture()
    try {
      const service = makeService(fixture, { downloadHosts: ["127.0.0.1"], allowInsecure: true })
      await service.startDownload(downloadInput("/oversize", { size: 16 }))
      const failed = await waitFor(async () => {
        const current = await service.status(version)
        return current.phase === "error" ? current : null
      })
      expect(failed.error).toContain("大小")
    } finally {
      await rm(fixture.root, { recursive: true, force: true })
    }
  })

  test("validates URLs, hashes, names and versions before downloading", async () => {
    const fixture = await makeFixture()
    try {
      const service = makeService(fixture, { downloadHosts: ["127.0.0.1"], allowInsecure: true })
      await expectUpdateError(service.startDownload(downloadInput("/asset", { url: "https://evil.example/a.dmg" })), "update_bad_request", 400)
      await expectUpdateError(service.startDownload(downloadInput("/asset", { url: "file:///tmp/a.dmg" })), "update_bad_request", 400)
      await expectUpdateError(service.startDownload(downloadInput("/asset", { sha256: "xyz" })), "update_bad_request", 400)
      await expectUpdateError(service.startDownload(downloadInput("/asset", { version: "../1" })), "update_bad_request", 400)
      await expectUpdateError(service.startDownload(downloadInput("/asset", { assetName: "evil.sh" })), "update_bad_request", 400)
      await expectUpdateError(service.startDownload(downloadInput("/asset", { size: 0 })), "update_bad_request", 400)

      // 默认主机白名单会拒绝本地地址
      const strict = makeService(fixture)
      await expectUpdateError(strict.startDownload(downloadInput("/asset")), "update_bad_request", 400)
    } finally {
      await rm(fixture.root, { recursive: true, force: true })
    }
  })

  test("cancels a running download and removes the partial file", async () => {
    const fixture = await makeFixture()
    try {
      const service = makeService(fixture, { downloadHosts: ["127.0.0.1"], allowInsecure: true })
      await service.startDownload(downloadInput("/slow", { size: payload.byteLength }))
      await waitFor(async () => {
        const current = await service.status(version)
        return current.phase === "downloading" && current.received > 0 ? current : null
      })
      const cancelled = await service.cancel()
      expect(cancelled.phase).toBe("idle")
      const part = join(fixture.appRoot, "tmp", "updates", version, "artifact.dmg.part")
      await expect(stat(part)).rejects.toThrow()
    } finally {
      await rm(fixture.root, { recursive: true, force: true })
    }
  })
})

describe("update install", () => {
  const payload = new TextEncoder().encode("install-payload")
  const digest = sha256(payload)
  let server: ReturnType<typeof Bun.serve>
  let base = ""

  beforeAll(() => {
    server = Bun.serve({
      port: 0,
      fetch: () => new Response(payload),
    })
    base = `http://127.0.0.1:${server.port}`
  })

  afterAll(() => {
    server.stop(true)
  })

  const stageUpdate = async (fixture: Fixture, service: UpdateService): Promise<void> => {
    await service.startDownload({
      version,
      url: `${base}/asset`,
      sha256: digest,
      size: payload.byteLength,
      assetName,
    })
    await waitFor(async () => {
      const current = await service.status(version)
      return current.phase === "ready" ? current : null
    })
  }

  test("spawns the macOS helper, schedules shell quit and marks installing", async () => {
    const fixture = await makeFixture()
    try {
      const calls: Array<{ command: string; args: readonly string[]; options: SpawnDetachedOptions }> = []
      const scheduled: Array<{ fn: () => void; delay: number }> = []
      const signalled: number[] = []
      const service = makeService(fixture, {
        downloadHosts: ["127.0.0.1"],
        allowInsecure: true,
        spawnDetached: (command, args, spawnOptions) => {
          calls.push({ command, args, options: spawnOptions })
          return {}
        },
        schedule: (fn, delay) => {
          scheduled.push({ fn, delay })
        },
        signalShell: (pid) => signalled.push(pid),
      })
      await stageUpdate(fixture, service)

      const result = await service.install(version)
      expect(result).toEqual({ ok: true, restarting: true })
      expect(calls).toHaveLength(1)
      const call = calls[0]!
      expect(call.command).toBe("/bin/bash")
      expect(call.args[1]).toBe(join(fixture.appRoot, "tmp", "updates", version, "artifact.dmg"))
      expect(call.args[2]).toBe(fixture.bundle)
      expect(call.args[3]).toBe("424242")
      expect(call.args[4]).toBe(version)
      expect(call.args[5]).toBe(join(fixture.appRoot, "logs", "update.log"))
      const script = await readFile(call.args[0]!, "utf8")
      expect(script).toContain("hdiutil")
      expect(script).toContain("CFBundleShortVersionString")

      expect((await service.status(version)).phase).toBe("installing")
      expect(scheduled).toHaveLength(1)
      expect(scheduled[0]!.delay).toBe(900)
      scheduled[0]!.fn()
      expect(signalled).toEqual([424242])
    } finally {
      await rm(fixture.root, { recursive: true, force: true })
    }
  })

  test("rejects install when the update is not staged or the digest no longer matches", async () => {
    const fixture = await makeFixture()
    try {
      const service = makeService(fixture, { downloadHosts: ["127.0.0.1"], allowInsecure: true })
      await expectUpdateError(service.install("1.2.3"), "update_not_staged", 409)
      await stageUpdate(fixture, service)

      const artifact = join(fixture.appRoot, "tmp", "updates", version, "artifact.dmg")
      await writeFile(artifact, new TextEncoder().encode("X".repeat(payload.byteLength)))
      await expectUpdateError(service.install(version), "update_checksum_mismatch", 409)
      await expect(stat(artifact)).rejects.toThrow()
    } finally {
      await rm(fixture.root, { recursive: true, force: true })
    }
  })

  test("reports unsupported on install outside desktop mode", async () => {
    const fixture = await makeFixture()
    try {
      const service = makeService(fixture, { env: {} })
      await expectUpdateError(service.install(version), "update_unsupported", 409)
    } finally {
      await rm(fixture.root, { recursive: true, force: true })
    }
  })

  test("launches the Windows NSIS updater silently with shell and server pids", async () => {
    const root = await mkdtemp(join(tmpdir(), "OrangeAI-update-win-"))
    try {
      const appRoot = join(root, "app-root")
      const exe = join(root, "OrangeAI", "橙子AI.exe")
      await mkdir(dirname(exe), { recursive: true })
      await writeFile(exe, "MZ")
      await mkdir(appRoot, { recursive: true })
      const env = { ORANGEAI_DESKTOP_EXE: exe, ORANGEAI_SHELL_PID: "5151" }
      const calls: Array<{ command: string; args: readonly string[]; options: SpawnDetachedOptions }> = []
      const signalled: number[] = []
      const windowsService = createUpdateService({
        appRoot,
        logger,
        env,
        platform: "windows",
        arch: "amd64",
        downloadHosts: ["127.0.0.1"],
        allowInsecure: true,
        processId: 6161,
        spawnDetached: (command, args, spawnOptions) => {
          calls.push({ command, args, options: spawnOptions })
          return {}
        },
        signalShell: (pid) => signalled.push(pid),
      })
      const assetName = `OrangeAI_${version}_x64-setup.exe`
      await windowsService.startDownload({
        version,
        url: `${base}/asset`,
        sha256: digest,
        size: payload.byteLength,
        assetName,
      })
      await waitFor(async () => {
        const current = await windowsService.status(version)
        return current.phase === "ready" ? current : null
      })

      expect(await windowsService.install(version)).toEqual({ ok: true, restarting: true })
      expect(calls).toHaveLength(1)
      const call = calls[0]!
      expect(call.command).toBe("powershell.exe")
      expect(call.options).toEqual({ windowsHide: true })
      expect(call.args.slice(0, 4)).toEqual(["-NoProfile", "-ExecutionPolicy", "Bypass", "-File"])
      expect(call.args[4]).toBe(join(appRoot, "tmp", "updates", version, "apply-windows.ps1"))
      const valueAfter = (flag: string): string | undefined => call.args[call.args.indexOf(flag) + 1]
      expect(valueAfter("-Setup")).toBe(join(appRoot, "tmp", "updates", version, "artifact.exe"))
      expect(valueAfter("-TargetExe")).toBe(exe)
      expect(valueAfter("-ShellPid")).toBe("5151")
      expect(valueAfter("-ServerPid")).toBe("6161")
      expect(valueAfter("-Version")).toBe(version)
      expect(valueAfter("-LogPath")).toBe(join(appRoot, "logs", "update.log"))
      const script = await readFile(call.args[4]!, "utf8")
      expect(script).toContain("ArgumentList \"/S\"")
      expect(script).toContain("Stop-Process -Id $procId -Force")
      expect(signalled).toEqual([])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe("update routes", () => {
  let root: string
  let host: EmbeddedHost
  let server: EmbeddedServer
  let address: string
  let savedDesktopExe: string | undefined
  let savedShellPid: string | undefined

  beforeAll(async () => {
    savedDesktopExe = process.env.ORANGEAI_DESKTOP_EXE
    savedShellPid = process.env.ORANGEAI_SHELL_PID
    delete process.env.ORANGEAI_DESKTOP_EXE
    delete process.env.ORANGEAI_SHELL_PID
    root = await mkdtemp(join(tmpdir(), "OrangeAI-update-routes-"))
    const config = baseConfig(root)
    host = await createEmbeddedHost(config, logger)
    server = await createServer({ host, config, logger })
    address = await server.listen()
  }, 30_000)

  afterAll(async () => {
    await server?.close()
    await host?.close()
    await rm(root, { recursive: true, force: true })
    if (savedDesktopExe === undefined) delete process.env.ORANGEAI_DESKTOP_EXE
    else process.env.ORANGEAI_DESKTOP_EXE = savedDesktopExe
    if (savedShellPid === undefined) delete process.env.ORANGEAI_SHELL_PID
    else process.env.ORANGEAI_SHELL_PID = savedShellPid
  }, 30_000)

  test("reports capability and rejects in-app update outside desktop mode", async () => {
    const capability = await fetch(`${address}/api/update/capability`).then((r) => r.json() as Promise<Record<string, unknown>>)
    expect(capability.supported).toBe(false)
    expect(capability.mode).toBe("unavailable")
    expect(typeof capability.reason).toBe("string")

    const status = await fetch(`${address}/api/update/status?version=0.4.10`).then((r) => r.json())
    expect(status).toEqual({ phase: "idle", version: "0.4.10", received: 0, total: 0 })

    const download = await fetch(`${address}/api/update/download`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        version: "0.4.10",
        url: "https://github.com/weizuxiao911/OrangeAI/releases/download/macos-arm64-v0.4.10/OrangeAI_0.4.10_aarch64.dmg",
        sha256: "a".repeat(64),
        size: 1024,
        assetName: "OrangeAI_0.4.10_aarch64.dmg",
      }),
    })
    expect(download.status).toBe(409)
    expect(await download.json()).toMatchObject({ ok: false, error: "update_unsupported" })

    const install = await fetch(`${address}/api/update/install`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ version: "0.4.10" }),
    })
    expect(install.status).toBe(409)
    expect(await install.json()).toMatchObject({ ok: false, error: "update_unsupported" })
  })

  test("keeps the new endpoints same-origin protected", async () => {
    const response = await rawRequest(address, "/api/update/capability", {
      headers: { origin: "http://evil.example", host: "evil.example" },
    })
    expect(response.status).toBe(403)
  })
})

describe("macOS update helper script", () => {
  test.skipIf(process.platform !== "darwin")(
    "replaces the target app from the dmg, stops the old shell and cleans up",
    async () => {
      const root = await mkdtemp(join(tmpdir(), "OrangeAI-update-script-"))
      try {
        const sourceDir = join(root, "dmg-src")
        const newApp = join(sourceDir, "橙子AI.app")
        await mkdir(join(newApp, "Contents", "MacOS"), { recursive: true })
        await writeFile(
          join(newApp, "Contents", "Info.plist"),
          "<plist><dict><key>CFBundleShortVersionString</key><string>0.4.10</string></dict></plist>",
        )
        await writeFile(join(newApp, "Contents", "MacOS", "marker"), "new-version")
        const dmg = join(root, "update.dmg")
        const create = Bun.spawnSync([
          "/usr/bin/hdiutil",
          "create",
          "-volname",
          "OrangeAIUpdateTest",
          "-srcfolder",
          sourceDir,
          "-ov",
          "-format",
          "UDZO",
          dmg,
        ])
        expect(create.exitCode).toBe(0)

        const target = join(root, "Applications", "橙子AI.app")
        await mkdir(join(target, "Contents", "MacOS"), { recursive: true })
        await writeFile(
          join(target, "Contents", "Info.plist"),
          "<plist><dict><key>CFBundleShortVersionString</key><string>0.4.9</string></dict></plist>",
        )
        await writeFile(join(target, "Contents", "MacOS", "marker"), "old-version")

        // 让假壳进程挂到 launchd 下（真实应用由系统托管），退出后可立即从进程表消失
        const launcher = Bun.spawn(["/bin/bash", "-c", "sleep 30 >/dev/null 2>&1 & echo $!"], {
          stdout: "pipe",
          stderr: "ignore",
        })
        const shellPid = Number((await new Response(launcher.stdout).text()).trim())
        await launcher.exited
        expect(Number.isInteger(shellPid) && shellPid > 0).toBe(true)
        const script = join(root, "apply-macos.sh")
        await writeFile(script, MAC_UPDATE_SCRIPT)
        await chmod(script, 0o755)
        const log = join(root, "update.log")

        const proc = Bun.spawn(["/bin/bash", script, dmg, target, String(shellPid), "0.4.10", log], {
          env: { ...process.env, ORANGEAI_UPDATE_SILENT: "1", ORANGEAI_UPDATE_LAUNCH: "/usr/bin/true" },
          stdout: "ignore",
          stderr: "ignore",
        })
        // 模拟 server 在返回后通知桌面壳退出（真实流程由 signalShell 发出）
        await Bun.sleep(500)
        process.kill(shellPid, "SIGTERM")
        expect(await proc.exited).toBe(0)
        expect(await readFile(join(target, "Contents", "Info.plist"), "utf8")).toContain("0.4.10")
        expect(await readFile(join(target, "Contents", "MacOS", "marker"), "utf8")).toBe("new-version")
        await expect(stat(dmg)).rejects.toThrow()
        try {
          process.kill(shellPid, 0)
          throw new Error("old shell still alive")
        } catch (error) {
          expect((error as NodeJS.ErrnoException).code).toBe("ESRCH")
        }
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    },
    20_000,
  )
})
