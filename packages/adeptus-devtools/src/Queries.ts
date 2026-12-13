import { Array as Arr, Boolean as Bool, Match, Option, Schema } from "effect"
import { Journal } from "@adeptus/core"
import { collapseSpans } from "./Trace"

type Events = ReadonlyArray<Journal.RouterEvent>
export interface TraceSource {
  readonly getEvents: () => Events
  readonly readJournal: (
    cursor?: number,
    limit?: number,
  ) => {
    readonly events: Events
    readonly cursor: number
    readonly truncated: boolean
  }
}

export const readTools = [
  {
    name: "get_trace",
    description: "Read events, spans and unattributed intervals. Coverage needs a complete navigation.",
    properties: { limit: { type: "integer", minimum: 1 }, cursor: { type: "integer", minimum: 0 } },
  },
  {
    name: "get_chain",
    description: "Follow explicit parent and child operations in journal order, scoped to one origin.",
    properties: { operationId: { type: "string" }, origin: { type: "string", enum: ["client", "server"] } },
    required: ["operationId"],
  },
  {
    name: "get_bottleneck",
    description: "Measure the latest navigation through commit, its longest router phase and unattributed intervals.",
    properties: {},
  },
  {
    name: "get_hydration_report",
    description: "Read SSR hydration decisions and streamed entry settlements.",
    properties: {},
  },
]

const decodePage = Schema.decodeUnknownOption(
  Schema.Struct({
    limit: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
    cursor: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  }),
)
const decodeChain = Schema.decodeUnknownOption(
  Schema.Struct({
    operationId: Schema.NonEmptyString,
    origin: Schema.optionalKey(Schema.Literals(["client", "server"])),
  }),
)

// Exclude idle time and late background loads outside the last committed navigation.
const latestBottleneck = (events: Events) =>
  Option.gen(function* () {
    const end = events.findLastIndex((e) => e._tag === "NavigationEnded" && e.outcome === "committed")
    const commit = yield* Option.liftPredicate(events[end], (e) => e?._tag === "NavigationEnded")
    const origin = commit.origin ?? "client"
    const start = events.findLastIndex(
      (e, i) =>
        i < end &&
        e._tag === "NavigationStarted" &&
        e.navigation === commit.navigation &&
        (e.origin ?? "client") === origin,
    )
    const started = yield* Option.liftPredicate(events[start], (e) => e?._tag === "NavigationStarted")
    const window = events
      .slice(start, end + 1)
      .filter(
        (e) =>
          (e.origin ?? "client") === origin &&
          (!("navigation" in e) || e.navigation === undefined || e.navigation === commit.navigation),
      )
    const trace = collapseSpans(window)
    const totalMs = Math.max(0, commit.at - started.at)
    const bottleneck = Option.getOrNull(
      Option.map(Option.fromNullishOr(trace.bottleneck), (b) => ({
        ...b,
        pct: Bool.match(totalMs > 0, {
          onTrue: () => Math.min(100, Math.round((100 * b.millis) / totalMs)),
          onFalse: () => 0,
        }),
      })),
    )
    const phase = trace.spans
      .filter((s) => s.kind === "router" && s.durationMs > 0)
      .sort((a, b) => b.durationMs - a.durationMs)[0]?.raw[0]
    return {
      navigation: commit.navigation,
      origin,
      href: started.href,
      totalMs,
      bottleneck,
      criticalPath: trace.criticalPath,
      longestRouterPhase: phase ?? null,
      gaps: trace.gaps,
    }
  })

/** Both transports execute the same read-only queries. Their sources control data visibility. */
export const readQuery = (source: TraceSource, name: string, args: unknown) =>
  Match.value(name).pipe(
    Match.when("get_trace", () =>
      Option.match(decodePage(args), {
        onNone: () => ({ error: "Expected a positive integer limit and non-negative integer cursor" }),
        onSome: ({ cursor, limit }) => {
          const page = source.readJournal(cursor, limit ?? 200)
          return { ...page, count: page.events.length, trace: collapseSpans(page.events) }
        },
      }),
    ),
    Match.when("get_chain", () =>
      Option.match(decodeChain(args), {
        onNone: () => ({ error: "Expected operationId and optional origin" }),
        onSome: ({ operationId, origin = "client" }) => {
          const journal = source.getEvents()
          return Option.match(
            Arr.findFirst(journal, (e) => e.operationId === operationId && (e.origin ?? "client") === origin),
            {
              onNone: () => ({ error: "Operation not retained for this origin" }),
              onSome: (target) => ({ operationId, origin, events: Journal.causalChain(journal, target) }),
            },
          )
        },
      }),
    ),
    Match.when("get_bottleneck", () =>
      Option.getOrElse(latestBottleneck(source.getEvents()), () => ({
        totalMs: null,
        navigation: null,
        bottleneck: null,
        criticalPath: [],
        longestRouterPhase: null,
        gaps: [],
      })),
    ),
    Match.when("get_hydration_report", () => ({
      hydration: source.getEvents().filter((e) => e._tag === "HydrationDecided" || e._tag === "LateEntrySettled"),
    })),
    Match.orElse(() => ({ error: "Unknown query" })),
  )
