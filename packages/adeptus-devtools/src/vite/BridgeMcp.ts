import { randomUUID } from "node:crypto"
import { Context, Duration, Effect, Layer, Match, Option, Schema } from "effect"
import { McpProtocol, McpServer } from "effect/ai"
import { HttpRouter } from "effect/http"
import { Journal, Replay } from "@adeptus/core"
import { analyzeSession } from "../Advisor"
import type { BridgeCommand, BridgeQuery, ConsoleEntry } from "../BridgeProtocol"
import { DevtoolsToolkit, ToolFailure } from "../McpTools"
import { readBottleneck, readChain, readHydration, readTrace } from "../Queries"
import type { BridgeSessions, BridgeTab } from "./BridgeSessions"
import { version } from "../../package.json"

/** The live tabs the MCP tools act on. */
export class Sessions extends Context.Service<Sessions, BridgeSessions>()("@adeptus/devtools/vite/Sessions") {}

type RouterEvent = Journal.RouterEvent
const isClient = (event: RouterEvent) => (event.origin ?? "client") === "client"
const defaultTimeout = 5_000

const fail = (message: string) => Effect.fail(new ToolFailure({ message }))
const encodeRecording = Schema.encodeSync(Schema.toCodecJson(Replay.Recording))

const selectTab = Effect.fnUntraced(function* (tabId: string | undefined) {
  const sessions = yield* Sessions
  const selected = sessions.select(tabId)
  if ("tab" in selected) return selected.tab
  const tabs = sessions.listTabs().map((tab) => `${tab.tabId} (${tab.href ?? "no snapshot yet"})`)
  return yield* fail(`${selected.error}.${tabs.length > 0 ? ` Connected tabs: ${tabs.join(", ")}.` : ""}`)
})

const dispatch = (tab: BridgeTab, command: BridgeCommand) =>
  tab.dispatch(command) ? Effect.void : fail(`Tab ${tab.tabId} disconnected`)

const ask = (tab: BridgeTab, query: BridgeQuery) =>
  tab.ask(query) ? Effect.void : fail(`Tab ${tab.tabId} disconnected`)

/** Waits for what the tab sends next, at most `millis`. */
const within = <A, E>(millis: number | undefined, waiting: Effect.Effect<A, E>) =>
  Effect.timeoutOption(waiting, Duration.millis(millis ?? defaultTimeout))

/** Asks the tab to send its snapshot and waits for one taken after the request. */
const freshSnapshot = Effect.fnUntraced(function* (tab: BridgeTab, timeoutMillis: number | undefined) {
  const { store } = tab
  const seen = store.snapshotCount()
  yield* dispatch(tab, { _tag: "RequestSnapshot" })
  const fresh = yield* within(
    timeoutMillis,
    store.waitFor(() => (store.snapshotCount() > seen ? Option.fromNullOr(store.getSnapshot()) : Option.none())),
  )
  return Option.match(fresh, {
    onSome: (snapshot) => ({ tabId: tab.tabId, fresh: true, snapshot }),
    onNone: () => ({
      tabId: tab.tabId,
      fresh: false,
      snapshot: store.getSnapshot(),
      note: "The tab did not answer in time: this is the last snapshot it sent.",
    }),
  })
})

/** The first browser navigation that started after `position` in the journal, once it ended. */
const endedAfter = (tab: BridgeTab, position: number) => () => {
  const { events } = tab.store.readJournal(position)
  const started = events.find((event) => event._tag === "NavigationStarted" && isClient(event))
  if (started?._tag !== "NavigationStarted") return Option.none()
  const ended = events.find(
    (event) => event._tag === "NavigationEnded" && isClient(event) && event.navigation === started.navigation,
  )
  if (ended?._tag !== "NavigationEnded") return Option.none()
  return Option.some({
    tabId: tab.tabId,
    navigation: started.navigation,
    href: started.href,
    outcome: ended.outcome,
    screen: ended.screen ?? null,
    durationMs: Math.round(ended.at - started.at),
  })
}

/** Sends a navigation command and waits for the navigation it started to end. */
const navigateWith = Effect.fnUntraced(function* (
  tabId: string | undefined,
  command: BridgeCommand,
  timeoutMillis: number | undefined,
) {
  const tab = yield* selectTab(tabId)
  const position = tab.store.position()
  yield* dispatch(tab, command)
  const ended = yield* within(timeoutMillis, tab.store.waitFor(endedAfter(tab, position)))
  return yield* Option.match(ended, {
    onSome: Effect.succeed,
    onNone: () =>
      fail(
        `No ${command._tag} navigation ended within ${timeoutMillis ?? defaultTimeout}ms. ` +
          "It may still be loading: call wait_for_idle or get_snapshot.",
      ),
  })
})

/** Waits until the journal stays unchanged for `quiet` milliseconds. */
const settle = (tab: BridgeTab, quiet: number): Effect.Effect<void> =>
  Effect.suspend(() => {
    const at = tab.store.position()
    return within(
      quiet,
      tab.store.waitFor(() => Option.liftPredicate(tab.store.position(), (now) => now !== at)),
    ).pipe(Effect.flatMap(Option.match({ onNone: () => Effect.void, onSome: () => settle(tab, quiet) })))
  })

const busy = (snapshot: { readonly pending: unknown; readonly origin: { readonly phase: string } | null }) =>
  snapshot.pending !== null || (snapshot.origin !== null && snapshot.origin.phase !== "failed")

const idle = (
  tab: BridgeTab,
  quiet: number,
): Effect.Effect<{ readonly tabId: string; readonly href: string; readonly screen: string }, ToolFailure> =>
  Effect.gen(function* () {
    yield* settle(tab, quiet)
    const { snapshot } = yield* freshSnapshot(tab, quiet * 4)
    if (snapshot === null) return yield* fail("The tab has not sent a snapshot yet")
    if (busy(snapshot)) return yield* idle(tab, quiet)
    return { tabId: tab.tabId, href: snapshot.href, screen: snapshot.screen }
  })

const latest = <A>(entries: ReadonlyArray<A>, limit: number) => entries.slice(-limit)

export const DevtoolsToolkitLayer = DevtoolsToolkit.toLayer(
  Effect.gen(function* () {
    const sessions = yield* Sessions
    const withTab = <A>(tabId: string | undefined, use: (tab: BridgeTab) => A) =>
      Effect.map(selectTab(tabId), use).pipe(Effect.provideService(Sessions, sessions))
    const inTab = <A, E>(tabId: string | undefined, use: (tab: BridgeTab) => Effect.Effect<A, E>) =>
      Effect.flatMap(selectTab(tabId), use).pipe(Effect.provideService(Sessions, sessions))
    const command = (tabId: string | undefined, sent: BridgeCommand) =>
      inTab(tabId, (tab) =>
        Effect.gen(function* () {
          yield* dispatch(tab, sent)
          if (sent._tag === "ClearChaosRules") tab.streams?.clear()
          if (sent._tag === "ReleaseAllHeld") tab.streams?.release()
          return { tabId: tab.tabId, status: "dispatched", command: sent._tag }
        }),
      )
    const navigation = (tabId: string | undefined, sent: BridgeCommand, timeoutMillis: number | undefined) =>
      navigateWith(tabId, sent, timeoutMillis).pipe(Effect.provideService(Sessions, sessions))

    return DevtoolsToolkit.of({
      list_tabs: () => Effect.succeed({ tabs: sessions.listTabs() }),
      get_snapshot: ({ tabId, timeoutMillis }) =>
        inTab(tabId, (tab) =>
          Effect.map(freshSnapshot(tab, timeoutMillis), (result) => {
            const { snapshot } = result
            if (!snapshot || !tab.streams) return result
            const streams = tab.streams.snapshot()
            return {
              ...result,
              snapshot: {
                ...snapshot,
                rules: [...snapshot.rules, ...streams.rules],
                held: [...snapshot.held, ...streams.held],
              },
            }
          }),
        ),
      get_findings: ({ tabId, timeoutMillis }) =>
        inTab(tabId, (tab) =>
          Effect.map(freshSnapshot(tab, timeoutMillis), ({ snapshot, ...status }) => ({
            ...status,
            findings: analyzeSession(tab.store.getRecording().events, snapshot),
          })),
        ),
      get_trace: ({ tabId, ...params }) =>
        withTab(tabId, (tab) => ({ tabId: tab.tabId, ...readTrace(tab.store, params) })),
      get_chain: ({ tabId, ...params }) =>
        inTab(tabId, (tab) =>
          Option.match(readChain(tab.store, params), {
            onNone: () => fail("Operation not retained for this origin"),
            onSome: (chain) => Effect.succeed({ tabId: tab.tabId, ...chain }),
          }),
        ),
      get_bottleneck: ({ tabId }) => withTab(tabId, (tab) => ({ tabId: tab.tabId, ...readBottleneck(tab.store) })),
      get_hydration_report: ({ tabId }) => withTab(tabId, (tab) => ({ tabId: tab.tabId, ...readHydration(tab.store) })),
      get_recording: ({ tabId }) => withTab(tabId, (tab) => encodeRecording(tab.store.getRecording())),
      export_vitest: ({ tabId, appImport }) =>
        withTab(tabId, (tab) => Replay.toVitest(tab.store.getRecording(), { appImport })),
      get_console: ({ tabId, level, limit }) =>
        withTab(tabId, (tab) => ({
          tabId: tab.tabId,
          entries: latest(
            tab.store.getConsole().filter((entry: ConsoleEntry) => level === undefined || entry.level === level),
            limit ?? 50,
          ),
        })),
      get_dom: ({ tabId, selector, maxNodes, timeoutMillis }) =>
        inTab(tabId, (tab) => {
          const id = randomUUID()
          return ask(tab, { _tag: "Outline", id, selector: selector ?? "body", maxNodes: maxNodes ?? 300 }).pipe(
            Effect.andThen(within(timeoutMillis, tab.store.takeReply(id))),
            Effect.flatMap(
              Option.match({
                onNone: () => fail("The tab did not answer in time"),
                onSome: (reply) =>
                  Match.valueTags(reply, {
                    Outline: ({ _tag, ...outline }) => Effect.succeed({ tabId: tab.tabId, ...outline }),
                    Missing: ({ message }) => fail(message),
                  }),
              }),
            ),
          )
        }),
      wait_for_idle: ({ tabId, quietMillis, timeoutMillis }) =>
        inTab(tabId, (tab) =>
          within(timeoutMillis, idle(tab, quietMillis ?? 250)).pipe(
            Effect.flatMap(
              Option.match({
                onSome: (state) => Effect.succeed({ ...state, idle: true }),
                onNone: () =>
                  fail(
                    `The tab was still busy after ${timeoutMillis ?? defaultTimeout}ms: see get_snapshot and get_trace.`,
                  ),
              }),
            ),
          ),
        ),
      navigate: ({ tabId, href, timeoutMillis }) => navigation(tabId, { _tag: "Navigate", href }, timeoutMillis),
      back: ({ tabId, timeoutMillis }) => navigation(tabId, { _tag: "Back" }, timeoutMillis),
      forward: ({ tabId, timeoutMillis }) => navigation(tabId, { _tag: "Forward" }, timeoutMillis),
      reload: ({ tabId, timeoutMillis }) => navigation(tabId, { _tag: "Reload" }, timeoutMillis),
      invalidate: ({ tabId, keys }) => command(tabId, { _tag: "Invalidate", keys }),
      set_chaos_rule: ({
        tabId,
        target = "loader",
        match,
        delayMillis,
        fail: failure,
        hold,
        drop,
        failNextReconnect,
      }) => {
        const persistent = delayMillis !== undefined || failure !== undefined || hold === true
        if (!persistent && !drop) return fail("Set delayMillis, fail, hold: true or drop: true")
        if (drop && (target !== "sse" || persistent)) return fail("Use drop alone with target sse")
        if (failNextReconnect !== undefined && !drop) return fail("failNextReconnect requires drop")
        const id = `mcp-${randomUUID()}`
        if (target === "sse") {
          if (match !== "*" && (!match.startsWith("/") || /[?#*]/.test(match)))
            return fail("Match an SSE pathname or *")
          if (delayMillis !== undefined && (hold || delayMillis > 60000))
            return fail("Use hold or an SSE delay up to 60000ms")
          return inTab(tabId, (tab) =>
            Effect.gen(function* () {
              if (!tab.streams) return yield* fail("This tab does not support EventSource chaos")
              if (drop) return { tabId: tab.tabId, dropped: tab.streams.drop(match, failNextReconnect) }
              tab.streams.set({ id, match, hold: hold === true, delay: delayMillis ?? 0, fail: failure !== undefined })
              return { tabId: tab.tabId, ruleId: id }
            }),
          )
        }
        const rule = {
          id,
          target,
          match,
          enabled: true,
          ...(delayMillis !== undefined && { delayMillis }),
          ...(failure !== undefined && { fail: failure }),
          ...(hold !== undefined && { hold }),
        }
        return Effect.map(command(tabId, { _tag: "SetChaosRule", rule }), (sent) => ({ ...sent, ruleId: id }))
      },
      clear_chaos_rules: ({ tabId }) => command(tabId, { _tag: "ClearChaosRules" }),
      release_all_held: ({ tabId }) => command(tabId, { _tag: "ReleaseAllHeld" }),
      clear_journal: ({ tabId }) =>
        withTab(tabId, (tab) => {
          tab.store.clear()
          return { tabId: tab.tabId, cleared: true }
        }),
    })
  }),
)

const compactJson = (value: unknown) => [{ type: "text" as const, text: JSON.stringify(value) }]

/** One JSON text block per result: no structured copy beside it. */
const content = Object.fromEntries(
  Object.keys(DevtoolsToolkit.tools)
    .filter((name) => name !== "export_vitest")
    .map((name) => [name, compactJson]),
)

export interface McpEndpointOptions {
  readonly path: HttpRouter.PathInput
}

/**
 * The Streamable HTTP MCP endpoint over the live tabs, as a web handler: protocol
 * versions are negotiated, notifications are acknowledged with 202, and other
 * methods than POST and DELETE get 405. The caller admits requests: any that still
 * carries an Origin header is refused, so only requests whose origin the caller
 * checked and removed, and tools that send none, reach it.
 */
export const mcpHandler = (sessions: BridgeSessions, options: McpEndpointOptions) =>
  HttpRouter.toWebHandler(
    McpServer.layerHttp({
      name: "adeptus-devtools",
      version,
      instructions: "Inspect and drive the Adeptus app open in a browser tab on this dev server. Start with list_tabs.",
      path: options.path,
      protocols: [McpProtocol.v2025_11_25, McpProtocol.v2025_06_18, McpProtocol.v2025_03_26, McpProtocol.v2024_11_05],
      allowedOrigins: [],
      allowSessionTermination: true,
      registrations: McpServer.toolkit(DevtoolsToolkit, { content }).pipe(Layer.provide(DevtoolsToolkitLayer)),
    }).pipe(Layer.provide(Layer.succeed(Sessions, sessions))),
    { disableLogger: true },
  )
