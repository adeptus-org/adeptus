import { Array as Arr, Option, Schema } from "effect"
import { Journal } from "@adeptus/core"
import { collapseSpans, type TraceSpan } from "./Trace"

type RouterEvent = Journal.RouterEvent
type Events = ReadonlyArray<RouterEvent>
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

const Origin = Schema.Literals(["client", "server"])
const originOf = (event: RouterEvent) => event.origin ?? "client"

/** Read queries shared by the Vite MCP endpoint and WebMCP. Each decodes its own
 * parameters, and its source decides what it can see. */
export const TraceParams = Schema.Struct({
  view: Schema.optionalKey(
    Schema.Literals(["summary", "detail"]).annotate({
      description:
        "summary: counts by event tag, navigations with outcome and duration, and failures. " +
        "detail (default): the events with spans that point at them by index.",
    }),
  ),
  limit: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 500 })).annotate({
      description: "Most events to read (default 50). Without a cursor, the latest ones.",
    }),
  ),
  cursor: Schema.optionalKey(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).annotate({
      description: "Read the events that arrived after this cursor, as returned by an earlier call.",
    }),
  ),
  navigation: Schema.optionalKey(Schema.Int.annotate({ description: "Only the events of this navigation id." })),
  tags: Schema.optionalKey(
    Schema.Array(Schema.String).annotate({
      description: "Only these event tags, such as NavigationEnded or LoaderEnded.",
    }),
  ),
  route: Schema.optionalKey(Schema.String.annotate({ description: "Only the events of this route id." })),
  origin: Schema.optionalKey(
    Origin.annotate({ description: "Only the events recorded in the browser or on the server." }),
  ),
})
export type TraceParams = typeof TraceParams.Type

export const ChainParams = Schema.Struct({
  operationId: Schema.NonEmptyString.annotate({ description: "The operationId of an event from get_trace." }),
  origin: Schema.optionalKey(Origin.annotate({ description: "Where the operation ran (default client)." })),
})
export type ChainParams = typeof ChainParams.Type

export const NoParams = Schema.Struct({})

const matches =
  ({ navigation, tags, route, origin }: TraceParams) =>
  (event: RouterEvent) =>
    (navigation === undefined || ("navigation" in event && event.navigation === navigation)) &&
    (tags === undefined || tags.includes(event._tag)) &&
    (route === undefined || ("route" in event && event.route === route)) &&
    (origin === undefined || originOf(event) === origin)

/** Reads the retained journal through the filters. The cursor counts arrivals, so a
 * filtered page still continues where it stopped. */
const readPage = (source: TraceSource, params: TraceParams) => {
  const limit = params.limit ?? 50
  const all = source.readJournal(params.cursor)
  const first = all.cursor - all.events.length
  const found = all.events.flatMap((event, index) => (matches(params)(event) ? [{ event, at: first + index }] : []))
  const chosen = params.cursor === undefined ? found.slice(-limit) : found.slice(0, limit)
  const stopped = params.cursor !== undefined && found.length > limit
  const last = Arr.last(chosen)
  return {
    events: chosen.map(({ event }) => event),
    cursor: stopped && Option.isSome(last) ? last.value.at + 1 : all.cursor,
    truncated: all.truncated,
    more: params.cursor === undefined ? found.length > limit : stopped,
  }
}

const compactSpan = (indexOf: ReadonlyMap<RouterEvent, number>) => (span: TraceSpan) => ({
  kind: span.kind,
  label: span.label,
  startMs: span.startMs,
  durationMs: span.durationMs,
  tone: span.tone,
  chips: span.chips.map(({ text }) => text),
  ...(span.route !== undefined && { route: span.route }),
  ...(span.key !== undefined && { key: span.key }),
  ...(span.origin !== undefined && { origin: span.origin }),
  ...(span.isBottleneck && { bottleneck: true }),
  events: span.raw.flatMap((event) => Option.toArray(Option.fromUndefinedOr(indexOf.get(event)))),
})

const failed = (event: RouterEvent) =>
  (event._tag === "NavigationEnded" && event.outcome === "failed") ||
  (event._tag === "LoaderEnded" && event.outcome === "failure") ||
  (event._tag === "ActionRun" && event.status === "error")

const summarize = (events: Events) => {
  const byTag: Record<string, number> = {}
  for (const event of events) byTag[event._tag] = (byTag[event._tag] ?? 0) + 1
  const ends = events.filter((event) => event._tag === "NavigationEnded")
  const navigations = events.flatMap((event) => {
    if (event._tag !== "NavigationStarted") return []
    const end = ends.find(
      (other) => other.navigation === event.navigation && originOf(other) === originOf(event) && other.at >= event.at,
    )
    return [
      {
        navigation: event.navigation,
        origin: originOf(event),
        href: event.href,
        kind: event.kind,
        outcome: end?.outcome ?? "running",
        screen: end?.screen ?? null,
        ms: end === undefined ? null : Math.round(end.at - event.at),
      },
    ]
  })
  const trace = collapseSpans(events)
  return {
    byTag,
    navigations,
    failures: events.flatMap((event, index) => (failed(event) ? [{ index, ...event }] : [])),
    totalMs: trace.totalMs,
    bottleneck: trace.bottleneck ?? null,
  }
}

// A decoded journal can contain non-JSON values such as an infinite freshness
// window. Encode only at the tool boundary so spans still refer to the original events.
const encodeEvents = Schema.encodeSync(Schema.toCodecJson(Schema.Array(Journal.RouterEvent)))

export const readTrace = (source: TraceSource, params: TraceParams) => {
  const page = readPage(source, params)
  const header = { cursor: page.cursor, truncated: page.truncated, more: page.more, count: page.events.length }
  if (params.view === "summary") return { ...header, ...summarize(page.events) }
  const trace = collapseSpans(page.events)
  const indexOf = new Map(page.events.map((event, index) => [event, index] as const))
  return {
    ...header,
    events: encodeEvents(page.events),
    spans: trace.spans.map(compactSpan(indexOf)),
    gaps: trace.gaps,
    criticalPath: trace.criticalPath,
    bottleneck: trace.bottleneck ?? null,
    totalMs: trace.totalMs,
    commitAtMs: trace.commitAtMs ?? null,
  }
}

export const readChain = (source: TraceSource, { operationId, origin = "client" }: ChainParams) => {
  const journal = source.getEvents()
  return Option.map(
    Arr.findFirst(journal, (e) => e.operationId === operationId && originOf(e) === origin),
    (target) => ({ operationId, origin, events: encodeEvents(Journal.causalChain(journal, target)) }),
  )
}

// Exclude idle time and late background loads outside the last committed navigation.
const latestBottleneck = (events: Events) =>
  Option.gen(function* () {
    const end = events.findLastIndex((e) => e._tag === "NavigationEnded" && e.outcome === "committed")
    const commit = yield* Option.liftPredicate(events[end], (e) => e?._tag === "NavigationEnded")
    const origin = originOf(commit)
    const start = events.findLastIndex(
      (e, i) =>
        i < end && e._tag === "NavigationStarted" && e.navigation === commit.navigation && originOf(e) === origin,
    )
    const started = yield* Option.liftPredicate(events[start], (e) => e?._tag === "NavigationStarted")
    const window = events
      .slice(start, end + 1)
      .filter(
        (e) =>
          originOf(e) === origin &&
          (!("navigation" in e) || e.navigation === undefined || e.navigation === commit.navigation),
      )
    const trace = collapseSpans(window)
    const totalMs = Math.max(0, commit.at - started.at)
    const bottleneck = Option.getOrNull(
      Option.map(Option.fromNullishOr(trace.bottleneck), (b) => ({
        ...b,
        pct: totalMs > 0 ? Math.min(100, Math.round((100 * b.millis) / totalMs)) : 0,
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

export const readBottleneck = (source: TraceSource) =>
  Option.getOrElse(latestBottleneck(source.getEvents()), () => ({
    totalMs: null,
    navigation: null,
    bottleneck: null,
    criticalPath: [],
    longestRouterPhase: null,
    gaps: [],
  }))

export const readHydration = (source: TraceSource) => ({
  hydration: source.getEvents().filter((e) => e._tag === "HydrationDecided" || e._tag === "LateEntrySettled"),
})

const decodeTrace = Schema.decodeUnknownOption(TraceParams, { onExcessProperty: "error" })
const decodeChain = Schema.decodeUnknownOption(ChainParams, { onExcessProperty: "error" })
const invalid = (name: string) => ({ error: `Invalid arguments for ${name}: see its inputSchema` })

/** Decodes the arguments of a read query and runs it, for transports that hand over raw
 * JSON. The Vite MCP endpoint decodes through its toolkit instead. */
export const readQuery = (source: TraceSource, name: keyof typeof readTools, args: unknown): unknown => {
  switch (name) {
    case "get_trace":
      return Option.match(decodeTrace(args), {
        onNone: () => invalid(name),
        onSome: (params) => readTrace(source, params),
      })
    case "get_chain":
      return Option.match(decodeChain(args), {
        onNone: () => invalid(name),
        onSome: (params) =>
          Option.getOrElse(readChain(source, params), () => ({ error: "Operation not retained for this origin" })),
      })
    case "get_bottleneck":
      return readBottleneck(source)
    case "get_hydration_report":
      return readHydration(source)
  }
}

/** The read-only queries both transports offer, by name. */
export const readTools = {
  get_trace: {
    description:
      "Read the journal: by default the latest 50 events with spans that point at them. " +
      "Use view: summary for a compact overview, filters to narrow it, and cursor to page. " +
      "Coverage needs a complete navigation.",
    parameters: TraceParams,
  },
  get_chain: {
    description: "Follow explicit parent and child operations in journal order, scoped to one origin.",
    parameters: ChainParams,
  },
  get_bottleneck: {
    description: "Measure the latest navigation through commit, its longest router phase and unattributed intervals.",
    parameters: NoParams,
  },
  get_hydration_report: {
    description: "Read SSR hydration decisions and streamed entry settlements.",
    parameters: NoParams,
  },
} as const
