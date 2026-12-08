import { Rpc } from "@opencode/plugin/rpc"

/**
 * Contract between the embedded agent (server side) and the Solid webapp
 * (browser side). All traffic stays inside the official plugin RPC + SSE event
 * boundary: no sockets, no custom HTTP endpoints.
 *
 * Flow:
 *   agent -> dispatch(command) -> emit `rpc.ui-commands.command` -> webapp SSE
 *   webapp -> report(interaction) -> emit `rpc.ui-commands.*` -> agent SSE
 */
export const OrangeAIUI = Rpc.define({
  id: "ui-commands",
  methods: {
    /** Agent -> webapp: request a UI action. Returns the dispatched command id. */
    dispatch: {
      input: {
        type: "object",
        properties: {
          action: { type: "string" },
          args: { type: "object" },
        },
        required: ["action"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          id: { type: "string" },
          action: { type: "string" },
        },
        required: ["id", "action"],
        additionalProperties: false,
      },
    },
    /** Webapp -> agent: report a user interaction result. */
    report: {
      input: {
        type: "object",
        properties: {
          kind: { type: "string" },
          id: { type: "string" },
          data: { type: "object" },
        },
        required: ["kind"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: { ok: { type: "boolean" } },
        required: ["ok"],
        additionalProperties: false,
      },
    },
    /** Read the last reported payload of a given kind (agent poll/fallback). */
    status: {
      input: {
        type: "object",
        properties: { kind: { type: "string" } },
        required: ["kind"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          found: { type: "boolean" },
          data: { type: "object" },
        },
        required: ["found"],
        additionalProperties: false,
      },
    },
  },
  events: {
    /** UI command for the webapp to execute (open workbench, file, session...). */
    command: {
      schema: {
        type: "object",
        properties: {
          id: { type: "string" },
          action: { type: "string" },
          args: { type: "object" },
          sessionID: { type: "string" },
        },
        required: ["id", "action"],
        additionalProperties: false,
      },
    },
    /** Webapp observed a user interaction (focus, click, navigation...). */
    interaction: {
      schema: {
        type: "object",
        properties: {
          id: { type: "string" },
          data: { type: "object" },
        },
        required: ["id", "data"],
        additionalProperties: false,
      },
    },
  },
})
