/**
 * The pop-out DevTools window: a full-window panel that inspects the app tabs of its
 * origin over a `BroadcastChannel`.
 *
 * @since 0.1.0
 * @category DevTools
 */

import { Clock, Deferred, Effect, Exit, Fiber, Option, String as Str } from "effect"
import type { Scope } from "effect"
import { Inspector, Replay } from "@adeptus/core"
import * as ChannelProtocol from "./ChannelProtocol"
import type { Journal } from "@adeptus/core"
import * as Channel from "./Channel"
import * as Panel from "./Panel"
import { popoutFeed } from "./PopoutFeed"

/**
 * How a pop-out connects: the channel it listens on, the tab it inspects first, and
 * what closes it.
 *
 * @since 0.1.0
 * @category DevTools
 */
export interface PopoutOptions {
  /** The `BroadcastChannel` name, `ChannelProtocol.DEFAULT_CHANNEL_NAME` by default. */
  readonly channelName?: string | undefined
  /** The app tab to inspect first. */
  readonly initialTabId?: string | undefined
  /** Whether to switch to whichever app tab has focus. Off by default. */
  readonly followFocused?: boolean | undefined
  /** The page to open in the window, such as the bridge's pop-out page. Without one,
   * `openPopoutWindow` mounts the pop-out into a blank window from the opener. */
  readonly url?: string | undefined
  /** Called when the panel docks back or an app tab asks it to. */
  readonly onClose?: (() => void) | undefined
}

/**
 * Mounts the full-window declarative `@adeptus/ui` pop-out DevTools connected to
 * all same-origin app tabs over the BroadcastChannel API.
 *
 * Does nothing when the window has no `BroadcastChannel`. The panel lives until the
 * scope closes.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const mountPopout = (document: Document, options: PopoutOptions = {}): Effect.Effect<void, never, Scope.Scope> =>
  Effect.gen(function* () {
    const view = document.defaultView
    const portOpt = yield* Channel.openBroadcast(
      options.channelName ?? ChannelProtocol.DEFAULT_CHANNEL_NAME,
      view ?? undefined,
    )
    if (Option.isSome(portOpt)) yield* connectPanel(document, options, portOpt.value)
  })

type Controller = Effect.Success<ReturnType<typeof Channel.attachPopout>>

const connectPanel = Effect.fnUntraced(function* (
  document: Document,
  options: PopoutOptions,
  port: Channel.ChannelPort,
) {
  const popoutId = `popout-${yield* Clock.currentTimeMillis}-${Math.random().toString(36).slice(2, 6)}`

  let keptEvents: Array<Journal.RouterEvent> = []
  const diffCache = new Map<string, ReadonlyArray<Inspector.StateDiffEntry>>()
  let controller: Controller | undefined
  const runCmd = (effect: Effect.Effect<void> | undefined) => {
    if (effect !== undefined) void Effect.runPromise(effect)
  }
  const send = (command: Parameters<Controller["sendCommand"]>[0]) => runCmd(controller?.sendCommand(command))

  const buildRecording = (): Replay.Recording => ({
    start: keptEvents.find((e) => e._tag === "NavigationStarted")?.href ?? "/",
    events: keptEvents,
  })

  const panel = yield* Panel.mount(
    document,
    {
      runId: undefined,
      command: (command) => {
        send(command)
        // The state diff of a step back in time arrives after the step.
        if (command._tag === "Travel") runCmd(controller?.requestDiff(Math.max(0, command.seq - 1), command.seq))
      },
      simulateInvalidate: (key) => runCmd(controller?.requestSimulate([key])),
      diffAt: (fromSeq, toSeq) => diffCache.get(`${fromSeq}:${toSeq}`) ?? [],
      vitestTest: (use) => use(Replay.toVitest(buildRecording())),
      requestInstances: () => runCmd(controller?.requestInstances),
      revealInstance: (id) => runCmd(controller?.revealInstance(id)),
      highlightAncestor: (request) => runCmd(controller?.highlightAncestor(request)),
      popout: Option.none(),
      selectTab: (tabId) => runCmd(controller?.selectTab(tabId)),
      setFollowFocused: (follow) => runCmd(controller?.setFollowFocused(follow)),
      dockBack: () => {
        runCmd(controller?.release)
        options.onClose?.()
      },
    },
    { mode: "popout", open: true, standalone: true },
  )

  const feed = yield* popoutFeed(panel, options.initialTabId)
  let selected = options.initialTabId
  controller = yield* Channel.attachPopout(
    port,
    {
      onTabsChanged: (tabs, selectedTabId, connected, lastSeen) => {
        if (!connected || selectedTabId !== selected) panel.setPicked(null)
        if (selectedTabId !== selected) {
          keptEvents = []
          diffCache.clear()
          selected = selectedTabId
        }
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
        panel.refreshDiff()
      },
      onImpacted: (keys) => {
        panel.impacted(keys)
      },
      onInstances: (snapshot) => panel.setInstances(snapshot),
      onVisibility: (handleId, status) => panel.setHighlightStatus(handleId, status),
      onPicked: (info) => {
        panel.setPicked(info)
      },
      onDockBack: () => {
        options.onClose?.()
      },
    },
    {
      popoutId,
      initialTabId: options.initialTabId,
      followFocused: options.followFocused,
    },
  )
  // A navigation may skip beforeunload. Post the release synchronously before
  // the browser freezes the document, then reclaim on a back/forward restore.
  const session = controller
  const view = document.defaultView
  if (view !== null) {
    const onHide = () => Effect.runSync(session.release)
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted)
        runCmd(
          Effect.flatMap(session.selectedTabId, Option.match({ onNone: () => Effect.void, onSome: session.selectTab })),
        )
    }
    view.addEventListener("pagehide", onHide)
    view.addEventListener("pageshow", onShow)
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        view.removeEventListener("pagehide", onHide)
        view.removeEventListener("pageshow", onShow)
      }),
    )
  }
})

const paintDarkShell = (doc: Document, title: string) => {
  doc.title = title
  doc.documentElement.style.cssText =
    "margin:0;padding:0;height:100%;background:#0E0F12;color-scheme:dark;overflow:hidden;"
  doc.body.style.cssText = "margin:0;padding:0;height:100%;background:#0E0F12;color:#E8E9ED;overflow:hidden;"
}

/** The mount each blank pop-out window shows, which a later open ends before mounting again. */
const windowMounts = new WeakMap<Window, Fiber.Fiber<void>>()

const mountWindow = (popup: Window, title: string, options: Omit<PopoutOptions, "onClose">) => {
  // `window.open` hands back the window already open under the pop-out's name. Its
  // mount still holds a keyboard listener, a claim on the channel and the tab's
  // commands: end it before the window shows the new one.
  const previous = Option.fromUndefinedOr(windowMounts.get(popup))
  const fiber = Effect.runFork(
    Effect.scoped(
      Effect.gen(function* () {
        if (Option.isSome(previous)) yield* Fiber.interrupt(previous.value)
        paintDarkShell(popup.document, title)
        popup.document.body.replaceChildren()
        const unloaded = yield* Deferred.make<void>()
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            const onUnload = () => Deferred.doneUnsafe(unloaded, Exit.void)
            popup.addEventListener("beforeunload", onUnload, { once: true })
            return onUnload
          }),
          (onUnload) => Effect.sync(() => popup.removeEventListener("beforeunload", onUnload)),
        )
        yield* mountPopout(popup.document, { ...options, onClose: () => popup.close() })
        yield* Deferred.await(unloaded)
      }),
    ),
  )
  windowMounts.set(popup, fiber)
  return popup
}

/**
 * Opens the pop-out DevTools window from an app's document, or reuses the one already
 * open, and returns it; `null` when the document has no window or the browser blocks
 * the new one.
 *
 * With `url`, the window loads that page, with the channel and tab in its query.
 * Without it, the pop-out is mounted into the blank window and unmounted when the
 * window unloads.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const openPopoutWindow = (
  openerDocument: Document,
  options: Omit<PopoutOptions, "onClose"> = {},
): Window | null =>
  Option.getOrNull(
    Option.flatMap(Option.fromNullOr(openerDocument.defaultView), (opener) => {
      const title = `Router devtools · ${openerDocument.title || "adeptus"}`
      const target = Option.map(Option.filter(Option.fromUndefinedOr(options.url), Str.isNonEmpty), (url) => {
        const target = new URL(url, openerDocument.location.href)
        for (const [key, value] of Object.entries({ channel: options.channelName, tab: options.initialTabId })) {
          if (value !== undefined && Str.isNonEmpty(value)) target.searchParams.set(key, value)
        }
        return target
      })
      const opened = opener.open("", "adeptus-devtools", "width=1280,height=820,resizable=yes")
      return Option.map(Option.fromNullOr(opened), (popup) =>
        Option.match(target, {
          onNone: () => mountWindow(popup, title, options),
          onSome: (url) => {
            // A reused cross-origin window may reject styling before navigation.
            Option.liftThrowable(() => paintDarkShell(popup.document, title))()
            popup.location.replace(url.href)
            return popup
          },
        }),
      )
    }),
  )
