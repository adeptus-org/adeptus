import { Clock, Context, Effect, FiberHandle, FiberSet, Layer, MutableRef, Option, Schema, Semaphore, Stream } from "effect"
import { Inspector, Journal, Replay } from "effect-router"
import { Bridge, Changes, Channel, Picker, XrayOverlay } from "effect-router/devtools"
import { Inspect } from "effect-router/renderer/template"
import { Dom } from "effect-router/web"
import * as Panel from "./Panel"
import { openPopoutWindow } from "./Popout"

export interface DevtoolsOptions extends Panel.PanelOptions {
  readonly root?: string | undefined
  readonly also?: Journal.RouterJournal | undefined
  readonly bridge?: Bridge.ViteHotLike | undefined
  readonly channel?: string | false | undefined
}

/**
 * Effect-native DevTools layer built declaratively with `effect-router/template` and
 * `effect-router-ui`. Provides `RouterJournal`, `RouterInspector`, and `RouterChaos`.
 */
export const layer = (options: DevtoolsOptions = {}): Layer.Layer<never, never, Dom> =>
  Layer.effectContext(Effect.gen(function*() {
    const { document } = yield* Dom
    const view = document.defaultView
    yield* Effect.acquireRelease(Effect.sync(Inspect.enableInspection), (release) => Effect.sync(release))
    const run = yield* FiberSet.makeRuntime<never>()
    const chaos = yield* Inspector.makeChaos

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

    const kept = yield* Journal.make({ size: options.size ?? 5_000 })
    const encodeRecording = Schema.encodeEffect(Schema.toCodecJson(Replay.Recording))
    const buildRecording = Effect.gen(function*() {
      const events = yield* kept.events
      const first = events.find((event) => event._tag === "NavigationStarted")
      const start = first?._tag === "NavigationStarted" ? first.href : document.location.pathname
      return { start, events } satisfies Replay.Recording
    })
    const recording = (use: (json: string) => void) =>
      void run(Effect.gen(function*() {
        const rec = yield* buildRecording
        const encoded = yield* Effect.orDie(encodeRecording(rec))
        use(JSON.stringify(encoded, null, 2))
      }))
    const vitestTest = (use: (code: string) => void) =>
      void run(Effect.map(buildRecording, (rec) => use(Replay.toVitest(rec))))

    const channelName = options.channel === false ? undefined : (options.channel ?? Inspector.DEFAULT_CHANNEL_NAME)
    let appTab: Effect.Success<ReturnType<typeof Channel.attachAppTab>> | undefined
    let failureCount = 0
    let eventCount = 0
    let latestSnap: Inspector.RouterInspectionSnapshot | null = null
    const latestEvents: Array<Journal.RouterEvent> = []
    let lastPickedRoot: Element | null = null
    let lastPickedElement: Element | null = null
    let lastPickedInfo: Inspector.PickedElementInfo | null = null
    const pickerHandle = yield* FiberHandle.make<never>()
    const xrayHandle = yield* FiberHandle.make<never>()
    const stopXray = () => {
      void run(FiberHandle.clear(xrayHandle))
    }
    const startXray = () => {
      void run(
        FiberHandle.run(
          xrayHandle,
          Effect.scoped(Effect.andThen(XrayOverlay.start({ document, onClose: stopXray }), Effect.never)),
        ),
      )
    }

    const pushPicked = (info: Inspector.PickedElementInfo) => {
      lastPickedInfo = info
      panel.setPicked?.(info)
      if (appTab) void run(appTab.sendPicked(info))
    }

    const emitPickedRefresh = (fallbackElement?: Element) => {
      const rootEl = lastPickedRoot
      if (!rootEl) return
      const target = lastPickedElement && rootEl.contains(lastPickedElement)
        ? lastPickedElement
        : fallbackElement && rootEl.contains(fallbackElement)
        ? fallbackElement
        : null
      if (!target) return
      const refreshed = Picker.resolveElement(rootEl, target, latestSnap, latestEvents)
      if (!refreshed) return
      pushPicked(refreshed)
    }

    const setComponentProps = (handleId: string, nextProps: unknown) => {
      Option.match(Inspect.getComponentById(handleId), {
        onNone: () => {},
        onSome: (cmp) => { cmp.setProps(nextProps); cmp.redraw(); emitPickedRefresh() },
      })
    }
    const resetComponentProps = (handleId: string) => {
      Option.match(Inspect.getComponentById(handleId), {
        onNone: () => {},
        onSome: (cmp) => { cmp.resetProps(); cmp.redraw(); emitPickedRefresh() },
      })
    }
    const setComponentFollow = (handleId: string, name: string, value: unknown) => {
      Option.match(Inspect.getComponentById(handleId), {
        onNone: () => {},
        onSome: (cmp) => {
          void run(Effect.andThen(cmp.setFollow(name, value), Effect.andThen(Effect.yieldNow, Effect.sync(emitPickedRefresh))))
        },
      })
    }
    const remountRef = (handleId: string) => {
      Option.match(Inspect.getRefById(handleId), {
        onNone: () => {},
        onSome: (r) => { r.remount(); emitPickedRefresh() },
      })
    }
    const overrideRegionState = (handleId: string, mode: Inspect.RegionOverrideMode) => {
      Option.match(Inspect.getRegionById(handleId), {
        onNone: () => {},
        onSome: (reg) => { reg.setOverride(mode); emitPickedRefresh(reg.element) },
      })
    }
    const setTemplateData = (handleId: string, nextData: unknown) => {
      Option.match(Inspect.getTemplateById(handleId), {
        onNone: () => {},
        onSome: (tpl) => { tpl.setData(nextData); tpl.redraw(); emitPickedRefresh() },
      })
    }
    const resetTemplateData = (handleId: string) => {
      Option.match(Inspect.getTemplateById(handleId), {
        onNone: () => {},
        onSome: (tpl) => { tpl.resetData(); tpl.redraw(); emitPickedRefresh() },
      })
    }
    const overrideScreenState = (handleId: string, mode: Inspect.RegionOverrideMode) => {
      Option.match(Inspect.getScreenById(handleId), {
        onNone: () => {},
        onSome: (scr) => {
          scr.setOverride(mode)
          const updatedScreen = {
            handleId: scr.id,
            routeId: scr.getRouteId(),
            realScreen: scr.getRealScreen(),
            override: scr.getOverride(),
          }
          if (mode !== "live") {
            if (lastPickedInfo) pushPicked({ ...lastPickedInfo, screen: updatedScreen })
            return
          }
          const rootEl = lastPickedRoot
          if (!rootEl) return
          const routeId = scr.getRouteId()
          const fallbackTarget = lastPickedElement && rootEl.contains(lastPickedElement) ? lastPickedElement : rootEl
          const reanchored = routeId !== null
            ? Option.match(Inspect.findTemplateByRouteId(routeId), {
              onNone: () => fallbackTarget,
              onSome: (tpl) => { lastPickedElement = tpl.element; return tpl.element },
            })
            : fallbackTarget
          const refreshed = Picker.resolveElement(rootEl, reanchored, latestSnap, latestEvents)
          if (refreshed) pushPicked(refreshed)
          else if (lastPickedInfo) pushPicked({ ...lastPickedInfo, screen: updatedScreen })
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
              Effect.sync(() => { latestSnap = snap; panel.snapshot(snap) }),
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
      dockBack: () => { if (appTab) void run(appTab.dockBack) },
      togglePick: (active) => { if (active) startPick(); else stopPick() },
      toggleXray: (active) => { if (active) startXray(); else stopXray() },
      setComponentProps,
      resetComponentProps,
      setComponentFollow,
      remountRef,
      overrideRegionState,
      setTemplateData,
      resetTemplateData,
      overrideScreenState,
    }, options)

    if (channelName !== undefined) {
      const portOpt = yield* Channel.openBroadcast(channelName, view ?? undefined)
      if (Option.isSome(portOpt)) {
        const getSummary = (): Effect.Effect<Inspector.TabSummary> =>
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
    const journal = Journal.fanout(kept, ...Option.toArray(Option.fromUndefinedOr(options.also)))
    const inspector: Inspector.RouterInspector = {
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
    return Context.make(Journal.RouterJournal, journal).pipe(
      Context.add(Inspector.RouterInspector, inspector),
      Context.add(Inspector.RouterChaos, chaos),
    )
  }))
