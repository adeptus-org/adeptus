import { readTools } from "./Queries"

const tabId = { type: "string", description: "Required when multiple tabs are connected. Use list_tabs for IDs." }
const reads = [
  {
    name: "list_tabs",
    description: "List live router tabs and their current locations.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "get_snapshot",
    description: "Read the latest router snapshot including cache and Chaos Lab state.",
    inputSchema: { type: "object", properties: { tabId } },
  },
  ...readTools.map(({ name, description, properties, required }) => ({
    name,
    description,
    inputSchema: { type: "object", properties: { tabId, ...properties }, required },
  })),
]
const writes = [
  {
    name: "navigate",
    description: "Request navigation in the target tab.",
    inputSchema: { type: "object", properties: { tabId, href: { type: "string" } }, required: ["href"] },
  },
  {
    name: "set_chaos_rule",
    description: "Request a loader delay, failure or hold in the target tab.",
    inputSchema: {
      type: "object",
      properties: {
        tabId,
        match: { type: "string" },
        delayMillis: { type: "number", exclusiveMinimum: 0 },
        fail: { type: "string" },
        hold: { type: "boolean" },
      },
      required: ["match"],
    },
  },
  {
    name: "clear_chaos_rules",
    description: "Request removal of all Chaos Lab rules. Existing holds need release_all_held.",
    inputSchema: { type: "object", properties: { tabId } },
  },
  {
    name: "release_all_held",
    description: "Request release of all held calls in the target tab.",
    inputSchema: { type: "object", properties: { tabId } },
  },
  {
    name: "invalidate",
    description: "Request invalidation of cache keys in the target tab.",
    inputSchema: {
      type: "object",
      properties: { tabId, keys: { type: "array", items: { type: "string" }, minItems: 1 } },
      required: ["keys"],
    },
  },
]

export const tools = [...reads, ...writes]
export const toolLabels = [
  ...reads.map(({ name, description }) => ({ name, description, mode: "read" as const })),
  ...writes.map(({ name, description }) => ({ name, description, mode: "write" as const })),
]
