/**
 * The DevTools layer of a browser app: the docked panel, the picker, the pop-out
 * channel and the Vite bridge, around the journal and inspector the router reads.
 *
 * @since 0.1.0
 * @category DevTools
 */

import {
  Clock,
  Context,
  Effect,
  FiberHandle,
  FiberSet,
  Layer,
  Match,
  MutableRef,
  Option,
  Predicate,
  Ref,
  Semaphore,
  Stream,
} from "effect"
import { tabIdFor } from "./InstanceId"
import { StreamId } from "./EventSourceUrl"
import { constVoid } from "effect/Function"
import * as Transport from "./Transport"
import { Inspector, Journal, Replay } from "@adeptus/core"
import * as ChannelProtocol from "./ChannelProtocol"
import { Inspect, ScreenOverrides } from "@adeptus/core/renderer/template"
import { Dom } from "@adeptus/core/web"
import * as Activity from "./Activity"
import * as Bridge from "./Bridge"
import { BRIDGE_PATHS, type BridgeCommand } from "./BridgeProtocol"
import * as Commands from "./Commands"
import * as Changes from "./Changes"
import * as Channel from "./Channel"
import * as Picker from "./Picker"
import * as Highlight from "./Highlight"
import * as SilentLoads from "./SilentLoads"
import * as WebMcp from "./WebMcp"
import * as XrayOverlay from "./XrayOverlay"
import { captureInstances, instanceElement } from "./CaptureInstances"
import * as Panel from "./Panel"
import { withoutActionFields } from "./Metadata"
import { openPopoutWindow } from "./Popout"
import { toRules } from "./ReproPack"

/** Events after which the dev server's copy of the snapshot is refreshed: a navigation
 * that starts shows as pending there before it ends. */
const mirrored: ReadonlySet<string> = new Set(["NavigationStarted", "NavigationEnded", "LoaderEnded", "ActionRun"])

/**
 * How `layer` sets up DevTools in a tab, beside the options of its panel.
 *
 * @since 0.1.0
 * @category DevTools
 */
export interface DevtoolsOptions extends Panel.PanelOptions {
  /** A selector for the app's root: picks resolve under it and its redraws are shown.
   * Without one, picks resolve under the document's body. */
  readonly root?: string | undefined
  /** Another journal that receives every event this layer records. */
  readonly also?: Journal.RouterJournal | undefined
  /** Vite's `import.meta.hot`: connects the tab to the dev server's bridge and MCP. */
  readonly bridge?: Bridge.ViteHotLike | undefined
  /** Expose read-only, redacted trace queries to browser agents for this layer's lifetime. */
  readonly webMcp?: boolean | undefined
  /** Request reduced timing data only for enhanced forms on the local Vite server. */
  readonly actionTimings?: boolean
  readonly queryTimings?: boolean
  /** The `BroadcastChannel` name pop-out windows use, `ChannelProtocol.DEFAULT_CHANNEL_NAME`
   * by default; `false` turns pop-outs off. */
  readonly channel?: string | false | undefined
}

type AppTab = Effect.Success<ReturnType<typeof Channel.attachAppTab>>

/** The element last picked or revealed, the root it was found under, and what it showed. */
interface Selection {
  readonly root: Option.Option<Element>
  readonly element: Option.Option<Element>
  readonly info: Option.Option<ChannelProtocol.PickedElementInfo>
}

const whenFound = <A>(found: Option.Option<A>, use: (value: A) => Effect.Effect<void>): Effect.Effect<void> =>
  Option.match(found, { onNone: () => Effect.void, onSome: use })

/**
 * Effect-native DevTools layer built declaratively with `@adeptus/core/renderer/template` and
 * `@adeptus/ui`. Provides `RouterJournal`, `RouterInspector`, and `RouterChaos`.
 * Outside a secure browser context, it logs a warning and provides nothing.
 *
 * It also provides `Transport.layer`, so `Transport.observe` records channels. The panel,
 * the picker, the pop-out channel and the bridge live as long as the layer's scope.
 *
 * @since 0.1.0
 * @category DevTools
 * @example
 * ```ts
 * import { Devtools } from "@adeptus/devtools"
 * import { App, Page, start } from "@adeptus/core/web"
 *
 * const home = Page.define({ path: "/", view: (_, { el }) => el("h1", {}, "Trails") })
 * const app = App.define({ pages: [home] })
 *
 * const mounted = start(app, {
 *   root: "#view",
 *   devtools: import.meta.env.DEV
 *     ? Devtools.layer({ root: "#view", bridge: import.meta.hot })
 *     : undefined,
 * })
 * ```
 */
export const layer = (options: DevtoolsOptions = {}): Layer.Layer<never, never, Dom> =>
  Layer.unwrap(
    Effect.gen(function* () {
      const { document } = yield* Dom
      if (!document.defaultView?.isSecureContext) {
        yield* Effect.logWarning("Adeptus DevTools disabled: open the app over HTTPS or on localhost to use DevTools.")
        return Layer.empty
      }
      return browserLayer(document, options)
    }),
  )

const browserLayer = (document: Document, options: DevtoolsOptions) =>
  Layer.effectContext(
    Effect.gen(function* () {
      const view = document.defaultView
      const inspection = yield* Inspect.scopedInspection
      const run = yield* FiberSet.makeRuntime<never>()
      const chaos = yield* Inspector.makeChaos

      const tabId = yield* tabIdFor(() => view?.sessionStorage)
      // Duplicated tabs inherit sessionStorage, but must never share a stream rule.
      const streamId = options.bridge ? crypto.randomUUID() : undefined

      const attached = MutableRef.make(Option.none<Inspector.RouterHandle>())
      const ask = (use: (handle: Inspector.RouterHandle) => Effect.Effect<void>) => {
        const handle = MutableRef.get(attached)
        if (Option.isSome(handle)) void run(use(handle.value))
      }
      const painter = MutableRef.make(Option.none<Inspector.RouterPainter>())
      const shown = yield* FiberHandle.make<never>()
      const travelLock = yield* Semaphore.make(1)
      const resume = () => {
        panel.setTravelling(undefined)
        void run(travelLock.withPermits(1)(FiberHandle.clear(shown)))
      }
      const travel = (seq: number) => {
        panel.setTravelling(seq)
        const p = MutableRef.get(painter)
        if (Option.isSome(p))
          void run(
            travelLock.withPermits(1)(
              Effect.andThen(
                FiberHandle.clear(shown),
                FiberHandle.run(shown, Effect.scoped(Effect.andThen(p.value.paint(seq), Effect.never))),
              ),
            ),
          )
      }

      // The one bounded copy of the journal this tab keeps: the picker, the pop-out's
      // history, recordings and browser agents all read it.
      const retention = { size: options.size ?? 5_000 }
      const kept = yield* options.webMcp === true ? WebMcp.makeJournal(document, retention) : Journal.make(retention)
      const buildRecording = Effect.gen(function* () {
        const events = yield* kept.events
        const first = events.find((event) => event._tag === "NavigationStarted")
        const start = first?.href ?? document.location.pathname
        return { start, events } satisfies Replay.Recording
      })
      const vitestTest = (use: (code: string) => void) =>
        void run(Effect.map(buildRecording, (rec) => use(Replay.toVitest(rec))))

      const channel = Option.liftPredicate(options.channel ?? ChannelProtocol.DEFAULT_CHANNEL_NAME, Predicate.isString)
      // What this tab shares with pop-outs, once it does, and whether one of them drives it.
      const appTab = yield* Ref.make(Option.none<AppTab>())
      const claimed = yield* Ref.make(false)
      const activity = yield* Ref.make(Activity.none)
      const latestSnapshot = yield* Ref.make<Inspector.RouterInspectionSnapshot | null>(null)
      const selection = yield* Ref.make<Selection>({ root: Option.none(), element: Option.none(), info: Option.none() })
      const highlighted = yield* Ref.make(Option.none<string>())
      const withTab = (use: (tab: AppTab) => Effect.Effect<void>) =>
        Effect.flatMap(Ref.get(appTab), (tab) => whenFound(tab, use))
      const unlessClaimed = (effect: Effect.Effect<void>) =>
        Effect.flatMap(Ref.get(claimed), (active) => (active ? Effect.void : effect))

      // An ancestor preview never replaces the picked element, which is still
      // needed to refresh the entire chain after editing props or subscriptions.
      const clearHighlight = Effect.andThen(
        Ref.set(highlighted, Option.none()),
        Effect.sync(() => highlight.clear()),
      )
      const highlightAncestor = (request: ChannelProtocol.HighlightRequest): Effect.Effect<void> =>
        Match.valueTags(request, {
          Clear: () => clearHighlight,
          ScrollIntoView: ({ handleId }) =>
            Effect.flatMap(Ref.get(highlighted), (current) =>
              Option.contains(current, handleId) ? Effect.sync(() => highlight.scrollIntoView()) : Effect.void,
            ),
          Show: ({ handleId, preview }) =>
            Effect.flatMap(Ref.get(selection), ({ info }) =>
              Option.match(
                Option.flatMap(info, (picked) =>
                  Option.fromUndefinedOr(picked.ancestors?.find((node) => node.id === handleId)),
                ),
                {
                  onNone: () => clearHighlight,
                  onSome: (ancestor) =>
                    Effect.andThen(
                      Ref.set(highlighted, Option.some(handleId)),
                      Effect.sync(() =>
                        highlight.show(ancestor, preview, () =>
                          Option.getOrUndefined(instanceElement(inspection, handleId)),
                        ),
                      ),
                    ),
                },
              ),
            ),
        })
      const pickerHandle = yield* FiberHandle.make<never>()
      const xrayHandle = yield* FiberHandle.make<never>()
      // A page-side Escape, pick or overlay close must reach both panels.
      // Read the live handles instead of maintaining another pair of flags.
      const inspectionTools = Effect.gen(function* () {
        return {
          picking: Option.isSome(yield* FiberHandle.get(pickerHandle)),
          xray: Option.isSome(yield* FiberHandle.get(xrayHandle)),
        }
      })
      // A tool saves what it changes on the page and puts it back when it ends, so
      // one change at a time, and the old tool ends before the next one starts.
      const toolLock = yield* Semaphore.make(1)
      const changeTool = (operation: Effect.Effect<unknown>) => {
        void run(
          toolLock.withPermits(1)(
            Effect.gen(function* () {
              yield* operation
              panel.setInspectionTools(yield* inspectionTools)
              yield* withTab((tab) => tab.announce)
            }),
          ),
        )
      }
      const replaceTool = (handle: FiberHandle.FiberHandle<never>, tool: Effect.Effect<never>) =>
        Effect.andThen(FiberHandle.clear(handle), FiberHandle.run(handle, tool))
      const stopXray = () => changeTool(FiberHandle.clear(xrayHandle))
      const startXray = () => {
        changeTool(
          replaceTool(
            xrayHandle,
            Effect.scoped(Effect.andThen(XrayOverlay.start({ document, inspection, onClose: stopXray }), Effect.never)),
          ),
        )
      }

      const pushPicked = Effect.fnUntraced(function* (
        info: ChannelProtocol.PickedElementInfo,
        focusId: string | undefined,
      ) {
        yield* Ref.update(selection, (current) => ({ ...current, info: Option.some(info) }))
        const picked = focusId === undefined ? info : { ...info, focusId }
        yield* unlessClaimed(Effect.sync(() => panel.setPicked(picked)))
        yield* withTab((tab) => tab.sendPicked(picked))
      })

      const inside = (root: Element, element: Option.Option<Element>) =>
        Option.filter(element, (candidate) => root.contains(candidate))
      const resolve = Effect.fnUntraced(function* (root: Element, element: Element) {
        const snapshot = yield* Ref.get(latestSnapshot)
        const events = yield* kept.events
        return Option.fromNullishOr(Picker.resolveElement(root, element, snapshot, events, inspection))
      })
      /** Shows the picked element again after an edit changed what it draws. */
      const refreshPicked = Effect.fnUntraced(function* (fallback: Option.Option<Element>) {
        const { root, element } = yield* Ref.get(selection)
        if (Option.isNone(root)) return
        const target = Option.orElse(inside(root.value, element), () => inside(root.value, fallback))
        if (Option.isNone(target)) return
        const info = yield* resolve(root.value, target.value)
        if (Option.isSome(info)) yield* pushPicked(info.value, undefined)
      })
      const redrawn = refreshPicked(Option.none())

      const overrideScreenState = (handleId: string, mode: Inspect.RegionOverrideMode) =>
        whenFound(inspection.getScreenById(handleId), (scr) =>
          Effect.gen(function* () {
            scr.setOverride(mode)
            const screen = {
              handleId: scr.id,
              routeId: scr.getRouteId(),
              realScreen: scr.getRealScreen(),
              override: scr.getOverride(),
            }
            const current = yield* Ref.get(selection)
            const previous = Option.map(current.info, (info) => ({ ...info, screen }))
            // A live screen draws its template again: show it, or what was picked before.
            const live = whenFound(current.root, (root) =>
              Effect.gen(function* () {
                const template = Option.flatMap(Option.fromNullOr(screen.routeId), (routeId) =>
                  inspection.findTemplateByRouteId(routeId, root),
                )
                const target = Option.match(template, {
                  onNone: () => Option.getOrElse(inside(root, current.element), () => root),
                  onSome: (tpl) => tpl.element,
                })
                if (Option.isSome(template))
                  yield* Ref.update(selection, (now) => ({ ...now, element: Option.some(target) }))
                const refreshed = Option.orElse(yield* resolve(root, target), () => previous)
                if (Option.isSome(refreshed)) yield* pushPicked(refreshed.value, undefined)
              }),
            )
            if (mode === "live") return yield* live
            if (Option.isSome(previous)) yield* pushPicked(previous.value, undefined)
          }),
        )

      const stopPick = () => changeTool(FiberHandle.clear(pickerHandle))
      const inspectionRoot = () =>
        Option.match(
          Option.flatMap(Option.fromUndefinedOr(options.root), (sel) => Option.fromNullOr(document.querySelector(sel))),
          { onNone: () => document.body, onSome: (el) => el },
        )
      const choose = (root: Element, element: Element) =>
        Ref.update(selection, (current) => ({ ...current, root: Option.some(root), element: Option.some(element) }))
      const revealInstance = Effect.fnUntraced(function* (id: string) {
        const root = inspectionRoot()
        const element = instanceElement(inspection, id)
        if (Option.isNone(element)) return
        const info = yield* resolve(root, element.value)
        if (Option.isNone(info)) return
        yield* choose(root, element.value)
        yield* pushPicked(info.value, id)
      })
      const startPick = () => {
        const targetRoot = inspectionRoot()
        refreshSnapshot()
        changeTool(
          replaceTool(
            pickerHandle,
            Effect.scoped(
              Effect.andThen(
                Picker.start({
                  document,
                  root: targetRoot,
                  inspection,
                  snapshot: Ref.get(latestSnapshot),
                  events: kept.events,
                  onPick: (info, element) =>
                    void run(
                      Effect.gen(function* () {
                        yield* choose(targetRoot, element)
                        yield* pushPicked(info, info.ancestors?.at(-1)?.id)
                        stopPick()
                      }),
                    ),
                  onCancel: stopPick,
                }),
                Effect.never,
              ),
            ),
          ),
        )
      }

      // One inspection per mutation. Commands from the pop-out already send their
      // result back over the channel, so mirror only to the dock and Vite there.
      const mirrorSnapshot = (snap: Inspector.RouterInspectionSnapshot) =>
        Effect.andThen(
          Ref.set(latestSnapshot, snap),
          Effect.sync(() => {
            panel.snapshot(snap)
            bridge?.sendSnapshot(snap)
          }),
        )
      const refresh = (handle: Inspector.RouterHandle): Effect.Effect<void> =>
        Option.match(Option.fromUndefinedOr(handle.inspect), {
          onNone: () => Effect.void,
          onSome: (inspect) =>
            Effect.flatMap(inspect, (snap) =>
              Effect.andThen(
                mirrorSnapshot(snap),
                withTab((tab) => tab.sendSnapshot(snap)),
              ),
            ),
        })
      const getInstances = Effect.gen(function* () {
        const snapshot = yield* Option.match(MutableRef.get(attached), {
          onNone: () => Effect.succeed(null),
          onSome: (handle) => handle.inspect ?? Effect.succeed(null),
        })
        yield* Ref.set(latestSnapshot, snapshot)
        return captureInstances(inspection, snapshot, yield* kept.events, yield* Clock.currentTimeMillis)
      })
      const refreshSnapshot = () => ask(refresh)

      // What this tab does for a command beside its router, whoever sent it.
      const tools: Commands.TabTools = {
        travel: (seq) => Effect.sync(() => travel(seq)),
        resume: Effect.sync(resume),
        startPick: Effect.sync(startPick),
        stopPick: Effect.sync(stopPick),
        startXray: Effect.sync(startXray),
        stopXray: Effect.sync(stopXray),
        setComponentProps: (handleId, props) =>
          whenFound(inspection.getComponentById(handleId), (cmp) =>
            Effect.andThen(
              Effect.sync(() => {
                cmp.setProps(props)
                cmp.redraw()
              }),
              redrawn,
            ),
          ),
        resetComponentProps: (handleId) =>
          whenFound(inspection.getComponentById(handleId), (cmp) =>
            Effect.andThen(
              Effect.sync(() => {
                cmp.resetProps()
                cmp.redraw()
              }),
              redrawn,
            ),
          ),
        setComponentFollow: (handleId, name, value) =>
          whenFound(inspection.getComponentById(handleId), (cmp) =>
            Effect.andThen(cmp.setFollow(name, value), Effect.andThen(Effect.yieldNow, redrawn)),
          ),
        remountRef: (handleId) =>
          whenFound(inspection.getRefById(handleId), (ref) =>
            Effect.andThen(
              Effect.sync(() => ref.remount()),
              redrawn,
            ),
          ),
        overrideRegionState: (handleId, mode) =>
          whenFound(inspection.getRegionById(handleId), (reg) =>
            Effect.andThen(
              Effect.sync(() => reg.setOverride(mode)),
              refreshPicked(Option.some(reg.element)),
            ),
          ),
        setTemplateData: (handleId, data) =>
          whenFound(inspection.getTemplateById(handleId), (tpl) =>
            Effect.andThen(
              Effect.sync(() => {
                tpl.setData(data)
                tpl.redraw()
              }),
              redrawn,
            ),
          ),
        resetTemplateData: (handleId) =>
          whenFound(inspection.getTemplateById(handleId), (tpl) =>
            Effect.andThen(
              Effect.sync(() => {
                tpl.resetData()
                tpl.redraw()
              }),
              redrawn,
            ),
          ),
        overrideScreenState,
      }
      const command = (sent: BridgeCommand) =>
        ask((handle) => Effect.andThen(Commands.run(handle, tools)(sent), refresh(handle)))

      const panel = yield* Panel.mount(
        document,
        {
          runId: undefined,
          command,
          simulateInvalidate: (key) =>
            ask((handle) =>
              Option.match(Option.fromUndefinedOr(handle.simulateInvalidate?.([key])), {
                onNone: () => Effect.void,
                onSome: (simulation) => Effect.map(simulation, panel.impacted),
              }),
            ),
          diffAt: (fromSeq, toSeq) =>
            Option.match(MutableRef.get(attached), {
              onNone: () => [],
              onSome: (handle) => handle.diffAt?.(fromSeq, toSeq) ?? [],
            }),
          vitestTest,
          requestInstances: () => void run(Effect.map(getInstances, (snapshot) => panel.setInstances(snapshot))),
          revealInstance: (id) => void run(revealInstance(id)),
          highlightAncestor: (request) => void run(unlessClaimed(highlightAncestor(request))),
          popout: Option.map(channel, (channelName) => () => {
            openPopoutWindow(document, {
              channelName,
              initialTabId: tabId,
              url: Option.getOrUndefined(
                Option.as(Option.fromUndefinedOr(options.bridge), `${BRIDGE_PATHS.devtools}/popout`),
              ),
            })
          }),
          dockBack: () => void run(withTab((tab) => tab.dockBack)),
          // The docked panel inspects only its own tab, and has no window to follow focus.
          selectTab: constVoid,
          setFollowFocused: constVoid,
        },
        options,
      )
      // The overlay on the page keeps clear of the drawer the panel reports.
      const highlight = yield* Highlight.make(
        document,
        (handleId, status) =>
          void run(
            Effect.flatMap(Ref.get(claimed), (active) =>
              active
                ? withTab((tab) => tab.sendVisibility(handleId, status))
                : Effect.sync(() => panel.setHighlightStatus(handleId, status)),
            ),
          ),
        panel.drawer,
      )

      const bridge = yield* Option.match(Option.fromUndefinedOr(options.bridge), {
        onNone: () => Effect.succeed(undefined),
        onSome: (hot) =>
          Effect.acquireRelease(
            Effect.sync(() => Bridge.attach(hot, ask, tools, { tabId, refresh, document, streamId })),
            (connection) => Effect.sync(() => connection.dispose()),
          ),
      })

      const changeClaim = Effect.fnUntraced(function* (active: boolean) {
        if ((yield* Ref.getAndSet(claimed, active)) === active) return
        yield* clearHighlight
        // A picker is modal in the app. Never leave it intercepting clicks
        // after its inspector window has gone away.
        if (!active && Option.isSome(yield* FiberHandle.get(pickerHandle))) stopPick()
        panel.setPicked(null)
        panel.setClaimed(active)
      })

      if (Option.isSome(channel)) {
        const portOpt = yield* Channel.openBroadcast(channel.value, view ?? undefined)
        if (Option.isSome(portOpt)) {
          const getSummary = (): Effect.Effect<ChannelProtocol.TabSummary> =>
            Effect.gen(function* () {
              const now = yield* Clock.currentTimeMillis
              const held = yield* chaos.held
              const { events, failures } = yield* Ref.get(activity)
              return {
                tabId,
                title: document.title || "Router",
                href: (document.location?.pathname ?? "/") + (document.location?.search ?? ""),
                origin: document.location?.origin ?? "",
                focused: document.hasFocus?.() ?? true,
                failures,
                heldCount: held.length,
                eventCount: events,
                lastSeen: now,
                inspectionTools: yield* inspectionTools,
                redact: toRules(options.redact ?? []),
              }
            })
          const tab = yield* Channel.attachAppTab(portOpt.value, {
            tabId,
            getSummary,
            getEvents: () => kept.events,
            getInstances,
            revealInstance: (id) => void run(revealInstance(id)),
            highlightAncestor: (request) => void run(highlightAncestor(request)),
            getHandle: () => MutableRef.get(attached),
            tools,
            onCommandSnapshot: (snapshot) => void run(mirrorSnapshot(snapshot)),
            onClaimedChange: (active) => void run(changeClaim(active)),
          })
          yield* Ref.set(appTab, Option.some(tab))
          if (view !== null) {
            yield* Effect.acquireRelease(
              Effect.sync(() => {
                const announce = () => {
                  void run(tab.announce)
                }
                const onHide = () => {
                  void run(portOpt.value.send({ _tag: "Bye", tabId }))
                }
                view.addEventListener("focus", announce)
                view.addEventListener("blur", announce)
                view.addEventListener("pagehide", onHide)
                return { announce, onHide }
              }),
              ({ announce, onHide }) =>
                Effect.sync(() => {
                  view.removeEventListener("focus", announce)
                  view.removeEventListener("blur", announce)
                  view.removeEventListener("pagehide", onHide)
                }),
            )
          }
        }
      }

      const publishToTab = (event: Journal.RouterEvent) =>
        withTab((tab) =>
          Effect.andThen(
            tab.sendEvent(event),
            Effect.when(tab.announce, Effect.succeed(event._tag === "NavigationEnded")),
          ),
        )
      yield* Effect.forkScoped(
        Stream.runForEach(Activity.tally(kept.stream), ([event, counted]) =>
          Effect.gen(function* () {
            yield* Ref.set(activity, counted)
            panel.event(event)
            bridge?.sendEvent(event)
            if (bridge !== undefined && mirrored.has(event._tag)) refreshSnapshot()
            yield* publishToTab(event)
          }),
        ),
      )

      const root = Option.flatMap(Option.fromUndefinedOr(options.root), (selector) =>
        Option.fromNullOr(document.querySelector(selector)),
      )
      const watched = yield* Effect.forEach(Option.toArray(root), (element) => Changes.watch(element, panel.changed))
      const heard = yield* SilentLoads.watch(document, (href) => {
        view?.console.warn(SilentLoads.silentLoad(href))
        bridge?.sendSilentLoad({ href })
      })
      // Sanitize before retention, live delivery, MCP and pop-out history.
      const sinks = Journal.fanout(
        {
          enabled: true,
          record: (event) => {
            // As the event is recorded, not as the panel hears it: what a draw changes is
            // observed before that.
            watched.forEach((renew) => renew())
            heard(event)
            kept.record(withoutActionFields(event))
          },
        },
        ...Option.toArray(Option.fromUndefinedOr(options.also)),
      )
      const journal: Journal.RouterJournal = {
        enabled: sinks.enabled,
        record: sinks.record,
        shipped: Journal.decodeShipped,
        actionTimings: options.actionTimings === true,
        queryTimings: options.queryTimings === true,
      }
      const inspector: Inspector.RouterInspector = {
        enabled: true,
        measurements: Inspector.measurements,
        inspection: Inspector.inspection,
        attach: (handle) =>
          Effect.acquireRelease(
            Effect.sync(() => {
              MutableRef.set(attached, Option.some(handle))
              refreshSnapshot()
            }),
            () =>
              Effect.sync(() =>
                MutableRef.update(
                  attached,
                  Option.filter((held) => held !== handle),
                ),
              ),
          ),
        attachPainter: (given) =>
          Effect.acquireRelease(
            Effect.sync(() => MutableRef.set(painter, Option.some(given))),
            () =>
              Effect.sync(() =>
                MutableRef.update(
                  painter,
                  Option.filter((held) => held !== given),
                ),
              ),
          ),
      }
      return Context.make(Journal.RouterJournal, journal).pipe(
        Context.merge(ScreenOverrides.context(inspection)),
        Context.add(Inspector.RouterInspector, inspector),
        Context.add(Inspector.RouterChaos, chaos),
        Context.add(StreamId, streamId),
      )
    }),
  ).pipe(Layer.merge(Transport.layer))
