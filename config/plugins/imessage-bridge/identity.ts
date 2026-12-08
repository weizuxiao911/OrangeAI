import { spawnSync } from "node:child_process"
import { homedir } from "node:os"
import { join } from "node:path"

export type Identity = {
  account: string
  fullName: string
  handles: string[]
}

/** Lowercase and strip transport prefixes so chat.db handles and Messages buddy ids compare equal. */
export const normalizeHandle = (value: string): string =>
  value
    .trim()
    .toLowerCase()
    .replace(/^mailto:/, "")
    .replace(/^(e|p|sms):/i, "")
    .replace(/[\s\-()]/g, "")
    .replace(/^\+/, "")

const run = (command: string, args: readonly string[], timeout: number): string | undefined => {
  const result = spawnSync(command, [...args], {
    encoding: "utf8",
    timeout,
    maxBuffer: 2 * 1024 * 1024,
  })
  if (result.error || result.status !== 0) return undefined
  return result.stdout ?? ""
}

const SCRIPT_BUDDIES_BY_NAME = [
  "on run argv",
  "  set theName to item 1 of argv",
  '  tell application "Messages" to get id of every buddy whose name is theName',
  "end run",
].join("\n")

/**
 * Auto-bind the trusted sender to the current device's iCloud account.
 * Handles are collected from the account id and from every Messages buddy
 * that shares the iCloud full name, which covers the email and phone number
 * variants an iPhone may send from.
 */
export const readIdentity = (extra: readonly string[] = []): Identity => {
  let account = ""
  let fullName = ""

  const accounts = run("/usr/bin/defaults", ["read", "MobileMeAccounts", "Accounts"], 5000)
  const fromDefaults = accounts?.match(/AccountID\s*=\s*"([^"]+)"/)
  if (fromDefaults?.[1]) account = fromDefaults[1]

  const plistPath = join(homedir(), "Library", "Preferences", "MobileMeAccounts.plist")
  const plist = run("/usr/bin/plutil", ["-p", plistPath], 5000)
  const fromPlist = plist?.match(/"AccountID"\s*=>\s*"([^"]+)"/)
  const name = plist?.match(/"FullUserName"\s*=>\s*"([^"]+)"/)
  if (!account && fromPlist?.[1]) account = fromPlist[1]
  if (name?.[1]) fullName = name[1]

  const handles = new Set<string>()
  const add = (value: string): void => {
    const normalized = normalizeHandle(value)
    if (normalized) handles.add(normalized)
  }

  if (account) {
    add(account)
    const local = account.split("@")[0]
    if (local) add(local)
  }

  if (fullName) {
    const output = run("/usr/bin/osascript", ["-e", SCRIPT_BUDDIES_BY_NAME, "--", fullName], 8000)
    for (const item of (output ?? "").split(",")) {
      const buddyID = item.trim()
      const separator = buddyID.lastIndexOf(":")
      if (separator >= 0) add(buddyID.slice(separator + 1))
    }
  }

  for (const value of extra) add(value)

  return { account, fullName, handles: [...handles] }
}
