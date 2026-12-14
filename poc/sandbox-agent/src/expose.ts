/**
 * 入网验证：在沙箱里起一个 HTTP 服务，取它的公网地址，供外部访问。
 * 用法：bun run src/expose.ts <sandboxId> [port]
 */

import { Sandbox } from "e2b"

const sandboxId = process.argv[2] ?? process.env.SANDBOX_ID
const port = Number(process.argv[3] ?? process.env.PORT ?? 8000)
if (!sandboxId) {
  console.error("用法：bun run src/expose.ts <sandboxId> [port]")
  process.exit(1)
}

const sandbox = await Sandbox.connect(sandboxId)
await sandbox.commands.run(
  `nohup python3 -m http.server ${port} --directory /tmp >/tmp/http-${port}.log 2>&1 &`,
)
const host = sandbox.getHost(port)
console.log(`sandboxId = ${sandbox.sandboxId}`)
console.log(`port      = ${port}`)
console.log(`URL       = https://${host}`)
