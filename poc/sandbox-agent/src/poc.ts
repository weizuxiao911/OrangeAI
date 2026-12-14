/**
 * 阿里云智能体沙箱（极速版）最小验证：
 *   创建沙箱 → 执行命令 → 写读文件 → 执行代码 → 释放
 *
 * 连接参数从 .env 读取（Bun 自动加载），不硬编码、不打印完整 Key。
 */

import { Sandbox } from "e2b"

const required = ["E2B_API_KEY", "E2B_API_URL", "E2B_DOMAIN"] as const

const mask = (value: string): string =>
  value.length <= 8 ? "****" : `${value.slice(0, 4)}…${value.slice(-4)}`

const checkEnv = (): void => {
  const missing = required.filter((name) => !process.env[name])
  if (missing.length > 0) {
    console.error(`缺少环境变量：${missing.join(", ")}`)
    console.error("在 poc/sandbox-agent/.env 中配置（参考 .env.example）。")
    process.exit(1)
  }
}

const step = (title: string): void => {
  console.log(`\n── ${title} ──`)
}

const main = async (): Promise<void> => {
  checkEnv()
  const template = process.env.SANDBOX_TEMPLATE ?? "code-interpreter-v1"
  console.log("配置：")
  console.log(`  E2B_API_URL = ${process.env.E2B_API_URL}`)
  console.log(`  E2B_DOMAIN  = ${process.env.E2B_DOMAIN}`)
  console.log(`  E2B_API_KEY = ${mask(process.env.E2B_API_KEY ?? "")}`)
  console.log(`  template    = ${template}`)

  step("创建沙箱")
  const sandbox = await Sandbox.create(template)
  console.log(`  sandboxId = ${sandbox.sandboxId}`)

  try {
    step("执行命令")
    const result = await sandbox.commands.run("uname -a && echo hello-from-sandbox")
    console.log(`  exitCode = ${result.exitCode}`)
    console.log(`  stdout   = ${result.stdout.trim()}`)
    if (result.stderr.trim()) console.log(`  stderr   = ${result.stderr.trim()}`)

    step("写读文件")
    const filePath = "/tmp/poc-sandbox-agent.txt"
    await sandbox.files.write(filePath, "橙子AI sandbox POC\n")
    const content = await sandbox.files.read(filePath)
    console.log(`  ${filePath} = ${JSON.stringify(content)}`)
    const listing = await sandbox.commands.run("ls -la /tmp | grep poc-sandbox-agent")
    console.log(`  ${listing.stdout.trim()}`)

    step("执行代码（python）")
    const code = await sandbox.commands.run(
      "python3 -c 'import platform, sys; print(sys.version.split()[0], platform.machine())'",
    )
    console.log(`  exitCode = ${code.exitCode}`)
    console.log(`  stdout   = ${code.stdout.trim()}`)

    step("网络策略（通过 API 设置出网）")
    await sandbox.updateNetwork({ allowInternetAccess: true })
    console.log("  updateNetwork({ allowInternetAccess: true }) 成功")
    const net = await sandbox.commands.run(
      "python3 -c 'import urllib.request; print(urllib.request.urlopen(\"https://example.com\", timeout=8).status)'",
    )
    console.log(`  exitCode = ${net.exitCode}`)
    console.log(`  stdout   = ${net.stdout.trim()}`)
    if (net.stderr.trim()) console.log(`  stderr   = ${net.stderr.trim()}`)
  } finally {
    step("释放沙箱")
    await sandbox.kill()
    console.log("  已释放")
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  console.error(`\n失败：${message}`)
  process.exit(1)
})
