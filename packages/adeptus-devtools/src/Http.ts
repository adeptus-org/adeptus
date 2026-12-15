/**
 * HTTP evidence for the journal: what an adapter observed of one read, recorded as
 * `HttpReadRecorded`.
 *
 * @since 0.1.0
 * @category DevTools
 */

import { Clock, Effect, Option, Schema } from "effect"
import { Journal } from "@adeptus/core"

const decode = Schema.decodeUnknownOption(Journal.HttpObservation)

/** Record an adapter's evidence after one HTTP read. The journal receives only
 * validated metadata, even if the caller passes a richer object. No headers,
 * URL, validators or representation bytes cross this boundary.
 *
 * Records nothing when the journal is disabled or the observation does not decode.
 *
 * @since 0.1.0
 * @category DevTools
 * @example
 * ```ts
 * import { Http } from "@adeptus/devtools"
 *
 * const revalidated = Http.record({
 *   route: "catalog",
 *   cacheLayer: "browser",
 *   fetchStatus: 200,
 *   originStatus: 304,
 *   representation: "reused",
 * })
 * ```
 */
export const record = Effect.fnUntraced(function* (observation: Journal.HttpObservation) {
  const journal = yield* Journal.RouterJournal
  const sample = decode(observation)
  if (Option.isSome(sample) && journal.enabled) {
    const at = yield* Clock.currentTimeMillis
    journal.record({ _tag: "HttpReadRecorded", seq: 0, at, ...sample.value })
  }
})
