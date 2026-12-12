import { randomUUID } from "node:crypto"
import { Boolean as Bool, Match, Option, Schema } from "effect"
import type { BridgeCommand } from "../BridgeProtocol"
import { readQuery, readTools } from "../Queries"
import type { BridgeSessions, BridgeTab } from "./BridgeSessions"

import { tools } from "../McpTools"

const decodeRpc = Schema.decodeUnknownSync(
  Schema.Struct({
    id: Schema.optional(Schema.Union([Schema.String, Schema.Number, Schema.Null])),
    method: Schema.String,
    params: Schema.optional(
      Schema.Struct({
        name: Schema.optional(Schema.String),
        arguments: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
      }),
    ),
  }),
)

const decodeRule = Schema.decodeUnknownOption(
  Schema.Struct({
    match: Schema.NonEmptyString,
    delayMillis: Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThan(0))),
    fail: Schema.optionalKey(Schema.NonEmptyString),
    hold: Schema.optionalKey(Schema.Boolean),
  }),
)
const decodeKeys = Schema.decodeUnknownOption(Schema.NonEmptyArray(Schema.NonEmptyString))

type Args = Readonly<Record<string, unknown>>
const commandFor = (name: string, args: Args): Option.Option<BridgeCommand> =>
  Match.value(name).pipe(
    Match.when("navigate", () =>
      Schema.decodeUnknownOption(Schema.NonEmptyString)(args.href).pipe(
        Option.filter((href) => href.trim().length > 0),
        Option.map((href) => ({ _tag: "Navigate", href }) as const),
      ),
    ),
    Match.when("invalidate", () =>
      Option.map(decodeKeys(args.keys), (keys) => ({ _tag: "Invalidate", keys }) as const),
    ),
    Match.when("set_chaos_rule", () =>
      decodeRule(args).pipe(
        Option.filter((rule) => rule.delayMillis !== undefined || !!rule.fail || !!rule.hold),
        Option.map(
          (rule) =>
            ({
              _tag: "SetChaosRule",
              rule: { ...rule, id: `mcp-${randomUUID()}`, target: "loader", enabled: true },
            }) as const,
        ),
      ),
    ),
    Match.when("clear_chaos_rules", () => Option.some({ _tag: "ClearChaosRules" } as const)),
    Match.when("release_all_held", () => Option.some({ _tag: "ReleaseAllHeld" } as const)),
    Match.orElse(Option.none<BridgeCommand>),
  )

const content = (value: unknown, isError = false) => ({
  ...(isError && { isError: true }),
  content: [{ type: "text", text: JSON.stringify(value, null, 2) }],
})

const callTab = ({ tabId, store, dispatch }: BridgeTab, name: string, args: Args) =>
  Match.value(name).pipe(
    Match.when("get_snapshot", () => content({ tabId, snapshot: store.getSnapshot() })),
    Match.when(
      (n) => readTools.some((t) => t.name === n),
      () => {
        const data = readQuery(store, name, args)
        return content({ tabId, ...data }, "error" in data)
      },
    ),
    Match.orElse(() =>
      Option.match(commandFor(name, args), {
        onNone: () => content({ error: `Invalid arguments for ${name}` }, true),
        onSome: (command) =>
          Bool.match(dispatch(command), {
            onFalse: () => content({ error: "Tab disconnected", tabId }, true),
            onTrue: () =>
              content({
                tabId,
                status: "dispatched",
                command: command._tag,
                ...(command._tag === "SetChaosRule" && { ruleId: command.rule.id }),
              }),
          }),
      }),
    ),
  )

const call = (sessions: BridgeSessions, name: string, args: Args) =>
  Match.value(name).pipe(
    Match.when("list_tabs", () => content({ tabs: sessions.listTabs() })),
    Match.orElse(() =>
      Option.match(Schema.decodeUnknownOption(Schema.UndefinedOr(Schema.String))(args.tabId), {
        onNone: () => content({ error: "Invalid tabId" }, true),
        onSome: (id) =>
          Match.value(sessions.select(id)).pipe(
            Match.when({ error: Match.string }, ({ error }) => content({ error, tabs: sessions.listTabs() }, true)),
            Match.orElse(({ tab }) => callTab(tab, name, args)),
          ),
      }),
    ),
  )

export const respondMcp = (sessions: BridgeSessions, request: unknown) => {
  const body = decodeRpc(request)
  const envelope = { jsonrpc: "2.0", id: body.id ?? null }
  const unknown = (what: string) => ({ ...envelope, error: { code: -32601, message: `Unknown MCP ${what}` } })
  return Match.value(body.method).pipe(
    Match.when("initialize", () => ({
      ...envelope,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "effect-router-devtools", version: "0.1.0" },
      },
    })),
    Match.when("tools/list", () => ({ ...envelope, result: { tools } })),
    Match.when("tools/call", () => {
      const name = body.params?.name ?? ""
      return Bool.match(
        tools.some((tool) => tool.name === name),
        {
          onTrue: () => ({ ...envelope, result: call(sessions, name, body.params?.arguments ?? {}) }),
          onFalse: () => unknown(`tool: ${name}`),
        },
      )
    }),
    Match.orElse(() => unknown(`method: ${body.method}`)),
  )
}
