/**
 * 保留一个沙箱实例供控制台查看，不 kill。
 * 到期（SANDBOX_TIMEOUT_MS，默认 10 分钟）由服务端自动终止，避免持续计费。
 */

import { Sandbox } from "e2b"

const template = process.env.SANDBOX_TEMPLATE ?? "code-interpreter-v1"
const timeoutMs = Number(process.env.SANDBOX_TIMEOUT_MS ?? 600_000)

const sandbox = await Sandbox.create(template, { timeoutMs })
await sandbox.files.write("/tmp/keep-for-inspection.txt", "橙子AI POC 保留实例\n")
console.log(`sandboxId  = ${sandbox.sandboxId}`)
console.log(`template   = ${template}`)
console.log(`timeoutMs  = ${timeoutMs}（到期自动终止）`)
console.log("实例已保留，可在控制台「沙箱实例」查看。")
