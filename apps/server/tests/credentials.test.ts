import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { EmbeddedHost } from "../src/host.ts"
import {
  deleteGlobalCredential,
  importGlobalCredentials,
  type EndpointDiscovery,
} from "../src/global-credentials.ts"
import { createLogger } from "../src/logging.ts"

interface FakeCredential {
  id: string
  integrationID: string
  label: string
  active: boolean
  value: { type: "key"; key: string }
}

const createFakeHost = (initial: readonly FakeCredential[]) => {
  const store = new Map(initial.map((credential) => [credential.id, { ...credential }]))
  const calls = { creates: 0, updates: 0, activates: 0, removes: 0 }
  const host = {
    credential: {
      list: async () => [...store.values()],
      create: async (input: {
        id: string
        integrationID: string
        label: string
        value: { type: "key"; key: string }
        activate?: boolean
      }) => {
        calls.creates += 1
        const entry: FakeCredential = {
          id: input.id,
          integrationID: input.integrationID,
          label: input.label,
          active: input.activate !== false,
          value: input.value,
        }
        store.set(input.id, entry)
        return entry
      },
      update: async ({ credentialID, label }: { credentialID: string; label: string }) => {
        calls.updates += 1
        const item = store.get(credentialID)
        if (item) item.label = label
      },
      activate: async ({ credentialID }: { credentialID: string }) => {
        calls.activates += 1
        const item = store.get(credentialID)
        if (!item) return
        for (const credential of store.values()) credential.active = credential.id === credentialID
      },
      remove: async ({ credentialID }: { credentialID: string }) => {
        calls.removes += 1
        store.delete(credentialID)
      },
    },
  } as unknown as EmbeddedHost
  return { host, store, calls }
}

describe("global credential synchronisation", () => {
  let root: string
  let remote: FakeCredential[] = []
  let deletes: string[] = []
  let hanging = false
  let stub: ReturnType<typeof Bun.serve>
  let endpointUrl: string

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "OrangeAI-credentials-"))
    stub = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        if (hanging) return new Promise<Response>(() => undefined)
        const url = new URL(request.url)
        if (request.method === "GET" && url.pathname === "/api/credential") {
          return Response.json({ data: remote })
        }
        if (request.method === "DELETE" && url.pathname.startsWith("/api/credential/")) {
          deletes.push(decodeURIComponent(url.pathname.slice("/api/credential/".length)))
          return new Response(null, { status: 204 })
        }
        return new Response("not found", { status: 404 })
      },
    })
    endpointUrl = `http://127.0.0.1:${stub.port}`
  })

  afterAll(async () => {
    hanging = false
    stub.stop(true)
    await rm(root, { recursive: true, force: true })
  })

  const discover: EndpointDiscovery = async () => ({ url: endpointUrl })
  const logger = createLogger("error")

  test("imports remote credentials without removing local ones on the first sync", async () => {
    const statePath = join(root, "first-state.json")
    const { host, store } = createFakeHost([
      {
        id: "local-1",
        integrationID: "integration-local",
        label: "Local",
        active: true,
        value: { type: "key", key: "local-secret" },
      },
    ])
    remote = [
      {
        id: "cred-1",
        integrationID: "integration-a",
        label: "Remote",
        active: true,
        value: { type: "key", key: "remote-secret" },
      },
    ]
    await importGlobalCredentials(host, logger, statePath, { discover, timeoutMs: 500 })
    expect(store.has("local-1")).toBe(true)
    expect(store.get("cred-1")?.value.key).toBe("remote-secret")
    expect(JSON.parse(await readFile(statePath, "utf8"))).toEqual(["cred-1"])
  })

  test("updates changed values and labels for existing IDs", async () => {
    const statePath = join(root, "update-state.json")
    await writeFile(statePath, JSON.stringify(["cred-1"]))
    const { host, store } = createFakeHost([
      {
        id: "cred-1",
        integrationID: "integration-a",
        label: "Old label",
        active: false,
        value: { type: "key", key: "old-secret" },
      },
    ])
    remote = [
      {
        id: "cred-1",
        integrationID: "integration-a",
        label: "New label",
        active: true,
        value: { type: "key", key: "new-secret" },
      },
    ]
    await importGlobalCredentials(host, logger, statePath, { discover, timeoutMs: 500 })
    expect(store.get("cred-1")).toMatchObject({
      label: "New label",
      active: true,
      value: { type: "key", key: "new-secret" },
    })

    remote = [{ ...remote[0]!, label: "Label only" }]
    await importGlobalCredentials(host, logger, statePath, { discover, timeoutMs: 500 })
    expect(store.get("cred-1")?.label).toBe("Label only")
  })

  test("keeps local credentials when the state file is corrupt", async () => {
    const statePath = join(root, "corrupt-state.json")
    await writeFile(statePath, "{not json")
    const { host, store } = createFakeHost([
      {
        id: "cred-1",
        integrationID: "integration-a",
        label: "Managed maybe",
        active: true,
        value: { type: "key", key: "remote-secret" },
      },
      {
        id: "local-1",
        integrationID: "integration-local",
        label: "Local",
        active: true,
        value: { type: "key", key: "local-secret" },
      },
    ])
    remote = []
    await importGlobalCredentials(host, logger, statePath, { discover, timeoutMs: 500 })
    expect(store.has("cred-1")).toBe(true)
    expect(store.has("local-1")).toBe(true)
    expect(JSON.parse(await readFile(statePath, "utf8"))).toEqual([])
    const files = await readdir(root)
    expect(files.some((name) => name.startsWith("corrupt-state.json.corrupt-"))).toBe(true)
  })

  test("removes only managed IDs that disappear remotely", async () => {
    const statePath = join(root, "remove-state.json")
    await writeFile(statePath, JSON.stringify(["cred-1"]))
    const { host, store } = createFakeHost([
      {
        id: "cred-1",
        integrationID: "integration-a",
        label: "Managed",
        active: true,
        value: { type: "key", key: "remote-secret" },
      },
      {
        id: "local-1",
        integrationID: "integration-local",
        label: "Local",
        active: true,
        value: { type: "key", key: "local-secret" },
      },
    ])
    remote = []
    await importGlobalCredentials(host, logger, statePath, { discover, timeoutMs: 500 })
    expect(store.has("cred-1")).toBe(false)
    expect(store.has("local-1")).toBe(true)
    expect(JSON.parse(await readFile(statePath, "utf8"))).toEqual([])
  })

  test("forwards deletion only for managed credential IDs", async () => {
    const statePath = join(root, "delete-state.json")
    await writeFile(statePath, JSON.stringify(["cred-1"]))
    deletes = []
    const { host } = createFakeHost([])
    await deleteGlobalCredential("local-1", logger, statePath, { discover, timeoutMs: 500 })
    expect(deletes).toEqual([])
    expect(JSON.parse(await readFile(statePath, "utf8"))).toEqual(["cred-1"])

    await deleteGlobalCredential("cred-1", logger, statePath, { discover, timeoutMs: 500 })
    expect(deletes).toEqual(["cred-1"])
    expect(JSON.parse(await readFile(statePath, "utf8"))).toEqual([])
  })

  test("times out a hanging remote service instead of blocking", async () => {
    const statePath = join(root, "timeout-state.json")
    const { host } = createFakeHost([])
    remote = []
    hanging = true
    const started = Date.now()
    try {
      await importGlobalCredentials(host, logger, statePath, { discover, timeoutMs: 150 })
      expect(Date.now() - started).toBeLessThan(1_500)
    } finally {
      hanging = false
    }
  })
})
