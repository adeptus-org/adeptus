import { DateTime, Option, Schema, SubscriptionRef } from "effect"
import { constVoid } from "effect/Function"
import { Replay } from "effect-router"
import type { DevtoolsStoreShape } from "../Store"
import { htmlElement } from "./DomTargets"

const encode = Schema.encodeSync(Schema.toCodecJson(Replay.Recording))

/** Download the panel's retained events, including hidden rows and excluding
 * arrivals during mute or pause. Replay generation uses the full source. */
export const exportJournal = (store: DevtoolsStoreShape, target: EventTarget | null) =>
  Option.match(Option.fromUndefinedOr(htmlElement(target)), {
    onNone: constVoid,
    onSome: ({ ownerDocument }) => {
      const events = SubscriptionRef.getUnsafe(store.rawEvents)
      const start = events.find((e) => e._tag === "NavigationStarted")?.href ?? "/"
      const download = (json: string) => {
        const blob = new Blob([json], { type: "application/json" })
        const link = ownerDocument.createElement("a")
        const url = URL.createObjectURL(blob)
        link.href = url
        link.download = `effect-router-trace-${DateTime.toEpochMillis(DateTime.nowUnsafe())}.json`
        link.click()
        URL.revokeObjectURL(url)
      }
      Option.match(Option.fromUndefinedOr(store.controls.recording), {
        onSome: (serialize) => serialize(download, events),
        onNone: () => download(JSON.stringify(encode({ start, events }), null, 2)),
      })
    },
  })
