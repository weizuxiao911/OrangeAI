import { describe, expect, test } from "bun:test"
import {
  clearRepoRootCache,
  discoverRepositories,
  findRepoRoot,
  joinPath,
  parentDir,
} from "../src/services/workspacePaths.ts"

describe("workspace git repository discovery", () => {
  test("walks up to find the containing repository (including .git file worktrees)", async () => {
    clearRepoRootCache()
    const repos = new Set(["/work/app"])
    const stat = async (path: string): Promise<unknown> => {
      const dir = path.replace(/\/\.git$/, "")
      if (!repos.has(dir)) throw new Error("ENOENT")
      return { type: "file" }
    }
    expect(await findRepoRoot("/work/app/packages/web/src", stat)).toBe("/work/app")
    clearRepoRootCache("/work/app/packages/web/src")
    expect(await findRepoRoot("/work/other", stat)).toBeUndefined()
  })

  test("returns the containing repo and still scans nested repos below the workspace", async () => {
    clearRepoRootCache()
    const repos = new Set(["/work/app", "/work/app/sub/tools/pkg"])
    const children = new Map<string, readonly string[]>([
      ["/work/app/sub", ["tools"]],
      ["/work/app/sub/tools", ["pkg"]],
    ])
    let listCalls = 0
    const result = await discoverRepositories("/work/app/sub", {
      stat: async (path) => {
        const dir = path.replace(/\/\.git$/, "")
        if (!repos.has(dir)) throw new Error("ENOENT")
        return {}
      },
      list: async (dir) => {
        listCalls += 1
        return (children.get(dir) ?? []).map((name) => ({ path: name, type: "directory" }))
      },
    })
    expect(result).toEqual(["/work/app", "/work/app/sub/tools/pkg"])
    expect(listCalls).toBe(2)
  })

  test("workspace root as repo root also discovers nested repos", async () => {
    clearRepoRootCache()
    const repos = new Set(["/work", "/work/tools/sub"])
    const children = new Map<string, readonly string[]>([
      ["/work", ["tools", "docs"]],
      ["/work/tools", ["sub"]],
      ["/work/docs", []],
    ])
    const result = await discoverRepositories("/work", {
      stat: async (path) => {
        const dir = path.replace(/\/\.git$/, "")
        if (!repos.has(dir)) throw new Error("ENOENT")
        return {}
      },
      list: async (dir) =>
        (children.get(dir) ?? []).map((name) => ({ path: name, type: "directory" })),
    })
    expect(result).toEqual(["/work", "/work/tools/sub"])
  })

  test("discovers nested repos under a non-repo workspace and skips ignored/hidden dirs", async () => {
    clearRepoRootCache()
    const repos = new Set(["/work/a", "/work/group/b", "/work/node_modules/pkg"])
    const children = new Map<string, readonly string[]>([
      ["/work", ["a", "group", "node_modules", ".backup", "docs"]],
      ["/work/group", ["b", "plain"]],
      ["/work/docs", []],
      ["/work/group/plain", []],
    ])
    const result = await discoverRepositories("/work", {
      stat: async (path) => {
        const dir = path.replace(/\/\.git$/, "")
        if (!repos.has(dir)) throw new Error("ENOENT")
        return {}
      },
      list: async (dir) =>
        (children.get(dir) ?? []).map((name) => ({ path: name, type: "directory" })),
    })
    expect(result).toEqual(["/work/a", "/work/group/b"])
  })

  test("keeps path helpers consistent for nested directories", () => {
    expect(parentDir("/work/a/b")).toBe("/work/a")
    expect(joinPath("/work/a", "b/c.md")).toBe("/work/a/b/c.md")
    clearRepoRootCache()
  })
})
