import { describe, expect, test } from "bun:test"
import { stat } from "node:fs/promises"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

describe("OpenCode SDK compatibility contract", () => {
  test("resolves internal host entry and core PTY exports", async () => {
    const entry = fileURLToPath(import.meta.resolve("@opencode/sdk"))
    const hostModule = join(dirname(entry), "internal", "host.js")
    expect((await stat(hostModule)).isFile()).toBe(true)
    for (const specifier of [
      "@opencode/core/location-service-map",
      "@opencode/core/pty",
      "@opencode/core/pty/protocol",
    ]) {
      expect(() => import.meta.resolve(specifier)).not.toThrow()
    }
  })
})
