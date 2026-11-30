import type {
  SessionMessageAssistant,
  SessionMessageAssistantReasoning,
  SessionMessageAssistantTool,
  SessionMessageInfo,
  SessionStructuredError,
  ToolContent,
} from "@opencode/client"
import type { ServerEvent } from "./api"

export interface StreamContext {
  readonly agent: string
  readonly model: { readonly id: string; readonly providerID: string }
}

export interface StreamResult {
  readonly messages: readonly SessionMessageInfo[]
  readonly touched: boolean
  readonly finished: boolean
}

type Data = Record<string, unknown>

const MAX_TOOL_TEXT = 50_000
const MAX_MESSAGE_TEXT = 500_000

const limitText = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, max)}\n\n… 内容过长，已截断 ${text.length - max} 字符`

/**
 * Subagent progress can carry a full nested runtime snapshot in metadata.
 * The UI only needs question/answer/provider hints; keeping the rest alive in
 * message state makes long subagent runs exhaust the renderer heap.
 */
const compactMetadata = (value: unknown): Data | undefined => {
  const record = recordOf(value)
  if (!record) return undefined
  const next: Data = {}
  if (Array.isArray(record.answers)) next.answers = record.answers
  if (record.questions !== undefined) next.questions = record.questions
  if (typeof record.provider === "string") next.provider = record.provider
  return Object.keys(next).length > 0 ? next : undefined
}

const compactToolContent = (
  content: readonly ToolContent[],
): [ToolContent, ...ToolContent[]] => {
  const next = content.map((part) =>
    part.type === "text" ? { ...part, text: limitText(part.text, MAX_TOOL_TEXT) } : part,
  )
  return next as [ToolContent, ...ToolContent[]]
}

const compactAssistantContent = (
  content: unknown,
): SessionMessageAssistant["content"] | undefined => {
  if (!Array.isArray(content)) return undefined
  return content.map((input) => {
    if (typeof input !== "object" || input === null) return input
    const part = input as Record<string, unknown>
    if (part.type === "text" || part.type === "reasoning") {
      if (typeof part.text !== "string") return part
      return { ...part, text: limitText(part.text, MAX_MESSAGE_TEXT) }
    }
    if (part.type !== "tool" || typeof part.state !== "object" || part.state === null) {
      return part
    }
    const state = part.state as Record<string, unknown>
    const metadata = compactMetadata(state.metadata)
    const toolContent = Array.isArray(state.content)
      ? compactToolContent(state.content as ToolContent[])
      : undefined
    return {
      ...part,
      state: {
        ...state,
        ...(metadata ? { metadata } : {}),
        ...(toolContent ? { content: toolContent } : {}),
      },
    }
  }) as SessionMessageAssistant["content"]
}

const dataOf = (event: ServerEvent): Data => event.data ?? {}

const stringOf = (data: unknown, key: string): string | undefined => {
  if (typeof data !== "object" || data === null) return undefined
  const value = (data as Data)[key]
  return typeof value === "string" && value.length > 0 ? value : undefined
}

const numberOf = (data: Data, key: string): number | undefined => {
  const value = data[key]
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

const recordOf = (data: unknown): Data | undefined =>
  typeof data === "object" && data !== null && !Array.isArray(data) ? (data as Data) : undefined

const isAssistant = (message: SessionMessageInfo): message is SessionMessageAssistant =>
  message.type === "assistant"

const sortMessages = (messages: readonly SessionMessageInfo[]): readonly SessionMessageInfo[] =>
  [...messages].sort((left, right) => (left.time?.created ?? 0) - (right.time?.created ?? 0))

const updateAssistant = (
  messages: readonly SessionMessageInfo[],
  id: string,
  update: (message: SessionMessageAssistant) => SessionMessageAssistant,
): readonly SessionMessageInfo[] =>
  messages.map((message) => (isAssistant(message) && message.id === id ? update(message) : message))

const ensureAssistant = (
  messages: readonly SessionMessageInfo[],
  id: string,
  context: StreamContext,
  created: number,
  agent?: string,
  model?: { readonly id: string; readonly providerID: string },
): readonly SessionMessageInfo[] => {
  const existing = messages.find((message) => isAssistant(message) && message.id === id)
  if (existing) {
    if (!agent && !model) return messages
    return updateAssistant(messages, id, (message) => ({
      ...message,
      ...(agent ? { agent } : {}),
      ...(model ? { model } : {}),
    }))
  }
  const assistant: SessionMessageAssistant = {
    type: "assistant",
    id,
    agent: agent ?? context.agent,
    model: model ?? context.model,
    time: { created },
    content: [],
  }
  return sortMessages([...messages, assistant])
}

const lastTextIndex = (content: SessionMessageAssistant["content"]): number => {
  for (let index = content.length - 1; index >= 0; index -= 1) {
    if (content[index]?.type === "text") return index
  }
  return -1
}

const lastReasoningIndex = (content: SessionMessageAssistant["content"]): number => {
  for (let index = content.length - 1; index >= 0; index -= 1) {
    if (content[index]?.type === "reasoning") return index
  }
  return -1
}

const appendText = (
  content: SessionMessageAssistant["content"],
  delta: string,
): SessionMessageAssistant["content"] => {
  const index = lastTextIndex(content)
  if (index < 0) return [...content, { type: "text", text: delta }]
  const part = content[index]
  if (!part || part.type !== "text") return content
  return content.map((item, position) =>
    position === index
      ? { ...part, text: limitText(part.text + delta, MAX_MESSAGE_TEXT) }
      : item,
  )
}

const setText = (
  content: SessionMessageAssistant["content"],
  text: string,
): SessionMessageAssistant["content"] => {
  const index = lastTextIndex(content)
  const next = limitText(text, MAX_MESSAGE_TEXT)
  if (index < 0) return [...content, { type: "text", text: next }]
  return content.map((item, position) => (position === index ? { ...item, text: next } : item))
}

const startText = (
  content: SessionMessageAssistant["content"],
): SessionMessageAssistant["content"] => {
  const last = content[content.length - 1]
  if (last?.type === "text" && last.text.length === 0) return content
  return [...content, { type: "text", text: "" }]
}

const appendReasoning = (
  content: SessionMessageAssistant["content"],
  delta: string,
  created: number,
): SessionMessageAssistant["content"] => {
  const index = lastReasoningIndex(content)
  if (index < 0) {
    return [...content, { type: "reasoning", text: delta, time: { created } }]
  }
  const part = content[index]
  if (!part || part.type !== "reasoning") return content
  return content.map((item, position) =>
    position === index
      ? { ...part, text: limitText(part.text + delta, MAX_MESSAGE_TEXT) }
      : item,
  )
}

const setReasoning = (
  content: SessionMessageAssistant["content"],
  text: string,
  completed: number,
): SessionMessageAssistant["content"] => {
  const index = lastReasoningIndex(content)
  const next = limitText(text, MAX_MESSAGE_TEXT)
  if (index < 0) {
    return [
      ...content,
      { type: "reasoning", text: next, time: { created: completed, completed } },
    ]
  }
  return content.map((item, position) => {
    if (position !== index || item.type !== "reasoning") return item
    const part: SessionMessageAssistantReasoning = {
      ...item,
      text: next,
      time: { ...item.time, created: item.time?.created ?? completed, completed },
    }
    return part
  })
}

const startReasoning = (
  content: SessionMessageAssistant["content"],
  created: number,
): SessionMessageAssistant["content"] => {
  const last = content[content.length - 1]
  if (last?.type === "reasoning" && last.text.length === 0) return content
  return [...content, { type: "reasoning", text: "", time: { created } }]
}

const findTool = (
  content: SessionMessageAssistant["content"],
  id: string,
): SessionMessageAssistantTool | undefined => {
  for (const part of content) {
    if (part.type === "tool" && part.id === id) return part
  }
  return undefined
}

const upsertTool = (
  content: SessionMessageAssistant["content"],
  id: string,
  name: string,
  update: (tool: SessionMessageAssistantTool | undefined) => SessionMessageAssistantTool,
): SessionMessageAssistant["content"] => {
  const existing = findTool(content, id)
  if (!existing) return [...content, update(undefined)]
  return content.map((part) => (part.type === "tool" && part.id === id ? update(part) : part))
}

const parseJson = (text: string | undefined): Record<string, never> | undefined => {
  if (!text) return undefined
  try {
    const parsed = JSON.parse(text) as unknown
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, never>) : undefined
  } catch {
    return undefined
  }
}

const terminal = (messages: readonly SessionMessageInfo[], at: number): readonly SessionMessageInfo[] => {
  let last: SessionMessageAssistant | undefined
  for (const message of messages) {
    if (isAssistant(message)) last = message
  }
  if (!last || last.time.completed !== undefined) return messages
  return updateAssistant(messages, last.id, (message) => ({
    ...message,
    time: { ...message.time, completed: at },
  }))
}

export const applyStreamEvent = (
  current: readonly SessionMessageInfo[],
  event: ServerEvent,
  context: StreamContext,
): StreamResult => {
  const data = dataOf(event)
  const at = numberOf(data, "started") ?? event.created ?? Date.now()

  switch (event.type) {
    case "session.step.started": {
      const id = stringOf(data, "assistantMessageID")
      if (!id) return { messages: current, touched: false, finished: false }
      const agent = stringOf(data, "agent")
      const modelData = recordOf(data.model)
      const model = modelData
        ? {
            id: stringOf(modelData, "id") ?? context.model.id,
            providerID: stringOf(modelData, "providerID") ?? context.model.providerID,
          }
        : undefined
      return {
        messages: ensureAssistant(current, id, context, at, agent, model),
        touched: true,
        finished: false,
      }
    }

    case "session.text.started": {
      const id = stringOf(data, "assistantMessageID")
      if (!id) return { messages: current, touched: false, finished: false }
      const messages = ensureAssistant(current, id, context, at)
      return {
        messages: updateAssistant(messages, id, (message) => ({
          ...message,
          content: startText(message.content),
        })),
        touched: true,
        finished: false,
      }
    }

    case "session.text.delta": {
      const id = stringOf(data, "assistantMessageID")
      const delta = stringOf(data, "delta")
      if (!id || delta === undefined) return { messages: current, touched: false, finished: false }
      const messages = ensureAssistant(current, id, context, at)
      return {
        messages: updateAssistant(messages, id, (message) => ({
          ...message,
          content: appendText(message.content, delta),
        })),
        touched: true,
        finished: false,
      }
    }

    case "session.text.ended": {
      const id = stringOf(data, "assistantMessageID")
      const text = stringOf(data, "text")
      if (!id || text === undefined) return { messages: current, touched: false, finished: false }
      const messages = ensureAssistant(current, id, context, at)
      return {
        messages: updateAssistant(messages, id, (message) => ({
          ...message,
          content: setText(message.content, text),
        })),
        touched: true,
        finished: false,
      }
    }

    case "session.reasoning.started": {
      const id = stringOf(data, "assistantMessageID")
      if (!id) return { messages: current, touched: false, finished: false }
      const messages = ensureAssistant(current, id, context, at)
      return {
        messages: updateAssistant(messages, id, (message) => ({
          ...message,
          content: startReasoning(message.content, at),
        })),
        touched: true,
        finished: false,
      }
    }

    case "session.reasoning.delta": {
      const id = stringOf(data, "assistantMessageID")
      const delta = stringOf(data, "delta")
      if (!id || delta === undefined) return { messages: current, touched: false, finished: false }
      const messages = ensureAssistant(current, id, context, at)
      return {
        messages: updateAssistant(messages, id, (message) => ({
          ...message,
          content: appendReasoning(message.content, delta, at),
        })),
        touched: true,
        finished: false,
      }
    }

    case "session.reasoning.ended": {
      const id = stringOf(data, "assistantMessageID")
      const text = stringOf(data, "text")
      if (!id || text === undefined) return { messages: current, touched: false, finished: false }
      const messages = ensureAssistant(current, id, context, at)
      return {
        messages: updateAssistant(messages, id, (message) => ({
          ...message,
          content: setReasoning(message.content, text, event.created ?? at),
        })),
        touched: true,
        finished: false,
      }
    }

    case "session.tool.input.started": {
      const id = stringOf(data, "assistantMessageID")
      const toolID = stringOf(data, "id")
      if (!id || !toolID) return { messages: current, touched: false, finished: false }
      const name = stringOf(data, "name") ?? "tool"
      const messages = ensureAssistant(current, id, context, at)
      return {
        messages: updateAssistant(messages, id, (message) => ({
          ...message,
          content: upsertTool(message.content, toolID, name, (tool) => ({
            type: "tool",
            id: toolID,
            name: tool?.name ?? name,
            ...(tool?.executed === undefined ? {} : { executed: tool.executed }),
            state: { status: "running", input: {}, metadata: {} },
            time: tool?.time ?? { created: at },
          })),
        })),
        touched: true,
        finished: false,
      }
    }

    case "session.tool.input.ended": {
      const id = stringOf(data, "assistantMessageID")
      const toolID = stringOf(data, "id")
      if (!id || !toolID) return { messages: current, touched: false, finished: false }
      const input = parseJson(stringOf(data, "text"))
      const messages = ensureAssistant(current, id, context, at)
      return {
        messages: updateAssistant(messages, id, (message) => ({
          ...message,
          content: upsertTool(message.content, toolID, "tool", (tool) => ({
            type: "tool",
            id: toolID,
            name: tool?.name ?? "tool",
            ...(tool?.executed === undefined ? {} : { executed: tool.executed }),
            state: { status: "running", input: input ?? {}, metadata: {} },
            time: tool?.time ?? { created: at },
          })),
        })),
        touched: true,
        finished: false,
      }
    }

    case "session.tool.called": {
      const id = stringOf(data, "assistantMessageID")
      const toolID = stringOf(data, "id")
      if (!id || !toolID) return { messages: current, touched: false, finished: false }
      const input = recordOf(data.input) ?? {}
      const messages = ensureAssistant(current, id, context, at)
      return {
        messages: updateAssistant(messages, id, (message) => ({
          ...message,
          content: upsertTool(message.content, toolID, "tool", (tool) => ({
            type: "tool",
            id: toolID,
            name: tool?.name ?? "tool",
            ...(typeof data.executed === "boolean"
              ? { executed: data.executed }
              : tool?.executed === undefined
                ? {}
                : { executed: tool.executed }),
            state: { status: "running", input: input as never, metadata: {} },
            time: tool?.time ?? { created: at },
          })),
        })),
        touched: true,
        finished: false,
      }
    }

    case "session.tool.success":
    case "session.tool.failed": {
      const id = stringOf(data, "assistantMessageID")
      const toolID = stringOf(data, "id")
      if (!id || !toolID) return { messages: current, touched: false, finished: false }
      const content = Array.isArray(data.content)
        ? compactToolContent(data.content as ToolContent[])
        : undefined
      const metadata = compactMetadata(data.metadata)
      const error = recordOf(data.error) as SessionStructuredError | undefined
      const messages = ensureAssistant(current, id, context, at)
      return {
        messages: updateAssistant(messages, id, (message) => ({
          ...message,
          content: upsertTool(message.content, toolID, "tool", (tool) => {
            const base = tool ?? {
              type: "tool" as const,
              id: toolID,
              name: "tool",
              time: { created: at },
            }
            if (event.type === "session.tool.success") {
              return {
                ...base,
                state: {
                  status: "completed",
                  input: (tool?.state.status === "running" ? tool.state.input : {}) as never,
                  content: (content && content.length > 0 ? content : [{ type: "text", text: "" }]) as [
                    ToolContent,
                    ...ToolContent[],
                  ],
                  ...(metadata ? { metadata: metadata as never } : {}),
                },
                time: { ...base.time, completed: event.created ?? at },
              }
            }
            return {
              ...base,
              state: {
                status: "error",
                input: (tool?.state.status === "running" ? tool.state.input : {}) as never,
                error: error ?? { type: "UnknownError", message: "Tool failed" },
                ...(content && content.length > 0
                  ? { content: content as [ToolContent, ...ToolContent[]] }
                  : {}),
                ...(metadata ? { metadata: metadata as never } : {}),
              },
              time: { ...base.time, completed: event.created ?? at },
            }
          }),
        })),
        touched: true,
        finished: false,
      }
    }

    case "session.tool.progress": {
      const id = stringOf(data, "assistantMessageID")
      const toolID = stringOf(data, "id")
      if (!id || !toolID) return { messages: current, touched: false, finished: false }
      const metadata = compactMetadata(data.metadata)
      const messages = ensureAssistant(current, id, context, at)
      return {
        messages: updateAssistant(messages, id, (message) => ({
          ...message,
          content: upsertTool(message.content, toolID, "tool", (tool) => {
            const base = tool ?? {
              type: "tool" as const,
              id: toolID,
              name: "tool",
              state: { status: "running" as const, input: {}, metadata: {} },
              time: { created: at },
            }
            if (base.state.status !== "running") return base
            return {
              ...base,
              state: {
                ...base.state,
                ...(metadata ? { metadata: metadata as never } : {}),
              },
            }
          }),
        })),
        touched: true,
        finished: false,
      }
    }

    case "session.step.ended": {
      const id = stringOf(data, "assistantMessageID")
      if (!id) return { messages: current, touched: false, finished: false }
      const finish = stringOf(data, "finish")
      const cost = typeof data.cost === "number" ? data.cost : undefined
      const tokens = recordOf(data.tokens)
      return {
        messages: updateAssistant(current, id, (message) => {
          const next: SessionMessageAssistant = { ...message }
          if (finish) next.finish = finish as NonNullable<SessionMessageAssistant["finish"]>
          if (typeof data.rawFinish === "string") next.rawFinish = data.rawFinish
          if (cost !== undefined) next.cost = cost
          if (tokens) next.tokens = tokens as never
          return next
        }),
        touched: true,
        finished: false,
      }
    }

    case "session.message.content.updated": {
      const id = stringOf(data, "messageID")
      const content = compactAssistantContent(data.content)
      if (!id || !content) return { messages: current, touched: false, finished: false }
      return {
        messages: updateAssistant(current, id, (message) => ({
          ...message,
          content,
        })),
        touched: true,
        finished: false,
      }
    }

    case "session.execution.failed": {
      const error = recordOf(data.error) as SessionStructuredError | undefined
      const messages = terminal(current, event.created ?? at)
      if (error) {
        let last: SessionMessageAssistant | undefined
        for (const message of messages) if (isAssistant(message)) last = message
        if (last) {
          return {
            messages: updateAssistant(messages, last.id, (message) => ({ ...message, error })),
            touched: true,
            finished: true,
          }
        }
      }
      return { messages, touched: true, finished: true }
    }

    case "session.execution.succeeded":
    case "session.execution.interrupted":
    case "session.idle": {
      return { messages: terminal(current, event.created ?? at), touched: true, finished: true }
    }

    case "session.status": {
      const status = recordOf(data.status)
      if (stringOf(status, "type") !== "idle") {
        return { messages: current, touched: false, finished: false }
      }
      return { messages: terminal(current, event.created ?? at), touched: true, finished: true }
    }

    default:
      return { messages: current, touched: false, finished: false }
  }
}
