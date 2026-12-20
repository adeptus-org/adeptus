import { Match, Option } from "effect"
import { constUndefined } from "effect/Function"
import type { Journal } from "@adeptus/core"
import type { TimelineEntry } from "./Timeline"
import { querySource } from "./TraceDetails"

/** Keep the sampled operation and the limits of the measurement together. */
const phaseScope: Record<Journal.RouterPhase, string> = {
  query: "Server query time, aligned to browser receipt. Stages overlap the total.",
  "ssr-seed": "Time spent reading the document's data and reserving the resources still in the stream.",
  "first-screen-check": "Time spent checking the history entry and looking for cached page and layout data.",
  "resources-start":
    "Time spent retaining the screen data, starting its resources and handling pending refreshes. Some resource reads can overlap this interval.",
  "views-queue": "Time between scheduling the view fiber and the fiber starting to prepare its views.",
  "views-prepare": "Wall time spent preparing these views, including any waits for modules.",
  "screen-prepare": "Wall time spent building the screen and binding its resources before publication.",
  "screen-publish": "Time spent publishing the screen. This can overlap the transition, outlet draw and observers.",
  "screen-sync": "Time spent mounting route branches and starting catch-up work before commit.",
  "session-queue": "Time between scheduling the session fiber and starting the session check.",
  "session-sync": "Wall time spent checking the session and reconciling the router.",
  "inspector-attach": "Time spent attaching the inspector to the router.",
  "hydration-check":
    "Time spent checking whether the server document can be adopted. The DOM adoption runs separately.",
}

const screenScope: Record<Journal.ScreenReason, string> = {
  initial: "The router published the first page for this document.",
  reload: "A reload starts a new screen even when the page key stays the same.",
  "route-changed": "The destination uses a different page route.",
  "scope-changed": "The decoded page parameters changed. The previous view cannot keep its services.",
  "key-changed": "The page query key changed. Local component state belongs to the previous screen.",
  "same-address": "The route reopened at the same path and search.",
  "path-changed": "The path changed on this route. Only a search change can keep the screen.",
  "layouts-changed": "The page no longer has the same layouts and scopes.",
  reused: "Only the search changed. The page kept its screen ID and mounted components can keep local state.",
  loading: "The router published a loading screen while the page prepares.",
  arrived: "The ready page replaced its loading screen.",
  failed: "The router published an error screen.",
  invalid: "The route could not decode the address.",
  "not-found": "No route matched the address.",
  "screen-changed": "The previous screen had no ready page to reuse.",
}

const renderScope: Record<Journal.RenderPhase, string> = {
  "dom-patch": "Synchronous outlet work, excluding browser paint.",
  "view-transition":
    "Time until the view transition update callback finishes. This includes the outlet draw and excludes the rest of the animation.",
  decode: "Time spent decoding data shipped by the server.",
  template: "Time spent describing the template.",
}

const streamScope = Match.type<Extract<Journal.RouterEvent, { readonly _tag: "LateEntrySettled" }>>().pipe(
  Match.when(
    { outcome: "omitted", reason: "no-store" },
    () => "SSR withheld a no-store response. The client can now request it while the document continues streaming.",
  ),
  Match.when(
    { outcome: "omitted", reason: "encode" },
    () => "The server could not encode this result. The client can request it again.",
  ),
  Match.when(
    { outcome: "arrived", once: true },
    () => "SSR sent a value for this screen only. Later visits must read it again.",
  ),
  Match.when({ outcome: "released" }, () => "The reservation ended without a matching entry or an omission signal."),
  Match.orElse(() => ""),
)

export const measurementScope = Match.type<Journal.RouterEvent>().pipe(
  Match.tags({
    RouterPhaseRecorded: (event) => phaseScope[event.phase],
    ScreenIdentityRecorded: (event) => screenScope[event.reason],
    HttpReadRecorded: ({ originStatus }) =>
      Option.match(Option.fromNullOr(originStatus), {
        onNone: () => "No matching origin response was observed. Only explicit evidence can establish reuse.",
        onSome: () =>
          "Fetch reports the response delivered to the caller. The origin status is independently observed for this request.",
      }),
    TransportRecorded: ({ phase }) =>
      Match.value(phase).pipe(
        Match.when("open", () => "Time to open this connection attempt, outside navigation timing."),
        Match.when(
          "closed",
          () => "Time since opening, or since the attempt started if it never opened. Includes idle time.",
        ),
        Match.when("activity", () => "Message counts in this window. Elapsed time includes idle time."),
        Match.when("gap", () => "Missing sequence numbers at receipt. A later replay can fill this range."),
        Match.orElse(() => "Connection attempt, outside navigation timing."),
      ),
    ResourceReadRecorded: ({ source }) =>
      Match.value(source).pipe(
        Match.when(
          "network",
          () =>
            "This resource read ran the query producer. Fetch can return a cached response. Its status alone cannot establish an origin request.",
        ),
        Match.orElse(
          () => "How the router satisfied this resource read. Concurrent reads may share work or overlap other phases.",
        ),
      ),
    RenderPhaseRecorded: (event) => renderScope[event.phase],
    LateEntrySettled: (event) =>
      [streamScope(event), "The bar measures client wait. The server read can overlap it."].filter(Boolean).join(" "),
    HydrationDecided: () =>
      "Decision on using the server document. Look for the separate adoption draw to measure DOM work.",
  }),
  Match.when(
    { _tag: "NavigationEnded", outcome: "committed" },
    () => "Logical commit of the router state. Initial DOM adoption or resource delivery may follow.",
  ),
  Match.orElse(constUndefined),
)

const fetchFields = (status: typeof Journal.LoaderEnded.Type.fetchStatus) =>
  Option.match(Option.fromUndefinedOr(status), {
    onNone: () => ({}),
    onSome: (code) => ({ "Fetch status": code, "origin status": "unobserved" }),
  })

const sampleFields = Match.type<Journal.RouterEvent>().pipe(
  Match.tags({
    NavigationStarted: ({ navigation }) => ({ navigation }),
    ScreenIdentityRecorded: (event) => ({
      navigation: event.navigation,
      reason: event.reason,
      "previous screen": event.previousScreenId,
      "next screen": event.screenId,
      "previous route": event.previousRoute ?? "—",
      "next route": event.nextRoute ?? "—",
      "previous key": event.previousKey ?? "—",
      "next key": event.nextKey ?? "—",
    }),
    NavigationEnded: ({ navigation, outcome }) => ({ navigation, outcome }),
    ActionRun: ({ run, intent, status, fieldsRedacted }) => ({
      run,
      intent,
      status,
      ...(fieldsRedacted && { "form fields": "removed" }),
    }),
    OptimisticUpdated: ({ phase }) => ({ phase }),
    RouterPhaseRecorded: ({ navigation, fiberId, phase, label }) => ({
      navigation,
      fiber: fiberId,
      phase,
      target: label,
    }),
    TransportRecorded: (event) => ({
      transport: event.transport,
      scope: event.scopeId,
      channel: event.channelId,
      attempt: event.attempt,
      phase: event.phase,
      messages: event.messages,
      replayed: event.replayed,
      missing: event.missing,
      "first sequence": event.firstSequence,
      "last sequence": event.lastSequence,
      // The common inspector already shows route and the timed opening span.
      "elapsed (ms)": Match.value(event.phase).pipe(
        Match.when("open", constUndefined),
        Match.orElse(() => event.elapsedMs),
      ),
    }),
    HttpReadRecorded: ({ cacheLayer, fetchStatus, originStatus, representation }) => ({
      "HTTP cache": cacheLayer,
      "Fetch status": fetchStatus,
      "origin status": originStatus ?? "unobserved",
      representation,
    }),
    ResourceReadRecorded: ({
      navigation,
      fiberId,
      outcome,
      resource,
      query,
      source,
      forced,
      storable,
      stale,
      fetchStatus,
    }) => ({
      navigation,
      fiber: fiberId,
      outcome,
      resource,
      query,
      "query source": querySource(source),
      forced,
      storable,
      stale,
      ...fetchFields(fetchStatus),
    }),
    RenderPhaseRecorded: (event) => ({
      navigation: event.navigation,
      phase: event.phase,
      screen: event.screenId,
      plan: event.plan,
      cause: event.cause,
      "elements visited": event.patches,
      "mutation records": event.mutations,
      "listener changes": event.listenerChanges,
      "ref changes": event.refChanges,
    }),
    HydrationDecided: ({ reason, entries, pending }) => ({ decision: reason, entries, pending }),
    LoaderEnded: ({ outcome, simulatedMillis, fetchStatus }) => ({
      outcome,
      ...fetchFields(fetchStatus),
      simulated: Option.match(Option.fromUndefinedOr(simulatedMillis), {
        onSome: (ms) => `${ms}ms`,
        onNone: constUndefined,
      }),
    }),
  }),
  Match.tag("GuardEvaluated", ({ outcome }) => ({ outcome })),
  Match.tag("LateEntrySettled", ({ outcome, reason, serverMillis, once }) => ({
    outcome,
    reason,
    once,
    "SSR read": Option.match(Option.fromUndefinedOr(serverMillis), {
      onSome: (ms) => `${ms}ms`,
      onNone: constUndefined,
    }),
  })),
  Match.orElse(() => ({})),
)

export const measurementFields = (event: Journal.RouterEvent) =>
  Object.entries({
    origin: event.origin ?? "client",
    ...sampleFields(event),
    trace: event.traceId,
    span: event.spanId,
  })
    .filter(([, value]) => value !== undefined)
    .map(([name, value]): readonly [string, string] => [name, String(value)])

export const matchesEntry = (entry: TimelineEntry, query: string): boolean => {
  const { row, raw } = entry
  const includes = (field?: string) => field?.toLowerCase().includes(query)
  if ("_tag" in raw && raw._tag === "ActionRun" && raw.server?.phases.some(({ phase }) => includes(`phase=${phase}`)))
    return true
  return (
    [row.title, row.detail, row.tag, row.kind, row.badge, entry.key, entry.route].some(includes) ||
    ("_tag" in raw &&
      (includes(raw._tag) ||
        Object.entries(raw).some(
          ([k, v]) =>
            (typeof v === "string" || typeof v === "number" || typeof v === "boolean") && includes(`${k}=${v}`),
        ) ||
        measurementFields(raw).some(([name, value]) => includes(`${name} ${value}`))))
  )
}
