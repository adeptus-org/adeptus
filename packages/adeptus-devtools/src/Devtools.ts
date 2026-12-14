import { Boolean as Bool, Clock, Context, Effect, FiberHandle, FiberSet, Layer, Match, MutableRef, Option, Predicate, Semaphore, Stream, String as Str } from "effect"
import { constVoid } from "effect/Function"
import * as Transport from "./Transport"
import { Inspector, Journal, Replay } from "@adeptus/core"
import * as ChannelProtocol from "./ChannelProtocol"
import { Inspect, ScreenOverrides } from "@adeptus/core/renderer/template"
import { Dom } from "@adeptus/core/web"
import * as Bridge from "./Bridge"
import { BRIDGE_PATHS } from "./BridgeProtocol"
import * as Changes from "./Changes"
import * as Channel from "./Channel"
import * as Picker from "./Picker"
import * as Highlight from "./Highlight"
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

export interface DevtoolsOptions extends Panel.PanelOptions {
  readonly root?: string | undefined
  readonly also?: Journal.RouterJournal | undefined
  readonly bridge?: Bridge.ViteHotLike | undefined
  /** Expose read-only, redacted trace queries to browser agents for this layer's lifetime. */
  readonly webMcp?: boolean | undefined
  /** Request reduced timing data only for enhanced forms on the local Vite server. */
  readonly actionTimings?: boolean
  readonly channel?: string | false | undefined
}

/**
 * Effect-native DevTools layer built declaratively with `@adeptus/core/renderer/template` and
 * `@adeptus/ui`. Provides `RouterJournal`, `RouterInspector`, and `RouterChaos`.
 */
export const layer = (options: DevtoolsOptions = {}): Layer.Layer<never, never, Dom> =>
  Layer.effectContext(Effect.gen(function*() {
    const { document } = yield* Dom
    const view = document.defaultView
    const inspection = yield* Inspect.scopedInspection
    const run = yield* FiberSet.makeRuntime<never>()
    const chaos = yield* Inspector.makeChaos

    const now = yield* Clock.currentTimeMillis
    const createTabId = () => `tab-${now}-${Math.random().toString(36).slice(2, 6)}`
    const sessionTabId = Option.liftThrowable(() => {
      const storageKey = "adeptus:devtools:tabId"
      const storage = view?.sessionStorage
      const saved = Option.fromNullishOr(storage?.getItem(storageKey))
      return Option.getOrElse(Option.filter(saved, Str.isNonEmpty), () => {
        const created = createTabId()
        storage?.setItem(storageKey, created)
        return created
      })
    })
    const tabId = Option.getOrElse(sessionTabId(), createTabId)

    const attached = MutableRef.make(Option.none<Inspector.RouterHandle>())
    const ask = (use: (handle: Inspector.RouterHandle) => Effect.Effect<void>) =>
      Option.match(MutableRef.get(attached), { onNone: () => {}, onSome: (handle) => void run(use(handle)) })
    const painter = MutableRef.make(Option.none<Inspector.RouterPainter>())
    const shown = yield* FiberHandle.make<never>()
    const travelLock = yield* Semaphore.make(1)
    const resume = () => {
      panel.setTravelling?.(undefined)
      void run(travelLock.withPermits(1)(FiberHandle.clear(shown)))
    }
    const travel = (seq: number) => {
      panel.setTravelling?.(seq)
      Option.match(MutableRef.get(painter), {
        onNone: () => {},
        onSome: (p) =>
          void run(
            travelLock.withPermits(1)(
              Effect.andThen(
                FiberHandle.clear(shown),
                FiberHandle.run(shown, Effect.scoped(Effect.andThen(p.paint(seq), Effect.never))),
              ),
            ),
          ),
      })
    }

    const retention = { size: options.size ?? 5_000 }
    const kept = yield* Bool.match(options.webMcp === true, {
      onTrue: () => WebMcp.makeJournal(document, retention),
      onFalse: () => Journal.make(retention),
    })
    const buildRecording = Effect.gen(function*() {
      const events = yield* kept.events
      const first = events.find((event) => event._tag === "NavigationStarted")
      const start = first?.href ?? document.location.pathname
      return { start, events } satisfies Replay.Recording
    })
    const vitestTest = (use: (code: string) => void) =>
      void run(Effect.map(buildRecording, (rec) => use(Replay.toVitest(rec))))

    const channel = Option.liftPredicate(options.channel ?? ChannelProtocol.DEFAULT_CHANNEL_NAME, Predicate.isString)
    let appTab: Effect.Success<ReturnType<typeof Channel.attachAppTab>> | undefined
    let failureCount = 0
    let eventCount = 0
    let latestSnap: Inspector.RouterInspectionSnapshot | null = null
    const latestEvents: Array<Journal.RouterEvent> = []
    let lastPickedRoot: Element | null = null
    let lastPickedElement: Element | null = null
    let lastPickedInfo: ChannelProtocol.PickedElementInfo | null = null
    let claimed = false
    let highlightedId: string | undefined
    // An ancestor preview never replaces the picked element, which is still
    // needed to refresh the entire chain after editing props or subscriptions.
    const clearHighlight = () => {
      highlightedId = undefined
      highlight.clear()
    }
    const highlightAncestor = (request: ChannelProtocol.HighlightRequest) => Match.valueTags(request, {
      Clear: clearHighlight,
      ScrollIntoView: ({ handleId }) => Bool.match(handleId === highlightedId, {
        onTrue: highlight.scrollIntoView, onFalse: constVoid,
      }),
      Show: ({ handleId, preview }) => Option.match(
        Option.fromUndefinedOr(lastPickedInfo?.ancestors?.find(node => node.id === handleId)),
        {
          onNone: clearHighlight,
          onSome: ancestor => {
            highlightedId = handleId
            highlight.show(ancestor, preview, () => Option.getOrUndefined(instanceElement(inspection, handleId)))
          },
        },
      ),
    })
    const pickerHandle = yield* FiberHandle.make<never>()
    const xrayHandle = yield* FiberHandle.make<never>()
    // A page-side Escape, pick or overlay close must reach both panels.
    // Read the live handles instead of maintaining another pair of flags.
    const inspectionTools = Effect.gen(function*() {
      return {
        picking: Option.isSome(yield* FiberHandle.get(pickerHandle)),
        xray: Option.isSome(yield* FiberHandle.get(xrayHandle)),
      }
    })
    const changeTool = (operation: Effect.Effect<unknown>) => {
      void run(Effect.gen(function*() {
        yield* operation
        panel.setInspectionTools?.(yield* inspectionTools)
        yield* (appTab?.announce ?? Effect.void)
      }))
    }
    const stopXray = () => changeTool(FiberHandle.clear(xrayHandle))
    const startXray = () => {
      changeTool(
        FiberHandle.run(
          xrayHandle,
          Effect.scoped(Effect.andThen(XrayOverlay.start({ document, inspection, onClose: stopXray }), Effect.never)),
        ),
      )
    }

    const pushPicked = (info: ChannelProtocol.PickedElementInfo, focusId?: string) => {
      lastPickedInfo = info
      const selection = { ...info, ...(focusId !== undefined && { focusId }) }
      Bool.match(claimed, { onFalse: () => panel.setPicked?.(selection), onTrue: constVoid })
      for (const tab of Option.toArray(Option.fromUndefinedOr(appTab))) void run(tab.sendPicked(selection))
    }

    const inside = (root: Element, element: Element | null | undefined) =>
      Option.filter(Option.fromNullishOr(element), candidate => root.contains(candidate))
    const resolve = (root: Element, element: Element) =>
      Option.fromNullishOr(Picker.resolveElement(root, element, latestSnap, latestEvents, inspection))
    const emitPickedRefresh = (fallbackElement?: Element) => {
      const refreshed = Option.flatMap(Option.fromNullOr(lastPickedRoot), root => {
        const target = Option.orElse(inside(root, lastPickedElement), () => inside(root, fallbackElement))
        return Option.flatMap(target, element => resolve(root, element))
      })
      Option.match(refreshed, { onSome: pushPicked, onNone: constVoid })
    }

    const setComponentProps = (handleId: string, nextProps: unknown) => {
      Option.match(inspection.getComponentById(handleId), {
        onNone: () => {},
        onSome: (cmp) => { cmp.setProps(nextProps); cmp.redraw(); emitPickedRefresh() },
      })
    }
    const resetComponentProps = (handleId: string) => {
      Option.match(inspection.getComponentById(handleId), {
        onNone: () => {},
        onSome: (cmp) => { cmp.resetProps(); cmp.redraw(); emitPickedRefresh() },
      })
    }
    const setComponentFollow = (handleId: string, name: string, value: unknown) => {
      Option.match(inspection.getComponentById(handleId), {
        onNone: () => {},
        onSome: (cmp) => {
          void run(Effect.andThen(cmp.setFollow(name, value), Effect.andThen(Effect.yieldNow, Effect.sync(emitPickedRefresh))))
        },
      })
    }
    const remountRef = (handleId: string) => {
      Option.match(inspection.getRefById(handleId), {
        onNone: () => {},
        onSome: (r) => { r.remount(); emitPickedRefresh() },
      })
    }
    const overrideRegionState = (handleId: string, mode: Inspect.RegionOverrideMode) => {
      Option.match(inspection.getRegionById(handleId), {
        onNone: () => {},
        onSome: (reg) => { reg.setOverride(mode); emitPickedRefresh(reg.element) },
      })
    }
    const setTemplateData = (handleId: string, nextData: unknown) => {
      Option.match(inspection.getTemplateById(handleId), {
        onNone: () => {},
        onSome: (tpl) => { tpl.setData(nextData); tpl.redraw(); emitPickedRefresh() },
      })
    }
    const resetTemplateData = (handleId: string) => {
      Option.match(inspection.getTemplateById(handleId), {
        onNone: () => {},
        onSome: (tpl) => { tpl.resetData(); tpl.redraw(); emitPickedRefresh() },
      })
    }
    const overrideScreenState = (handleId: string, mode: Inspect.RegionOverrideMode) => {
      Option.match(inspection.getScreenById(handleId), {
        onNone: () => {},
        onSome: (scr) => {
          scr.setOverride(mode)
          const updatedScreen = {
            handleId: scr.id,
            routeId: scr.getRouteId(),
            realScreen: scr.getRealScreen(),
            override: scr.getOverride(),
          }
          const previous = () => Option.map(Option.fromNullOr(lastPickedInfo), info => ({ ...info, screen: updatedScreen }))
          const live = () => Option.flatMap(Option.fromNullOr(lastPickedRoot), root => {
            const template = Option.flatMap(Option.fromNullOr(updatedScreen.routeId),
              routeId => inspection.findTemplateByRouteId(routeId, root))
            const target = Option.match(template, {
              onNone: () => Option.getOrElse(inside(root, lastPickedElement), () => root),
              onSome: tpl => {
                lastPickedElement = tpl.element
                return tpl.element
              },
            })
            return Option.orElse(resolve(root, target), previous)
          })
          const refreshed = Bool.match(mode === "live", { onTrue: live, onFalse: previous })
          Option.match(refreshed, { onSome: pushPicked, onNone: constVoid })
        },
      })
    }

    const stopPick = () => changeTool(FiberHandle.clear(pickerHandle))
    const inspectionRoot = () =>
      Option.match(
        Option.flatMap(Option.fromUndefinedOr(options.root), (sel) => Option.fromNullOr(document.querySelector(sel))),
        { onNone: () => document.body, onSome: (el) => el },
      )
    const revealInstance = (id: string) => {
      const root = inspectionRoot()
      for (const element of Option.toArray(instanceElement(inspection, id))) {
        for (const info of Option.toArray(resolve(root, element))) {
          lastPickedRoot = root
          lastPickedElement = element
          pushPicked(info, id)
        }
      }
    }
    const startPick = () => {
      const targetRoot = inspectionRoot()
      refreshSnapshot()
      changeTool(
        FiberHandle.run(
          pickerHandle,
          Effect.scoped(
            Effect.andThen(
              Picker.start({
                document,
                root: targetRoot,
                inspection,
                getSnapshot: () => latestSnap,
                getEvents: () => latestEvents,
                onPick: (info, element) => {
                  lastPickedRoot = targetRoot
                  lastPickedElement = element
                  pushPicked(info, info.ancestors?.at(-1)?.id)
                  stopPick()
                },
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
    const mirrorSnapshot = (snap: Inspector.RouterInspectionSnapshot) => {
      latestSnap = snap
      panel.snapshot(snap)
      bridge?.sendSnapshot(snap)
    }
    const refresh = (handle: Inspector.RouterHandle): Effect.Effect<void> =>
      Option.match(Option.fromUndefinedOr(handle.inspect), {
        onNone: () => Effect.void,
        onSome: inspect => Effect.flatMap(inspect, snap => {
          mirrorSnapshot(snap)
          return appTab?.sendSnapshot(snap) ?? Effect.void
        }),
      })
    const getInstances = Effect.gen(function*() {
      const snapshot = yield* Option.match(MutableRef.get(attached), {
        onNone: () => Effect.succeed(null),
        onSome: handle => handle.inspect ?? Effect.succeed(null),
      })
      latestSnap = snapshot
      return captureInstances(inspection, snapshot, yield* kept.events, yield* Clock.currentTimeMillis)
    })
    const refreshSnapshot = () => ask(refresh)
    const update = (change: Effect.Effect<unknown>) =>
      ask((handle) => Effect.andThen(change, refresh(handle)))

    const panel = yield* Panel.mount(document, {
      invalidate: (key) => ask((handle) => Effect.andThen(handle.invalidate([key]), refresh(handle))),
      simulateInvalidate: key => ask(handle => Option.match(Option.fromUndefinedOr(handle.simulateInvalidate?.([key])), {
        onNone: () => Effect.void,
        onSome: simulation => Effect.map(simulation, panel.impacted),
      })),
      navigate: (href) => ask((handle) => handle.navigate(href)),
      back: () => ask((handle) => handle.back ?? Effect.void),
      forward: () => ask((handle) => handle.forward ?? Effect.void),
      reload: () => ask((handle) => handle.reload),
      travel,
      resume,
      diffAt: (fromSeq, toSeq) =>
        Option.match(MutableRef.get(attached), {
          onNone: () => [],
          onSome: (handle) => handle.diffAt?.(fromSeq, toSeq) ?? [],
        }),
      vitestTest,
      refreshSnapshot,
      requestInstances: () => void run(Effect.map(getInstances, snapshot => panel.setInstances?.(snapshot))),
      revealInstance,
      highlightAncestor: request => Bool.match(claimed, { onFalse: () => highlightAncestor(request), onTrue: constVoid }),
      setChaosRule: (rule) => update(chaos.setRule(rule)),
      removeChaosRule: (id) => update(chaos.removeRule(id)),
      clearChaosRules: () => update(chaos.clearRules),
      releaseHeld: (id) => update(chaos.release(id)),
      releaseAllHeld: () => update(chaos.releaseAll),
      popout: Option.getOrUndefined(Option.map(channel, channelName => () => {
        openPopoutWindow(document, {
          channelName,
          initialTabId: tabId,
          url: Option.getOrUndefined(Option.as(Option.fromUndefinedOr(options.bridge), `${BRIDGE_PATHS.devtools}/popout`)),
        })
      })),
      dockBack: () => {
        for (const tab of Option.toArray(Option.fromUndefinedOr(appTab))) void run(tab.dockBack)
      },
      togglePick: active => Bool.match(active, { onTrue: startPick, onFalse: stopPick }),
      toggleXray: active => Bool.match(active, { onTrue: startXray, onFalse: stopXray }),
      setComponentProps,
      resetComponentProps,
      setComponentFollow,
      remountRef,
      overrideRegionState,
      setTemplateData,
      resetTemplateData,
      overrideScreenState,
    }, options)
    // The overlay on the page keeps clear of the drawer the panel reports.
    const highlight = yield* Highlight.make(document, (handleId, status) => {
      Bool.match(claimed, {
        onTrue: () => void run(appTab?.sendVisibility(handleId, status) ?? Effect.void),
        onFalse: () => panel.setHighlightStatus?.(handleId, status),
      })
    }, panel.drawer)

    for (const channelName of Option.toArray(channel)) {
      const portOpt = yield* Channel.openBroadcast(channelName, view ?? undefined)
      for (const port of Option.toArray(portOpt)) {
        const getSummary = (): Effect.Effect<ChannelProtocol.TabSummary> =>
          Effect.gen(function*() {
            const now = yield* Clock.currentTimeMillis
            const held = yield* chaos.held
            return {
              tabId,
              title: document.title || "Router",
              href: (document.location?.pathname ?? "/") + (document.location?.search ?? ""),
              origin: document.location?.origin ?? "",
              focused: document.hasFocus?.() ?? true,
              failures: failureCount,
              heldCount: held.length,
              eventCount,
              lastSeen: now,
              inspectionTools: yield* inspectionTools,
              redact: toRules(options.redact ?? []),
            }
          })
        const tab = yield* Channel.attachAppTab(port, {
          tabId,
          getSummary,
          getEvents: () => kept.events,
          getInstances,
          revealInstance,
          highlightAncestor,
          getHandle: () => MutableRef.get(attached),
          travel,
          resume,
          startPick,
          stopPick,
          startXray,
          stopXray,
          setComponentProps,
          resetComponentProps,
          setComponentFollow,
          remountRef,
          overrideRegionState,
          setTemplateData,
          resetTemplateData,
          overrideScreenState,
          onCommandSnapshot: mirrorSnapshot,
          onClaimedChange: active => Bool.match(active !== claimed, {
            onTrue: () => {
              claimed = active
              clearHighlight()
              // A picker is modal in the app. Never leave it intercepting clicks
              // after its inspector window has gone away.
              Bool.match(!active && Option.isSome(FiberHandle.getUnsafe(pickerHandle)), {
                onTrue: stopPick, onFalse: constVoid,
              })
              panel.setPicked?.(null)
              panel.setClaimed?.(active)
            },
            onFalse: constVoid,
          }),
        })
        appTab = tab
        for (const window of Option.toArray(Option.fromNullOr(view))) {
          yield* Effect.acquireRelease(
            Effect.sync(() => {
              const announce = () => { void run(tab.announce) }
              const onHide = () => { void run(port.send({ _tag: "Bye", tabId })) }
              window.addEventListener("focus", announce)
              window.addEventListener("blur", announce)
              window.addEventListener("pagehide", onHide)
              return { announce, onHide }
            }),
            ({ announce, onHide }) =>
              Effect.sync(() => {
                window.removeEventListener("focus", announce)
                window.removeEventListener("blur", announce)
                window.removeEventListener("pagehide", onHide)
              }),
          )
        }
      }
    }

    const bridge = yield* Option.match(Option.fromUndefinedOr(options.bridge), {
      onNone: () => Effect.succeed(undefined),
      onSome: hot => Effect.acquireRelease(
        Effect.sync(() => Bridge.attach(hot, ask, { travel, resume }, inspection, { tabId, refresh, document })),
        connection => Effect.sync(() => connection.dispose()),
      ),
    })

    const publishToTab = Option.match(Option.fromUndefinedOr(appTab), {
      onNone: () => () => Effect.void,
      onSome: tab => (event: Journal.RouterEvent) => Effect.andThen(
        tab.sendEvent(event),
        Effect.when(tab.announce, Effect.succeed(event._tag === "NavigationEnded")),
      ),
    })
    yield* Effect.forkScoped(Stream.runForEach(kept.stream, event => {
      eventCount++
      latestEvents.push(event)
      Bool.match(latestEvents.length > 5_000, { onTrue: () => latestEvents.shift(), onFalse: constVoid })
      failureCount += Number(
        (event._tag === "NavigationEnded" && event.outcome === "failed") ||
        (event._tag === "LoaderEnded" && event.outcome === "failure") ||
        (event._tag === "ActionRun" && event.status === "error"),
      )
      panel.event(event)
      bridge?.sendEvent(event)
      Bool.match(bridge !== undefined && mirrored.has(event._tag), {
        onTrue: refreshSnapshot, onFalse: constVoid,
      })
      return publishToTab(event)
    }))

    const root = Option.flatMap(Option.fromUndefinedOr(options.root), (selector) => Option.fromNullOr(document.querySelector(selector)))
    yield* Effect.forEach(Option.toArray(root), (element) => Changes.watch(element, panel.changed))
    // Sanitize before retention, live delivery, MCP and pop-out history.
    const sinks = Journal.fanout({ enabled: true, record: event => kept.record(withoutActionFields(event)) },
      ...Option.toArray(Option.fromUndefinedOr(options.also)))
    const journal: Journal.RouterJournal = { enabled: sinks.enabled, record: sinks.record, actionTimings: options.actionTimings === true }
    const inspector: Inspector.RouterInspector = {
      enabled: true,
      measurements: Inspector.measurements,
      attach: (handle) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            MutableRef.set(attached, Option.some(handle))
            refreshSnapshot()
          }),
          () => Effect.sync(() => MutableRef.update(attached, Option.filter((held) => held !== handle))),
        ),
      attachPainter: (given) =>
        Effect.acquireRelease(
          Effect.sync(() => MutableRef.set(painter, Option.some(given))),
          () => Effect.sync(() => MutableRef.update(painter, Option.filter((held) => held !== given))),
        ),
    }
    return Context.make(Journal.RouterJournal, journal).pipe(
      Context.merge(ScreenOverrides.context(inspection)),
      Context.add(Inspector.RouterInspector, inspector),
      Context.add(Inspector.RouterChaos, chaos),
    )
  })).pipe(Layer.merge(Transport.layer))
