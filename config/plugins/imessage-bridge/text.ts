export type QuickAction = "status" | "help" | undefined

export type ParsedCommand = {
  text: string
  to: string
  newSession: boolean
  quick: QuickAction
}

/** Leading-line directives: /to <handle|name>, /状态, /新对话, /帮助. */
export const parseCommand = (raw: string): ParsedCommand => {
  const text = raw.trim()
  const firstLine = text.split("\n")[0] ?? ""
  const match = firstLine.match(/^\s*\/(to|状态|新对话|新会话|帮助|help|status|reset)\b(.*)$/i)
  if (!match) return { text, to: "", newSession: false, quick: undefined }

  const command = (match[1] ?? "").toLowerCase()
  const argument = (match[2] ?? "").trim()
  const rest = text.slice(firstLine.length).trim()

  if (command === "to") return { text: rest, to: argument, newSession: false, quick: undefined }
  if (command === "状态" || command === "status") {
    return { text: rest, to: "", newSession: false, quick: "status" }
  }
  if (command === "帮助" || command === "help") {
    return { text: rest, to: "", newSession: false, quick: "help" }
  }
  if (command === "新对话" || command === "新会话" || command === "reset") {
    return { text: rest, to: "", newSession: true, quick: undefined }
  }
  return { text: rest, to: "", newSession: false, quick: undefined }
}

/** Split assistant text into iMessage-sized chunks, preferring line boundaries. */
export const chunkText = (raw: string, size: number): string[] => {
  const clean = raw.replace(/\r\n/g, "\n").trim()
  if (!clean) return []
  const limit = Math.max(200, Math.min(size, 4000))
  if (clean.length <= limit) return [clean]

  const pieces: string[] = []
  let current = ""
  for (const line of clean.split("\n")) {
    const candidate = current ? `${current}\n${line}` : line
    if (candidate.length > limit && current) {
      pieces.push(current)
      current = line
    } else {
      current = candidate
    }
  }
  if (current) pieces.push(current)

  const bounded = pieces.flatMap((piece) => {
    if (piece.length <= limit) return [piece]
    const parts: string[] = []
    for (let index = 0; index < piece.length; index += limit) {
      parts.push(piece.slice(index, index + limit))
    }
    return parts
  })

  const total = bounded.length
  return bounded.map((piece, index) => `(${index + 1}/${total}) ${piece}`)
}
