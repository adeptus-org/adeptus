import { Effect, Fiber, Option, Schema } from "effect"
import type { Scope } from "effect"
import { Inspector, Replay } from "effect-router"
import type { Journal } from "effect-router"
import { Channel } from "effect-router/devtools"
import * as Panel from "./Panel"

const encodeRecording = Schema.encodeSync(Schema.toCodecJson(Replay.Recording))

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
    const portOpt = yield* Channel.openBroadcast(options.channelName ?? Inspector.DEFAULT_CHANNEL_NAME, view ?? undefined)
    if (Option.isNone(portOpt)) return
    const port = portOpt.value
    const popoutId = `popout-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`

    let keptEvents: Array<Journal.RouterEvent> = []
    const diffCache = new Map<string, ReadonlyArray<Inspector.StateDiffEntry>>()
    let controller: Effect.Success<ReturnType<typeof Channel.attachPopout>> | undefined

    const runCmd = (effect: Effect.Effect<void>) => {
      void Effect.runPromise(effect)
    }

    const buildRecording = (): Replay.Recording => {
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
      vitestTest: (use) => use(Replay.toVitest(buildRecording())),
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
      onTabsChanged: (tabs, selectedTabId, connected, lastSeen) => {
        panel.setTabs?.(tabs, selectedTabId, connected, lastSeen)
      },
      onHistory: (events, snapshot) => {
        keptEvents = [...events]
        panel.replaceEvents?.(events)
        if (snapshot !== null) panel.snapshot(snapshot)
      },
      onEvent: (event) => {
        keptEvents.push(event)
        panel.event(event)
      },
      onSnapshot: (snapshot) => {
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

const paintDarkShell = (doc: Document, title: string) => {
  doc.title = title
  doc.documentElement.style.cssText = "margin:0;padding:0;height:100%;background:#0E0F12;color-scheme:dark;overflow:hidden;"
  doc.body.style.cssText = "margin:0;padding:0;height:100%;background:#0E0F12;color:#E8E9ED;overflow:hidden;"
}

export const openPopoutWindow = (
  openerDocument: Document,
  options: Omit<PopoutOptions, "onClose"> = {},
): Window | null => {
  const opener = openerDocument.defaultView
  if (!opener) return null
  const title = `Router devtools · ${openerDocument.title || "effect-router"}`
  if (options.url) {
    const target = new URL(options.url, openerDocument.location.href)
    if (options.channelName) target.searchParams.set("channel", options.channelName)
    if (options.initialTabId) target.searchParams.set("tab", options.initialTabId)
    const popup = opener.open("", "effect-router-devtools", "width=1280,height=820,resizable=yes")
    if (!popup) return null
    try {
      paintDarkShell(popup.document, title)
    } catch {
      // Cross-origin fallback if an existing window cannot be styled before navigating
    }
    popup.location.replace(target.href)
    return popup
  }
  const popup = opener.open("", "effect-router-devtools", "width=1280,height=820,resizable=yes")
  if (!popup) return null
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
