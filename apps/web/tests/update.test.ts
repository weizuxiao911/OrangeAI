import { describe, expect, test } from "bun:test"
import {
  NO_UPDATE_INTERVAL,
  cacheTtl,
  compareVersions,
  selectReleaseAsset,
  type UpdateInfo,
} from "../src/services/update.ts"

const digest = `sha256:${"a".repeat(64)}`

describe("release asset selection", () => {
  test("picks the macOS arm64 dmg and reads its digest", () => {
    const assets = [
      { name: "OrangeAI_0.4.10_x86_64.dmg", browser_download_url: "https://example.test/x64.dmg", size: 1, digest },
      {
        name: "OrangeAI_0.4.10_aarch64.dmg",
        browser_download_url: "https://example.test/arm64.dmg",
        size: 347_000_000,
        digest,
      },
    ]
    expect(selectReleaseAsset(assets, { platform: "macos", arch: "arm64" })).toEqual({
      name: "OrangeAI_0.4.10_aarch64.dmg",
      url: "https://example.test/arm64.dmg",
      sha256: "a".repeat(64),
      size: 347_000_000,
    })
    expect(selectReleaseAsset(assets, { platform: "macos", arch: "amd64" })).toEqual({
      name: "OrangeAI_0.4.10_x86_64.dmg",
      url: "https://example.test/x64.dmg",
      sha256: "a".repeat(64),
      size: 1,
    })
  })

  test("picks the Windows setup executable for amd64 and rejects non-installers", () => {
    const assets = [
      { name: "OrangeAI_0.4.10_x64-setup.exe.blockmap", browser_download_url: "https://example.test/a.blockmap", size: 100 },
      {
        name: "OrangeAI_0.4.10_x64-setup.exe",
        browser_download_url: "https://example.test/setup.exe",
        size: 404_000_000,
        digest,
      },
    ]
    expect(selectReleaseAsset(assets, { platform: "windows", arch: "amd64" })).toEqual({
      name: "OrangeAI_0.4.10_x64-setup.exe",
      url: "https://example.test/setup.exe",
      sha256: "a".repeat(64),
      size: 404_000_000,
    })
    expect(selectReleaseAsset(assets, { platform: "windows", arch: "arm64" })).toBeNull()
    expect(selectReleaseAsset(assets, { platform: "macos", arch: "arm64" })).toBeNull()
  })

  test("keeps nullable metadata when the release lacks size or digest", () => {
    const assets = [{ name: "OrangeAI_0.4.10_aarch64.dmg", browser_download_url: "https://example.test/a.dmg" }]
    expect(selectReleaseAsset(assets, { platform: "macos", arch: "arm64" })).toEqual({
      name: "OrangeAI_0.4.10_aarch64.dmg",
      url: "https://example.test/a.dmg",
      sha256: null,
      size: null,
    })
    const badDigest = [{ ...assets[0], digest: "md5:1234", size: 0 }]
    expect(selectReleaseAsset(badDigest, { platform: "macos", arch: "arm64" })).toMatchObject({
      sha256: null,
      size: null,
    })
    expect(selectReleaseAsset(null, { platform: "macos", arch: "arm64" })).toBeNull()
  })

  test("compares versions across canonical and display forms", () => {
    expect(compareVersions("000.004.010", "0.4.9")).toBeGreaterThan(0)
    expect(compareVersions("v0.4.10", "0.4.10")).toBe(0)
    expect(compareVersions("0.4.9", "0.4.10")).toBeLessThan(0)
  })

  test("keeps a short cache for no-update results so new releases show up quickly", () => {
    expect(NO_UPDATE_INTERVAL).toBe(15 * 60 * 1000)
    expect(cacheTtl(null)).toBe(15 * 60 * 1000)
    const info = { version: "0.4.11" } as UpdateInfo
    expect(cacheTtl(info)).toBe(6 * 60 * 60 * 1000)
    expect(cacheTtl(info)).toBeGreaterThan(cacheTtl(null))
  })
})
