import { Rpc } from "@opencode/plugin/rpc"

/**
 * Receive-side contract only. The bridge polls chat.db and admits messages
 * into sessions; sending is a separate MCP tool (`imessage_send`), so the two
 * directions stay independent.
 */
export const IMessageBridge = Rpc.define({
  id: "imessage-bridge",
  methods: {
    status: {
      input: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          enabled: { type: "boolean" },
          account: { type: "string" },
          fullName: { type: "string" },
          handles: { type: "array", items: { type: "string" } },
          watermark: { type: "number" },
          dbReadable: { type: "boolean" },
          sessionCount: { type: "number" },
          lastError: { type: "string" },
          pollMs: { type: "number" },
        },
        required: [
          "enabled",
          "account",
          "fullName",
          "handles",
          "watermark",
          "dbReadable",
          "sessionCount",
          "lastError",
          "pollMs",
        ],
        additionalProperties: false,
      },
    },
    configure: {
      input: {
        type: "object",
        properties: {
          enabled: { type: "boolean" },
          pollMs: { type: "number" },
          extraIdentities: { type: "array", items: { type: "string" } },
          watermark: { type: "number" },
        },
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          ok: { type: "boolean" },
          enabled: { type: "boolean" },
          pollMs: { type: "number" },
          handles: { type: "array", items: { type: "string" } },
          watermark: { type: "number" },
        },
        required: ["ok", "enabled", "pollMs", "handles", "watermark"],
        additionalProperties: false,
      },
    },
    ingest: {
      input: {
        type: "object",
        properties: {
          text: { type: "string" },
          from: { type: "string" },
          chat: { type: "string" },
        },
        required: ["text"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          ok: { type: "boolean" },
          sessionID: { type: "string" },
          error: { type: "string" },
        },
        required: ["ok", "sessionID", "error"],
        additionalProperties: false,
      },
    },
  },
  events: {
    activity: {
      schema: {
        type: "object",
        properties: {
          id: { type: "string" },
          from: { type: "string" },
          sessionID: { type: "string" },
          text: { type: "string" },
          at: { type: "number" },
        },
        required: ["id", "at"],
        additionalProperties: false,
      },
    },
    error: {
      schema: {
        type: "object",
        properties: {
          id: { type: "string" },
          message: { type: "string" },
          at: { type: "number" },
        },
        required: ["id", "message", "at"],
        additionalProperties: false,
      },
    },
  },
})
