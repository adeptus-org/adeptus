import { DateTime, Option, Schema, SubscriptionRef } from "effect"
import { constVoid } from "effect/Function"
import { Replay } from "@adeptus/core"
import type { TimelineShape } from "../Timeline"
import { htmlElement } from "./DomTargets"

const encode = Schema.encodeSync(Schema.toCodecJson(Replay.Recording))

/** Download the panel's retained events, including hidden rows and excluding
 * arrivals during mute or pause. Replay generation uses the full source. */
export const exportJournal = (timeline: TimelineShape, target: EventTarget | null) =>
  Option.match(Option.fromUndefinedOr(htmlElement(target)), {
    onNone: constVoid,
    onSome: ({ ownerDocument }) => {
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
    },
  })
