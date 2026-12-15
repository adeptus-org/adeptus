import { Effect, FiberSet } from "effect"
import type { Inspector, Journal } from "@adeptus/core"
import type * as Channel from "./Channel"
import type { Panel } from "./Panel"

type Feed = Pick<Channel.PopoutCallbacks, "onTabsChanged" | "onHistory" | "onEvent" | "onSnapshot">

/** BroadcastChannel delivers each event in a separate task. A microtask per
 * message would repaint the whole timeline between two application fibers.
 * Keep recording immediately, then publish a bounded batch to the UI. */
export const popoutFeed = Effect.fnUntraced(function* (
  panel: Pick<Panel, "event" | "replaceEvents" | "snapshot" | "setTabs">,
  initialTabId?: string,
) {
  const run = yield* FiberSet.makeRuntime<never>()
  let tab = initialTabId
  let tabs: Parameters<Feed["onTabsChanged"]> | undefined
  let snapshot: Inspector.RouterInspectionSnapshot | undefined
  let events: Array<Journal.RouterEvent> = []
  let history = false
  let scheduled: ReturnType<typeof run> | undefined
  const flush = Effect.sync(() => {
    scheduled = undefined
    if (tabs !== undefined) panel.setTabs(...tabs)
    if (history) panel.replaceEvents(events)
    else events.forEach((event) => panel.event(event))
    if (snapshot !== undefined) panel.snapshot(snapshot)
    events = []
    history = false
    snapshot = undefined
    tabs = undefined
  })
  const schedule = () => {
    // Throttle from the first message so a busy stream cannot starve the panel.
    scheduled ??= run(Effect.delay(flush, "50 millis"))
  }
  const replaceHistory = (
    list: ReadonlyArray<Journal.RouterEvent>,
    current: Inspector.RouterInspectionSnapshot | null,
  ) => {
    events = [...list]
    history = true
    snapshot = current ?? undefined
  }
  return {
    onTabsChanged: (...next) => {
      if (next[1] !== tab) replaceHistory([], null)
      tab = next[1]
      tabs = next
      schedule()
    },
    onHistory: (list, current) => {
      replaceHistory(list, current)
      schedule()
    },
    onEvent: (event) => {
      events.push(event)
      schedule()
    },
    onSnapshot: (current) => {
      snapshot = current
      schedule()
    },
  } satisfies Feed
})
