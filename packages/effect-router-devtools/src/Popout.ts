import { Boolean as Bool, Clock, Effect, Fiber, Option, String as Str } from "effect"
import { constVoid } from "effect/Function"
import type { Scope } from "effect"
import { Inspector, Replay } from "effect-router"
import * as ChannelProtocol from "./ChannelProtocol"
import type { Journal } from "effect-router"
import * as Channel from "./Channel"
import * as Panel from "./Panel"
import { popoutFeed } from "./PopoutFeed"

export interface PopoutOptions {
  readonly channelName?: string | undefined
  readonly initialTabId?: string | undefined
  readonly followFocused?: boolean | undefined
  readonly url?: string | undefined
  readonly onClose?: (() => void) | undefined
}

/**
 * Mounts the full-window declarative `effect-router-ui` pop-out DevTools connected to
 * all same-origin app tabs over the BroadcastChannel API.
 */
export const mountPopout = (
  document: Document,
  options: PopoutOptions = {},
): Effect.Effect<void, never, Scope.Scope> =>
  Effect.gen(function*() {
    const view = document.defaultView
    const portOpt = yield* Channel.openBroadcast(options.channelName ?? ChannelProtocol.DEFAULT_CHANNEL_NAME, view ?? undefined)
    for (const port of Option.toArray(portOpt)) yield* connectPanel(document, options, port)
  })

type Controller = Effect.Success<ReturnType<typeof Channel.attachPopout>>

const connectPanel = Effect.fnUntraced(function*(document: Document, options: PopoutOptions, port: Channel.ChannelPort) {
  const popoutId = `popout-${yield* Clock.currentTimeMillis}-${Math.random().toString(36).slice(2, 6)}`

  let keptEvents: Array<Journal.RouterEvent> = []
  const diffCache = new Map<string, ReadonlyArray<Inspector.StateDiffEntry>>()
  let controller: Controller | undefined
  const runCmd = (effect: Effect.Effect<void> | undefined) =>
    Option.match(Option.fromUndefinedOr(effect), {
      onNone: constVoid,
      onSome: command => void Effect.runPromise(command),
    })
  const send = (command: Parameters<Controller["sendCommand"]>[0]) => runCmd(controller?.sendCommand(command))

  const buildRecording = (): Replay.Recording => ({
    start: keptEvents.find(e => e._tag === "NavigationStarted")?.href ?? "/",
    events: keptEvents,
  })

  const panel = yield* Panel.mount(document, {
    invalidate: key => send({ _tag: "Invalidate", keys: [key] }),
    simulateInvalidate: key => runCmd(controller?.requestSimulate([key])),
    navigate: href => send({ _tag: "Navigate", href }),
    back: () => send({ _tag: "Back" }),
    forward: () => send({ _tag: "Forward" }),
    reload: () => send({ _tag: "Reload" }),
    travel: seq => {
      send({ _tag: "Travel", seq })
      runCmd(controller?.requestDiff(Math.max(0, seq - 1), seq))
    },
    resume: () => send({ _tag: "Resume" }),
    diffAt: (fromSeq, toSeq) => diffCache.get(`${fromSeq}:${toSeq}`) ?? [],
    vitestTest: (use) => use(Replay.toVitest(buildRecording())),
    requestInstances: () => runCmd(controller?.requestInstances),
    revealInstance: id => runCmd(controller?.revealInstance(id)),
    highlightAncestor: request => runCmd(controller?.highlightAncestor(request)),
    refreshSnapshot: () => send({ _tag: "RequestSnapshot" }),
    setChaosRule: rule => send({ _tag: "SetChaosRule", rule }),
    removeChaosRule: id => send({ _tag: "RemoveChaosRule", id }),
    clearChaosRules: () => send({ _tag: "ClearChaosRules" }),
    releaseHeld: id => send({ _tag: "ReleaseHeld", id }),
    releaseAllHeld: () => send({ _tag: "ReleaseAllHeld" }),
    selectTab: tabId => runCmd(controller?.selectTab(tabId)),
    setFollowFocused: follow => controller?.setFollowFocused(follow),
    dockBack: () => {
      runCmd(controller?.release)
      options.onClose?.()
    },
    togglePick: active => Bool.match(active, {
      onTrue: () => send({ _tag: "StartPick" }),
      onFalse: () => send({ _tag: "StopPick" }),
    }),
    toggleXray: active => Bool.match(active, {
      onTrue: () => send({ _tag: "StartXray" }),
      onFalse: () => send({ _tag: "StopXray" }),
    }),
    setComponentProps: (handleId, props) => send({ _tag: "SetComponentProps", handleId, props }),
    resetComponentProps: handleId => send({ _tag: "ResetComponentProps", handleId }),
    setComponentFollow: (handleId, name, value) => send({ _tag: "SetComponentFollow", handleId, name, value }),
    remountRef: handleId => send({ _tag: "RemountRef", handleId }),
    overrideRegionState: (handleId, mode) => send({ _tag: "OverrideRegionState", handleId, mode }),
    setTemplateData: (handleId, data) => send({ _tag: "SetTemplateData", handleId, data }),
    resetTemplateData: handleId => send({ _tag: "ResetTemplateData", handleId }),
    overrideScreenState: (handleId, mode) => send({ _tag: "OverrideScreenState", handleId, mode }),
  }, { mode: "popout", open: true, standalone: true })

  const feed = yield* popoutFeed(panel, options.initialTabId)
  let selected = options.initialTabId
  controller = yield* Channel.attachPopout(port, {
    onTabsChanged: (tabs, selectedTabId, connected, lastSeen) => {
      Bool.match(!connected || selectedTabId !== selected, {
        onTrue: () => panel.setPicked?.(null),
        onFalse: constVoid,
      })
      Bool.match(selectedTabId === selected, {
        onTrue: constVoid,
        onFalse: () => {
          keptEvents = []
          diffCache.clear()
          selected = selectedTabId
        },
      })
      feed.onTabsChanged(tabs, selectedTabId, connected, lastSeen)
    },
    onHistory: (events, snapshot) => {
      keptEvents = events.slice(-5_000)
      feed.onHistory(events, snapshot)
    },
    onEvent: (event) => {
      keptEvents.push(event)
      keptEvents.splice(0, Math.max(0, keptEvents.length - 5_000))
      feed.onEvent(event)
    },
    onSnapshot: feed.onSnapshot,
    onDiff: (fromSeq, toSeq, diffs) => {
      diffCache.set(`${fromSeq}:${toSeq}`, diffs)
      panel.refreshDiff?.()
    },
    onImpacted: (keys) => {
      panel.impacted(keys)
    },
    onInstances: snapshot => panel.setInstances?.(snapshot),
    onVisibility: (handleId, status) => panel.setHighlightStatus?.(handleId, status),
    onPicked: (info) => {
      panel.setPicked?.(info)
    },
    onDockBack: () => {
      options.onClose?.()
    },
  }, {
    popoutId,
    initialTabId: options.initialTabId,
    followFocused: options.followFocused,
  })
  // A navigation may skip beforeunload. Post the release synchronously before
  // the browser freezes the document, then reclaim on a back/forward restore.
  const session = controller
  for (const view of Option.toArray(Option.fromNullOr(document.defaultView))) {
    const onHide = () => Effect.runSync(session.release)
    const onShow = (event: PageTransitionEvent) => {
      for (const tab of Option.toArray(Option.filter(Option.fromUndefinedOr(session.getSelectedTabId()), () => event.persisted))) {
        runCmd(session.selectTab(tab))
      }
    }
    view.addEventListener("pagehide", onHide)
    view.addEventListener("pageshow", onShow)
    yield* Effect.addFinalizer(() => Effect.sync(() => {
      view.removeEventListener("pagehide", onHide)
      view.removeEventListener("pageshow", onShow)
    }))
  }
})

const paintDarkShell = (doc: Document, title: string) => {
  doc.title = title
  doc.documentElement.style.cssText = "margin:0;padding:0;height:100%;background:#0E0F12;color-scheme:dark;overflow:hidden;"
  doc.body.style.cssText = "margin:0;padding:0;height:100%;background:#0E0F12;color:#E8E9ED;overflow:hidden;"
}

const mountWindow = (popup: Window, title: string, options: Omit<PopoutOptions, "onClose">) => {
  paintDarkShell(popup.document, title)
  popup.document.body.replaceChildren()

  const fiber = Effect.runFork(
    Effect.scoped(
      Effect.andThen(
        mountPopout(popup.document, {
          ...options,
          onClose: () => popup.close(),
        }),
        Effect.never,
      ),
    ),
  )
  popup.addEventListener("beforeunload", () => {
    void Effect.runPromise(Fiber.interrupt(fiber))
  }, { once: true })
  return popup
}

export const openPopoutWindow = (
  openerDocument: Document,
  options: Omit<PopoutOptions, "onClose"> = {},
): Window | null => Option.getOrNull(Option.flatMap(Option.fromNullOr(openerDocument.defaultView), opener => {
  const title = `Router devtools · ${openerDocument.title || "effect-router"}`
  const target = Option.map(Option.filter(Option.fromUndefinedOr(options.url), Str.isNonEmpty), url => {
    const target = new URL(url, openerDocument.location.href)
    for (const [key, value] of Object.entries({ channel: options.channelName, tab: options.initialTabId })) {
      for (const param of Option.toArray(Option.filter(Option.fromUndefinedOr(value), Str.isNonEmpty))) {
        target.searchParams.set(key, param)
      }
    }
    return target
  })
  const opened = opener.open("", "effect-router-devtools", "width=1280,height=820,resizable=yes")
  return Option.map(Option.fromNullOr(opened), popup => Option.match(target, {
    onNone: () => mountWindow(popup, title, options),
    onSome: url => {
      // A reused cross-origin window may reject styling before navigation.
      Option.liftThrowable(() => paintDarkShell(popup.document, title))()
      popup.location.replace(url.href)
      return popup
    },
  }))
}))
