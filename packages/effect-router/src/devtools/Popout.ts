import { Effect, Fiber, Option, Schema } from "effect"
import type { RouterEvent } from "../core/journal/Event"
import type { RouterInspectionSnapshot, StateDiffEntry } from "../core/inspector/Inspector"
import { DEFAULT_CHANNEL_NAME } from "../core/inspector/ChannelProtocol"
import type { TabSummary } from "../core/inspector/ChannelProtocol"
import { Recording } from "../core/replay/Recording"
import { toVitest } from "../core/replay/Codegen"
import * as Channel from "./Channel"
import * as Panel from "./Panel"

const encodeRecording = Schema.encodeSync(Schema.toCodecJson(Recording))

export interface PopoutOptions {
  /** BroadcastChannel name (default: `"effect-router:devtools"`). */
  readonly channelName?: string | undefined
  /** Tab ID to select initially when opened from an app tab. */
  readonly initialTabId?: string | undefined
  /** Follow whichever app tab currently has focus (default: false). */
  readonly followFocused?: boolean | undefined
  /** Optional standalone URL (e.g. `/__effect_router/devtools/popout`) so the pop-out
   * runs in its own JS realm and survives refreshes of the opener app tab. */
  readonly url?: string | undefined
  /** Callback invoked when the pop-out window should close (e.g. user clicked "Dock back"). */
  readonly onClose?: (() => void) | undefined
}

/**
 * Mounts a full-window pop-out DevTools instance connected to all same-origin app tabs
 * over the BroadcastChannel API. Can be called inside a `window.open(...)` popup or on
 * a dedicated route.
 */
export const mountPopout = (
  document: Document,
  options: PopoutOptions = {},
): Effect.Effect<void, never, import("effect").Scope.Scope> =>
  Effect.gen(function*() {
    const view = document.defaultView
    const portOpt = yield* Channel.openBroadcast(options.channelName ?? DEFAULT_CHANNEL_NAME, view ?? undefined)
    if (Option.isNone(portOpt)) return
    const port = portOpt.value
    const popoutId = `popout-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`

    let keptEvents: Array<RouterEvent> = []
    const diffCache = new Map<string, ReadonlyArray<StateDiffEntry>>()
    let controller: Effect.Success<ReturnType<typeof Channel.attachPopout>> | undefined

    const runCmd = (effect: Effect.Effect<void>) => {
      void Effect.runPromise(effect)
    }

    const buildRecording = (): Recording => {
      const first = keptEvents.find((e) => e._tag === "NavigationStarted")
      const start = first?._tag === "NavigationStarted" ? first.href : "/"
      return { start, events: keptEvents }
    }

    const panel = yield* Panel.mount(document, {
      invalidate: (key) => { if (controller) runCmd(controller.sendCommand({ _tag: "Invalidate", keys: [key] })) },
      simulateInvalidate: (key) => { if (controller) runCmd(controller.requestSimulate([key])) },
      navigate: (href) => { if (controller) runCmd(controller.sendCommand({ _tag: "Navigate", href })) },
      back: () => { if (controller) runCmd(controller.sendCommand({ _tag: "Back" })) },
      forward: () => { if (controller) runCmd(controller.sendCommand({ _tag: "Forward" })) },
      reload: () => { if (controller) runCmd(controller.sendCommand({ _tag: "Reload" })) },
      travel: (seq) => {
        if (!controller) return
        runCmd(controller.sendCommand({ _tag: "Travel", seq }))
        runCmd(controller.requestDiff(Math.max(0, seq - 1), seq))
      },
      resume: () => { if (controller) runCmd(controller.sendCommand({ _tag: "Resume" })) },
      diffAt: (fromSeq, toSeq) => diffCache.get(`${fromSeq}:${toSeq}`) ?? [],
      recording: (use) => use(JSON.stringify(encodeRecording(buildRecording()), null, 2)),
      vitestTest: (use) => use(toVitest(buildRecording())),
      refreshSnapshot: () => { if (controller) runCmd(controller.sendCommand({ _tag: "RequestSnapshot" })) },
      setChaosRule: (rule) => { if (controller) runCmd(controller.sendCommand({ _tag: "SetChaosRule", rule })) },
      removeChaosRule: (id) => { if (controller) runCmd(controller.sendCommand({ _tag: "RemoveChaosRule", id })) },
      clearChaosRules: () => { if (controller) runCmd(controller.sendCommand({ _tag: "ClearChaosRules" })) },
      releaseHeld: (id) => { if (controller) runCmd(controller.sendCommand({ _tag: "ReleaseHeld", id })) },
      releaseAllHeld: () => { if (controller) runCmd(controller.sendCommand({ _tag: "ReleaseAllHeld" })) },
      selectTab: (tabId) => { if (controller) runCmd(controller.selectTab(tabId)) },
      setFollowFocused: (follow) => { controller?.setFollowFocused(follow) },
      dockBack: () => {
        if (controller) runCmd(controller.release)
        options.onClose?.()
      },
      togglePick: (active) => {
        if (controller) runCmd(controller.sendCommand({ _tag: active ? "StartPick" : "StopPick" }))
      },
      setComponentProps: (handleId, props) => {
        if (controller) runCmd(controller.sendCommand({ _tag: "SetComponentProps", handleId, props }))
      },
      resetComponentProps: (handleId) => {
        if (controller) runCmd(controller.sendCommand({ _tag: "ResetComponentProps", handleId }))
      },
      setComponentFollow: (handleId, name, value) => {
        if (controller) runCmd(controller.sendCommand({ _tag: "SetComponentFollow", handleId, name, value }))
      },
      remountRef: (handleId) => {
        if (controller) runCmd(controller.sendCommand({ _tag: "RemountRef", handleId }))
      },
      overrideRegionState: (handleId, mode) => {
        if (controller) runCmd(controller.sendCommand({ _tag: "OverrideRegionState", handleId, mode }))
      },
      setTemplateData: (handleId, data) => {
        if (controller) runCmd(controller.sendCommand({ _tag: "SetTemplateData", handleId, data }))
      },
      resetTemplateData: (handleId) => {
        if (controller) runCmd(controller.sendCommand({ _tag: "ResetTemplateData", handleId }))
      },
      overrideScreenState: (handleId, mode) => {
        if (controller) runCmd(controller.sendCommand({ _tag: "OverrideScreenState", handleId, mode }))
      },
    }, { mode: "popout", open: true })

    controller = yield* Channel.attachPopout(port, {
      onTabsChanged: (tabs: ReadonlyArray<TabSummary>, selectedTabId, connected, lastSeen) => {
        panel.setTabs?.(tabs, selectedTabId, connected, lastSeen)
      },
      onHistory: (events: ReadonlyArray<RouterEvent>, snapshot: RouterInspectionSnapshot | null) => {
        keptEvents = [...events]
        panel.replaceEvents?.(events)
        if (snapshot !== null) panel.snapshot(snapshot)
      },
      onEvent: (event: RouterEvent) => {
        keptEvents.push(event)
        panel.event(event)
      },
      onSnapshot: (snapshot: RouterInspectionSnapshot) => {
        panel.snapshot(snapshot)
      },
      onDiff: (fromSeq, toSeq, diffs) => {
        diffCache.set(`${fromSeq}:${toSeq}`, diffs)
        panel.refreshDiff?.()
      },
      onImpacted: (keys) => {
        panel.impacted(keys)
      },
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
  })

/**
 * Opens a same-origin pop-out browser window and mounts `mountPopout` inside it.
 * Zero server configuration required: works in dev, preview, and static builds.
 */
export const openPopoutWindow = (
  openerDocument: Document,
  options: Omit<PopoutOptions, "onClose"> = {},
): Window | null => {
  const opener = openerDocument.defaultView
  if (!opener) return null
  // When a standalone URL is available (e.g. Vite devtoolsBridge `/__effect_router/devtools/popout`),
  // open it directly so the pop-out has its own JS realm and survives opener tab reloads!
  if (options.url) {
    const target = new URL(options.url, openerDocument.location.href)
    if (options.channelName) target.searchParams.set("channel", options.channelName)
    if (options.initialTabId) target.searchParams.set("tab", options.initialTabId)
    return opener.open(target.href, "effect-router-devtools", "width=1280,height=820,resizable=yes")
  }
  const popup = opener.open("", "effect-router-devtools", "width=1280,height=820,resizable=yes")
  if (!popup) return null
  popup.document.title = `Router devtools · ${openerDocument.title || "effect-router"}`
  popup.document.body.style.margin = "0"
  popup.document.body.style.background = "#0E0F12"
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
