import { Clock, Effect, Option, Schema } from "effect"
import { Journal } from "@adeptus/core"

const decode = Schema.decodeUnknownOption(Journal.HttpObservation)

/** Record an adapter's evidence after one HTTP read. The journal receives only
 * validated metadata, even if the caller passes a richer object. No headers,
 * URL, validators or representation bytes cross this boundary. */
export const record = Effect.fnUntraced(function*(observation: Journal.HttpObservation) {
  const journal = yield* Journal.RouterJournal
  for (const sample of Option.toArray(Option.filter(decode(observation), () => journal.enabled))) {
    const at = yield* Clock.currentTimeMillis
    journal.record({ _tag: "HttpReadRecorded", seq: 0, at, ...sample })
  }
})
