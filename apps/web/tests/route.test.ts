import { afterEach, describe, expect, test } from "bun:test"
import {
  routeStateFromURL,
  workbenchLocationFromURL,
  writePathQuery,
  writeWorkbenchHash,
} from "../src/services/route.ts"

const originalWindow = globalThis.window
const historyCalls: Array<{ readonly method: string; readonly target: string }> = []

const installLocation = (url: string): void => {
  const parsed = new URL(url)
  const location = { pathname: parsed.pathname, search: parsed.search }
  ;(globalThis as unknown as { window: unknown }).window = {
    location,
    history: {
      replaceState: (_state: unknown, _title: string, target: string) => {
        historyCalls.push({ method: "replaceState", target })
        const next = new URL(target, "http://example.test")
        location.pathname = next.pathname
        location.search = next.search
      },
      pushState: (_state: unknown, _title: string, target: string) => {
        historyCalls.push({ method: "pushState", target })
        const next = new URL(target, "http://example.test")
        location.pathname = next.pathname
        location.search = next.search
      },
    },
    dispatchEvent: () => true,
  }
}

afterEach(() => {
  ;(globalThis as unknown as { window: unknown }).window = originalWindow
  historyCalls.length = 0
})

describe("scene route parsing", () => {
  test("parses scene, session, work and query flags", () => {
    installLocation("http://example.test/creative/ses_abc/work?path=%2Fworkspace%2Fa.html&browser=https%3A%2F%2Fexample.com&nav=1")
    expect(routeStateFromURL()).toMatchObject({
      scene: "creative",
      sessionID: "ses_abc",
      work: true,
      path: "/workspace/a.html",
      browser: "https://example.com",
    })
    expect(workbenchLocationFromURL()).toEqual({
      open: true,
      path: "/workspace/a.html",
      browser: "https://example.com",
      nav: true,
    })
  })

  test("rejects unknown scene paths and keeps path without opening workbench", () => {
    installLocation("http://example.test/unknown/ses_abc")
    expect(routeStateFromURL()).toBeUndefined()
    installLocation("http://example.test/session/ses_abc?path=%2Fworkspace")
    expect(workbenchLocationFromURL()).toEqual({ open: false, nav: false })
    expect(routeStateFromURL()?.path).toBe("/workspace")
  })

  test("writes workbench state and path queries through replaceState", () => {
    installLocation("http://example.test/session/ses_abc")
    writeWorkbenchHash(true)
    expect(historyCalls.at(-1)).toEqual({ method: "replaceState", target: "/session/ses_abc/work" })
    writePathQuery("/workspace/file.html")
    expect(historyCalls.at(-1)?.target).toBe("/session/ses_abc/work?path=%2Fworkspace%2Ffile.html")
    expect(workbenchLocationFromURL().path).toBe("/workspace/file.html")
  })
})
