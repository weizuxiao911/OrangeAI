import { describe, expect, test } from "bun:test"
import { EventEmitter } from "node:events"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { ChildProcess } from "node:child_process"
import type { FastifyReply, FastifyRequest } from "fastify"
import { openPath } from "../src/api/fs.ts"
import { createLogger } from "../src/logging.ts"

const fakeRequest = (path: string): FastifyRequest =>
  ({ query: { path }, headers: {} }) as unknown as FastifyRequest

const fakeReply = (): { reply: FastifyReply; sent: unknown[] } => {
  const sent: unknown[] = []
  const reply = {
    send(payload: unknown) {
      sent.push(payload)
      return this
    },
    status() {
      return this
    },
  } as unknown as FastifyReply
  return { reply, sent }
}

describe("openPath launcher safety", () => {
  test("passes paths as literal arguments without shell interpretation", async () => {
    const root = await mkdtemp(join(tmpdir(), "OrangeAI-open-"))
    try {
      const filename = "-weird & | ; name.txt"
      await writeFile(join(root, filename), "content")
      let captured: { command: string; args: readonly string[]; options: unknown } | undefined
      const launcher = ((command: string, args: readonly string[], options: unknown) => {
        captured = { command, args, options }
        const child = new EventEmitter() as unknown as ChildProcess
        child.unref = () => undefined
        setTimeout(() => child.emit("spawn"), 0)
        return child
      }) as unknown as Parameters<typeof openPath>[4]
      const { reply, sent } = fakeReply()
      await openPath(fakeRequest(join(root, filename)), reply, [root], createLogger("error"), launcher)
      expect(captured?.args).toEqual([join(root, filename)])
      expect(captured?.options).toMatchObject({ detached: true, stdio: "ignore" })
      expect(sent).toHaveLength(1)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("returns a server error when the launcher fails to start", async () => {
    const root = await mkdtemp(join(tmpdir(), "OrangeAI-open-fail-"))
    try {
      await writeFile(join(root, "file.txt"), "content")
      const launcher = (() => {
        const child = new EventEmitter() as unknown as ChildProcess
        child.unref = () => undefined
        setTimeout(() => child.emit("error", new Error("spawn ENOENT")), 0)
        return child
      }) as unknown as Parameters<typeof openPath>[4]
      const { reply } = fakeReply()
      await expect(
        openPath(fakeRequest(join(root, "file.txt")), reply, [root], createLogger("error"), launcher),
      ).rejects.toMatchObject({ status: 500 })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
