import { Context, Schema } from "effect"
import { Tool, Toolkit } from "effect/ai"
import { Inspector } from "@adeptus/core"
import { AppHref } from "./BridgeProtocol"
import { ChainParams, readTools, TraceParams } from "./Queries"

/** Why a tool could not do what it was asked: shown to the agent as an error result. */
export class ToolFailure extends Schema.TaggedError<ToolFailure>()("ToolFailure", {
  message: Schema.String,
}) {}

const tabId = {
  tabId: Schema.optionalKey(
    Schema.NonEmptyString.annotate({
      description: "The tab to act on, from list_tabs. Required when more than one tab is connected.",
    }),
  ),
}
const timeoutMillis = {
  timeoutMillis: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 60_000 })).annotate({
      description: "How long to wait for the tab, in milliseconds (default 5000).",
    }),
  ),
}
const inTab = <Fields extends Schema.Struct.Fields>(fields: Fields) => Schema.Struct({ ...tabId, ...fields })

/** Every result is one compact JSON text block, except export_vitest's source file. */
const Result = Schema.Unknown

const read = <const Name extends string, Parameters extends Schema.Constraint>(
  name: Name,
  description: string,
  parameters: Parameters,
) =>
  Tool.make(name, { description, parameters, success: Result, failure: ToolFailure })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)

const write = <const Name extends string, Parameters extends Schema.Constraint>(
  name: Name,
  description: string,
  parameters: Parameters,
  effect: { readonly destructive: boolean; readonly idempotent: boolean },
) =>
  Tool.make(name, { description, parameters, success: Result, failure: ToolFailure })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, effect.destructive)
    .annotate(Tool.Idempotent, effect.idempotent)

const history = (name: "back" | "forward" | "reload", what: string) =>
  write(
    name,
    `${what} in the tab and wait until that navigation ends. Returns its outcome, screen and duration.`,
    inTab(timeoutMillis),
    { destructive: false, idempotent: name === "reload" },
  )

export const DevtoolsToolkit = Toolkit.make(
  read("list_tabs", "List the live router tabs connected to this dev server and where each one is.", Tool.EmptyParams),
  read(
    "get_snapshot",
    "Ask the tab for a fresh router snapshot: href, screen, the pending navigation and the one under way from " +
      "where it started, route levels, cache, optimistic overlays and Chaos Lab state. Falls back to the last " +
      "snapshot it sent, marked fresh: false, when it does not answer in time.",
    inTab(timeoutMillis),
  ),
  read("get_trace", readTools.get_trace.description, inTab(TraceParams.fields)),
  read("get_chain", readTools.get_chain.description, inTab(ChainParams.fields)),
  read("get_bottleneck", readTools.get_bottleneck.description, inTab({})),
  read(
    "get_findings",
    "Read Advisor findings for the tab's retained events and cache, including cards dismissed in the panel. " +
      "Each finding includes severity, advice and evidence. A snapshot timeout returns fresh: false.",
    inTab(timeoutMillis),
  ),
  read("get_hydration_report", readTools.get_hydration_report.description, inTab({})),
  read("get_recording", "Read the tab's retained journal as a Replay.Recording, form inputs removed.", inTab({})),
  read(
    "export_vitest",
    "Write a Vitest file that replays the tab's recording against the app with TestClock and memory navigation. " +
      "Record from page load. Review captured data and save the source under test/. Export replayLayer() beside app for test services.",
    inTab({
      appImport: Schema.optionalKey(
        Schema.NonEmptyString.annotate({
          description: "Module that exports the app, relative to the test file (default ../src/app).",
        }),
      ),
    }),
  ),
  read(
    "get_console",
    "Read the page's latest errors and warnings: uncaught errors, rejected promises and console.error or " +
      "console.warn calls, oldest first.",
    inTab({
      level: Schema.optionalKey(Schema.Literals(["error", "warn"]).annotate({ description: "Only this level." })),
      limit: Schema.optionalKey(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 200 })).annotate({
          description: "Most entries to return (default 50), the latest ones.",
        }),
      ),
    }),
  ),
  read(
    "get_dom",
    "Outline the page's accessible structure under a selector, one node per line: role, accessible name and " +
      "state, links with their href. Form values are never included.",
    inTab({
      selector: Schema.optionalKey(
        Schema.NonEmptyString.annotate({ description: "CSS selector of the root (default body)." }),
      ),
      maxNodes: Schema.optionalKey(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 2_000 })).annotate({
          description: "Most nodes to outline (default 300).",
        }),
      ),
      ...timeoutMillis,
    }),
  ),
  read(
    "wait_for_idle",
    "Wait until the tab has recorded nothing for quietMillis and no navigation is pending or under way.",
    inTab({
      quietMillis: Schema.optionalKey(
        Schema.Int.check(Schema.isBetween({ minimum: 10, maximum: 10_000 })).annotate({
          description: "How long the journal must stay quiet, in milliseconds (default 250).",
        }),
      ),
      ...timeoutMillis,
    }),
  ),
  write(
    "navigate",
    "Navigate the tab to a path within the app and wait until that navigation ends. Returns its outcome, screen " +
      "and duration.",
    inTab({
      href: AppHref,
      ...timeoutMillis,
    }),
    { destructive: false, idempotent: true },
  ),
  history("back", "Go back in the tab's history"),
  history("forward", "Go forward in the tab's history"),
  history("reload", "Load the current screen again from the network"),
  write(
    "invalidate",
    "Make these cache keys stale in the tab, as a query's invalidate does.",
    inTab({
      keys: Schema.NonEmptyArray(Schema.NonEmptyString).annotate({ description: "Cache keys from get_snapshot." }),
    }),
    { destructive: false, idempotent: true },
  ),
  write(
    "set_chaos_rule",
    'Delay, fail or hold router calls or opted-in EventSource connections in one tab. To drop active streams and fail each next retry once: {"target":"sse","match":"/api/turns/:id/events","drop":true,"failNextReconnect":502}.',
    inTab({
      match: Schema.NonEmptyString.annotate({
        description:
          "Route id, cache key or action intent substring, or prefix ending in *. SSE matches a pathname with optional :segments. Use * for all calls of this target.",
      }),
      target: Schema.optionalKey(
        Schema.Union([Inspector.ChaosTarget, Schema.Literal("sse")]).annotate({ description: "Defaults to loader." }),
      ),
      drop: Schema.optionalKey(
        Schema.Boolean.annotate({
          description: "SSE only. Disconnect matching open streams now instead of installing a rule.",
        }),
      ),
      failNextReconnect: Schema.optionalKey(
        Schema.Int.check(Schema.isBetween({ minimum: 400, maximum: 599 })).annotate({
          description:
            "HTTP error status for the next native retry of each stream dropped by this call. Requires drop.",
        }),
      ),
      delayMillis: Schema.optionalKey(
        Schema.Finite.check(Schema.isGreaterThan(0)).annotate({
          description: "Delay each matching call by this many milliseconds.",
        }),
      ),
      fail: Schema.optionalKey(
        Schema.NonEmptyString.annotate({
          description: "Fail each matching call with this message. SSE returns HTTP 502 without a body.",
        }),
      ),
      hold: Schema.optionalKey(
        Schema.Boolean.annotate({ description: "Hold each matching call until release_all_held." }),
      ),
    }),
    { destructive: false, idempotent: false },
  ),
  write(
    "clear_chaos_rules",
    "Remove all Chaos Lab rules. Calls already held stay held: use release_all_held.",
    inTab({}),
    { destructive: true, idempotent: true },
  ),
  write("release_all_held", "Release every call the Chaos Lab is holding in the tab.", inTab({}), {
    destructive: false,
    idempotent: true,
  }),
  write("clear_journal", "Forget the events, errors and warnings the dev server retained for the tab.", inTab({}), {
    destructive: true,
    idempotent: true,
  }),
)

export type DevtoolsToolkit = typeof DevtoolsToolkit

/** What the panel's Agent tab lists. */
export const toolLabels = Object.values(DevtoolsToolkit.tools).map((tool) => ({
  name: tool.name,
  description: Tool.getDescription(tool) ?? "",
  mode: Context.get(tool.annotations, Tool.Readonly) ? ("read" as const) : ("write" as const),
}))
