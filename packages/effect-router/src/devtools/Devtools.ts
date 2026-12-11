import { Clock, Context, Effect, FiberHandle, FiberSet, Layer, MutableRef, Option, Schema, Semaphore, Stream } from "effect"
import { Dom } from "../dom/Dom"
import { fanout, make as makeJournal, RouterJournal } from "../core/journal/Journal"
import { RouterInspector } from "../core/inspector/Inspector"
import type { RouterHandle, RouterPainter } from "../core/inspector/Inspector"
import { make as makeChaos, RouterChaos } from "../core/inspector/Chaos"
import { DEFAULT_CHANNEL_NAME } from "../core/inspector/ChannelProtocol"
import type { TabSummary } from "../core/inspector/ChannelProtocol"
import { Recording } from "../core/replay/Recording"
import { toVitest } from "../core/replay/Codegen"
import * as Bridge from "./Bridge"
import type { ViteHotLike } from "./Bridge"
import * as Channel from "./Channel"
import * as Changes from "./Changes"
import * as Panel from "./Panel"
import * as Picker from "./Picker"
import { openPopoutWindow } from "./Popout"
import { enableInspection, findTemplateByRouteId, getComponentById, getRefById, getRegionById, getScreenById, getTemplateById } from "../renderer/template/Inspect"
import type { RegionOverrideMode } from "../renderer/template/Inspect"

/**
 * The router's devtools in the page, a connector over the router's ports: the journal
 * every router made under it writes to (out), the inspector each hands its handle to
 * (in), the Chaos & Concurrency Lab controller, optional Vite dev bridge, and
 * same-origin BroadcastChannel pop-out / multi-tab sync.
 *
 * ```ts
 * WebRouter.layer(app, { root: "#view" }).pipe(
 *   Layer.provide(Devtools.layer({ root: "#view", bridge: import.meta.hot })),
 *   Layer.provideMerge(WebRouter.platform()),
 * )
 * ```
 */
export interface DevtoolsOptions extends Panel.PanelOptions {
  /** The router's root, whose changes are shown: none, no changes are shown. */
  readonly root?: string | undefined
  /** Another journal that hears the same events: a test's buffer, a socket. */
  readonly also?: RouterJournal | undefined
  /** Optional Vite `import.meta.hot` handle to connect the live CLI/agent dev bridge. */
  readonly bridge?: ViteHotLike | undefined
  /** BroadcastChannel name for pop-out & multi-tab sync (default: `"effect-router:devtools"`, or `false` to disable). */
  readonly channel?: string | false | undefined
}

export const layer = (options: DevtoolsOptions = {}): Layer.Layer<never, never, Dom> =>
  Layer.effectContext(Effect.gen(function*() {
    const { document } = yield* Dom
    const view = document.defaultView
    yield* Effect.acquireRelease(Effect.sync(enableInspection), (release) => Effect.sync(release))
    const run = yield* FiberSet.makeRuntime<never>()
    const chaos = yield* makeChaos
    // Persist tabId in sessionStorage so reloading the same browser tab keeps its identity
    // and pop-out windows reconnect automatically without losing the session.
    const tabId = (() => {
      const storageKey = "effect-router:devtools:tabId"
      try {
        const existing = view?.sessionStorage?.getItem(storageKey)
        if (existing) return existing
        const created = `tab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
        view?.sessionStorage?.setItem(storageKey, created)
        return created
      } catch {
        return `tab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
      }
    })()
    // The router the panel asks: the last one made, while it lasts.
    const attached = MutableRef.make(Option.none<RouterHandle>())
    const ask = (use: (handle: RouterHandle) => Effect.Effect<void>) =>
      Option.match(MutableRef.get(attached), { onNone: () => {}, onSome: (handle) => void run(use(handle)) })
    const painter = MutableRef.make(Option.none<RouterPainter>())
    // The past screen shown now, if one is: serialized with a Semaphore so the previous
    // past screen is completely unmounted before the next one paints.
    const shown = yield* FiberHandle.make<never>()
    const travelLock = yield* Semaphore.make(1)
    const resume = () => void run(travelLock.withPermits(1)(FiberHandle.clear(shown)))
    const travel = (seq: number) =>
      Option.match(MutableRef.get(painter), {
        onNone: () => {},
        onSome: (painter) =>
          void run(
            travelLock.withPermits(1)(
              Effect.andThen(
                FiberHandle.clear(shown),
                FiberHandle.run(shown, Effect.scoped(Effect.andThen(painter.paint(seq), Effect.never))),
              ),
            ),
          ),
      })
    const kept = yield* makeJournal({ size: options.size ?? 5_000 })
    const encodeRecording = Schema.encodeEffect(Schema.toCodecJson(Recording))
    const buildRecording = Effect.gen(function*() {
      const events = yield* kept.events
      const first = events.find((event) => event._tag === "NavigationStarted")
      const start = first?._tag === "NavigationStarted" ? first.href : document.location.pathname
      return { start, events } satisfies Recording
    })
    const recording = (use: (json: string) => void) =>
      void run(Effect.gen(function*() {
        const rec = yield* buildRecording
        const encoded = yield* Effect.orDie(encodeRecording(rec))
        use(JSON.stringify(encoded, null, 2))
      }))
    const vitestTest = (use: (code: string) => void) =>
      void run(Effect.map(buildRecording, (rec) => use(toVitest(rec))))

    const channelName = options.channel === false ? undefined : (options.channel ?? DEFAULT_CHANNEL_NAME)
    let appTab: Effect.Success<ReturnType<typeof Channel.attachAppTab>> | undefined
    let failureCount = 0
    let eventCount = 0
    let latestSnap: import("../core/inspector/Inspector").RouterInspectionSnapshot | null = null
    const latestEvents: Array<import("../core/journal/Event").RouterEvent> = []
    let lastPickedRoot: Element | null = null
    let lastPickedElement: Element | null = null
    let lastPickedInfo: import("../core/inspector/ChannelProtocol").PickedElementInfo | null = null
    const pickerHandle = yield* FiberHandle.make<never>()

    const pushPicked = (info: import("../core/inspector/ChannelProtocol").PickedElementInfo) => {
      lastPickedInfo = info
      panel.setPicked?.(info)
      if (appTab) void run(appTab.sendPicked(info))
    }

    const emitPickedRefresh = (fallbackElement?: Element) => {
      if (!lastPickedRoot) return
      const target = lastPickedElement && lastPickedRoot.contains(lastPickedElement)
        ? lastPickedElement
        : fallbackElement && lastPickedRoot.contains(fallbackElement)
        ? fallbackElement
        : null
      if (!target) return
      const refreshed = Picker.resolveElement(lastPickedRoot, target, latestSnap, latestEvents)
      if (!refreshed) return
      pushPicked(refreshed)
    }

    const setComponentProps = (handleId: string, nextProps: unknown) => {
      Option.match(getComponentById(handleId), {
        onNone: () => {},
        onSome: (cmp) => {
          cmp.setProps(nextProps)
          cmp.redraw()
          emitPickedRefresh()
        },
      })
    }

    const resetComponentProps = (handleId: string) => {
      Option.match(getComponentById(handleId), {
        onNone: () => {},
        onSome: (cmp) => {
          cmp.resetProps()
          cmp.redraw()
          emitPickedRefresh()
        },
      })
    }

    const setComponentFollow = (handleId: string, name: string, value: unknown) => {
      Option.match(getComponentById(handleId), {
        onNone: () => {},
        onSome: (cmp) => {
          void run(
            Effect.andThen(
              cmp.setFollow(name, value),
              Effect.andThen(Effect.yieldNow, Effect.sync(emitPickedRefresh)),
            ),
          )
        },
      })
    }

    const remountRef = (handleId: string) => {
      Option.match(getRefById(handleId), {
        onNone: () => {},
        onSome: (r) => {
          r.remount()
          emitPickedRefresh()
        },
      })
    }

    const overrideRegionState = (handleId: string, mode: RegionOverrideMode) => {
      Option.match(getRegionById(handleId), {
        onNone: () => {},
        onSome: (reg) => {
          reg.setOverride(mode)
          emitPickedRefresh(reg.element)
        },
      })
    }

    const setTemplateData = (handleId: string, nextData: unknown) => {
      Option.match(getTemplateById(handleId), {
        onNone: () => {},
        onSome: (tpl) => {
          tpl.setData(nextData)
          tpl.redraw()
          emitPickedRefresh()
        },
      })
    }

    const resetTemplateData = (handleId: string) => {
      Option.match(getTemplateById(handleId), {
        onNone: () => {},
        onSome: (tpl) => {
          tpl.resetData()
          tpl.redraw()
          emitPickedRefresh()
        },
      })
    }

    const overrideScreenState = (handleId: string, mode: RegionOverrideMode) => {
      Option.match(getScreenById(handleId), {
        onNone: () => {},
        onSome: (scr) => {
          scr.setOverride(mode)
          const updatedScreen = {
            handleId: scr.id,
            routeId: scr.getRouteId(),
            realScreen: scr.getRealScreen(),
            override: scr.getOverride(),
          }
          // While forced to Loading or Error, the Ready template tree is temporarily unmounted:
          // preserve the lastPickedInfo tree so the user keeps full context and can click "Live" to restore.
          if (mode !== "live") {
            if (lastPickedInfo) {
              pushPicked({ ...lastPickedInfo, screen: updatedScreen })
            }
            return
          }
          // Restored to Live: re-anchor to the freshly remounted template so handleIds stay valid for future edits!
          const rootEl = lastPickedRoot
          if (!rootEl) return
          const routeId = scr.getRouteId()
          const fallbackTarget = lastPickedElement && rootEl.contains(lastPickedElement) ? lastPickedElement : rootEl
          const reanchored = routeId !== null
            ? Option.match(findTemplateByRouteId(routeId), {
              onNone: () => fallbackTarget,
              onSome: (tpl) => {
                lastPickedElement = tpl.element
                return tpl.element
              },
            })
            : fallbackTarget
          const refreshed = Picker.resolveElement(rootEl, reanchored, latestSnap, latestEvents)
          if (refreshed) {
            pushPicked(refreshed)
          } else if (lastPickedInfo) {
            pushPicked({ ...lastPickedInfo, screen: updatedScreen })
          }
        },
      })
    }

    const stopPick = () => {
      panel.setPicking?.(false)
      void run(FiberHandle.clear(pickerHandle))
    }

    const startPick = () => {
      const targetRoot = Option.match(
        Option.flatMap(Option.fromUndefinedOr(options.root), (sel) => Option.fromNullOr(document.querySelector(sel))),
        { onNone: () => document.body, onSome: (el) => el },
      )
      panel.setPicking?.(true)
      refreshSnapshot()
      void run(
        FiberHandle.run(
          pickerHandle,
          Effect.scoped(
            Effect.andThen(
              Picker.start({
                document,
                root: targetRoot,
                getSnapshot: () => latestSnap,
                getEvents: () => latestEvents,
                onPick: (info, element) => {
                  lastPickedRoot = targetRoot
                  lastPickedElement = element
                  pushPicked(info)
                  void run(FiberHandle.clear(pickerHandle))
                },
                onCancel: stopPick,
              }),
              Effect.never,
            ),
          ),
        ),
      )
    }

    const refreshSnapshot = () =>
      ask((handle) =>
        handle.inspect === undefined
          ? Effect.void
          : Effect.flatMap(handle.inspect, (snap) =>
            Effect.andThen(
              Effect.sync(() => {
                latestSnap = snap
                panel.snapshot(snap)
              }),
              appTab ? appTab.sendSnapshot(snap) : Effect.void,
            )))

    const panel = yield* Panel.mount(document, {
      invalidate: (key) => ask((handle) => Effect.andThen(handle.invalidate([key]), handle.inspect ? Effect.map(handle.inspect, panel.snapshot) : Effect.void)),
      simulateInvalidate: (key) =>
        ask((handle) =>
          handle.simulateInvalidate === undefined
            ? Effect.void
            : Effect.map(handle.simulateInvalidate([key]), panel.impacted)),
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
      recording,
      vitestTest,
      refreshSnapshot,
      setChaosRule: (rule) => ask(() => Effect.andThen(chaos.setRule(rule), Effect.sync(refreshSnapshot))),
      removeChaosRule: (id) => ask(() => Effect.andThen(chaos.removeRule(id), Effect.sync(refreshSnapshot))),
      clearChaosRules: () => ask(() => Effect.andThen(chaos.clearRules, Effect.sync(refreshSnapshot))),
      releaseHeld: (id) => ask(() => Effect.andThen(chaos.release(id), Effect.sync(refreshSnapshot))),
      releaseAllHeld: () => ask(() => Effect.andThen(chaos.releaseAll, Effect.sync(refreshSnapshot))),
      popout: channelName !== undefined
        ? () => {
          openPopoutWindow(document, {
            channelName,
            initialTabId: tabId,
            ...(options.bridge !== undefined ? { url: "/__effect_router/devtools/popout" } : {}),
          })
        }
        : undefined,
      dockBack: () => {
        if (appTab) void run(appTab.dockBack)
      },
      togglePick: (active) => {
        if (active) startPick()
        else stopPick()
      },
      setComponentProps,
      resetComponentProps,
      setComponentFollow,
      remountRef,
      overrideRegionState,
      setTemplateData,
      resetTemplateData,
      overrideScreenState,
    }, options)

    // BroadcastChannel multi-tab & pop-out sync (same-origin, zero server config)
    if (channelName !== undefined) {
      const portOpt = yield* Channel.openBroadcast(channelName, view ?? undefined)
      if (Option.isSome(portOpt)) {
        const getSummary = (): Effect.Effect<TabSummary> =>
          Effect.gen(function*() {
            const now = yield* Clock.currentTimeMillis
            const held = yield* chaos.held
            return {
              tabId,
              title: document.title || "Router",
              href: (document.location?.pathname ?? "/") + (document.location?.search ?? ""),
              origin: document.location?.origin ?? "",
              focused: typeof document.hasFocus === "function" ? document.hasFocus() : true,
              failures: failureCount,
              heldCount: held.length,
              eventCount,
              lastSeen: now,
            }
          })
        appTab = yield* Channel.attachAppTab(portOpt.value, {
          tabId,
          getSummary,
          getEvents: () => kept.events,
          getHandle: () => MutableRef.get(attached),
          travel,
          resume,
          startPick,
          stopPick,
          setComponentProps,
          resetComponentProps,
          setComponentFollow,
          remountRef,
          overrideRegionState,
          setTemplateData,
          resetTemplateData,
          overrideScreenState,
          onClaimedChange: (claimed) => panel.setClaimed?.(claimed),
        })
        if (view) {
          yield* Effect.acquireRelease(
            Effect.sync(() => {
              const onFocus = () => { if (appTab) void run(appTab.announce) }
              const onBlur = () => { if (appTab) void run(appTab.announce) }
              const onHide = () => { void run(portOpt.value.send({ _tag: "Bye", tabId })) }
              view.addEventListener("focus", onFocus)
              view.addEventListener("blur", onBlur)
              view.addEventListener("pagehide", onHide)
              return { onFocus, onBlur, onHide }
            }),
            ({ onFocus, onBlur, onHide }) =>
              Effect.sync(() => {
                view.removeEventListener("focus", onFocus)
                view.removeEventListener("blur", onBlur)
                view.removeEventListener("pagehide", onHide)
              }),
          )
        }
      }
    }

    const bridge = options.bridge !== undefined
      ? yield* Effect.acquireRelease(
        Effect.sync(() => Bridge.attach(options.bridge!, ask, { travel, resume })),
        (b) => Effect.sync(() => b.dispose()),
      )
      : undefined

    // What the journal keeps reaches the panel first: none is lost however late it reads.
    yield* Effect.forkScoped(Stream.runForEach(kept.stream, (event) =>
      Effect.gen(function*() {
        eventCount++
        latestEvents.push(event)
        if (latestEvents.length > 5_000) latestEvents.splice(0, latestEvents.length - 5_000)
        if ((event._tag === "NavigationEnded" && event.outcome === "failed") ||
          (event._tag === "LoaderEnded" && event.outcome === "failure") ||
          (event._tag === "ActionRun" && event.status === "error")) {
          failureCount++
        }
        panel.event(event)
        bridge?.sendEvent(event)
        if (appTab) {
          yield* appTab.sendEvent(event)
          if (event._tag === "NavigationEnded") yield* appTab.announce
        }
      })))
    const root = Option.flatMap(Option.fromUndefinedOr(options.root), (selector) => Option.fromNullOr(document.querySelector(selector)))
    yield* Effect.forEach(Option.toArray(root), (element) => Changes.watch(element, panel.changed))
    const journal = fanout(kept, ...Option.toArray(Option.fromUndefinedOr(options.also)))
    const inspector: RouterInspector = {
      enabled: true,
      attach: (handle) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            MutableRef.set(attached, Option.some(handle))
            refreshSnapshot()
            bridge?.pushSnapshot()
          }),
          () => Effect.sync(() => MutableRef.update(attached, Option.filter((held) => held !== handle))),
        ),
      attachPainter: (given) =>
        Effect.acquireRelease(
          Effect.sync(() => MutableRef.set(painter, Option.some(given))),
          () => Effect.sync(() => MutableRef.update(painter, Option.filter((held) => held !== given))),
        ),
    }
    return Context.make(RouterJournal, journal).pipe(
      Context.add(RouterInspector, inspector),
      Context.add(RouterChaos, chaos),
    )
  }))
