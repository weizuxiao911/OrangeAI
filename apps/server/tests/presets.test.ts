import { describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { syncFactoryPresets } from "../src/presets.ts"

const setup = async () => {
  const root = await mkdtemp(join(tmpdir(), "preset-sync-"))
  const factory = join(root, "factory")
  const config = join(root, "config")
  await mkdir(join(factory, "skills", "demo"), { recursive: true })
  await writeFile(join(factory, "opencode.json"), '{ "model": "a" }\n')
  await writeFile(join(factory, "skills", "demo", "SKILL.md"), "v1\n")
  return { root, factory, config }
}

describe("syncFactoryPresets", () => {
  test("首次同步写入全部出厂文件", async () => {
    const { factory, config } = await setup()
    const result = await syncFactoryPresets({ configDir: config, factoryDir: factory })
    expect([...result.added].sort()).toEqual(["opencode.json", "skills/demo/SKILL.md"])
    expect(await readFile(join(config, "opencode.json"), "utf8")).toBe('{ "model": "a" }\n')
  })

  test("出厂文件被改过后仍被覆盖，用户自己的文件保留", async () => {
    const { factory, config } = await setup()
    await syncFactoryPresets({ configDir: config, factoryDir: factory })
    await writeFile(join(config, "opencode.json"), '{ "model": "user" }\n')
    await writeFile(join(config, "mine.md"), "mine\n")
    await writeFile(join(factory, "opencode.json"), '{ "model": "b" }\n')

    const result = await syncFactoryPresets({ configDir: config, factoryDir: factory })
    expect(result.updated).toEqual(["opencode.json"])
    expect(await readFile(join(config, "opencode.json"), "utf8")).toBe('{ "model": "b" }\n')
    expect(await readFile(join(config, "mine.md"), "utf8")).toBe("mine\n")
  })

  test("包内移除的文件同步删除，用户文件不动", async () => {
    const { factory, config } = await setup()
    await syncFactoryPresets({ configDir: config, factoryDir: factory })
    await writeFile(join(config, "mine.md"), "mine\n")
    await rm(join(factory, "skills", "demo", "SKILL.md"))

    const result = await syncFactoryPresets({ configDir: config, factoryDir: factory })
    expect(result.removed).toEqual(["skills/demo/SKILL.md"])
    await expect(readFile(join(config, "skills/demo/SKILL.md"), "utf8")).rejects.toThrow()
    expect(await readFile(join(config, "mine.md"), "utf8")).toBe("mine\n")
  })

  test("内容一致时不重复写入", async () => {
    const { factory, config } = await setup()
    await syncFactoryPresets({ configDir: config, factoryDir: factory })
    const result = await syncFactoryPresets({ configDir: config, factoryDir: factory })
    expect(result.added).toEqual([])
    expect(result.updated).toEqual([])
    expect(result.kept.length).toBe(2)
  })
})
