import { DateTime, Schema, SubscriptionRef } from "effect"
import { Replay } from "@adeptus/core"
import type { TimelineShape } from "../Timeline"
import { htmlElement } from "./DomTargets"

const encode = Schema.encodeSync(Schema.toCodecJson(Replay.Recording))

/** Download the panel's retained events, including hidden rows and excluding
 * arrivals during mute or pause. Replay generation uses the full source. */
export const exportJournal = (timeline: TimelineShape, target: EventTarget | null) => {
  const element = htmlElement(target)
  if (element !== undefined) {
    const { ownerDocument } = element
    const events = SubscriptionRef.getUnsafe(timeline.rawEvents).items
    const start = events.find((e) => e._tag === "NavigationStarted")?.href ?? "/"
    const json = JSON.stringify(encode({ start, events }), null, 2)
    const blob = new Blob([json], { type: "application/json" })
    const link = ownerDocument.createElement("a")
    const url = URL.createObjectURL(blob)
    link.href = url
    link.download = `adeptus-trace-${DateTime.toEpochMillis(DateTime.nowUnsafe())}.json`
    link.click()
    URL.revokeObjectURL(url)
  }
}
