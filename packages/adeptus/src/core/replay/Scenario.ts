import { Effect, Schema } from "effect"
import type { RouterEvent } from "../journal/Event"
import type { ShippedEntry } from "../ServerPayload"
import { outline, type Recording } from "./Recording"

// Include application decisions explicitly. Browser rendering, streaming and
// server spans still belong to the full diagnostic outline.
const portable: ReadonlyArray<RouterEvent["_tag"]> = [
  "NavigationStarted",
  "NavigationEnded",
  "LoaderStarted",
  "LoaderEnded",
  "LoadJoined",
  "CacheHit",
  "ScopeChanged",
  "GuardEvaluated",
  "ActionRun",
  "KeysExpired",
  "OptimisticUpdated",
]
const decisions = (events: ReadonlyArray<RouterEvent>) =>
  events.filter((event) => event.origin !== "server" && portable.includes(event._tag))

/** The client decisions a memory router can reproduce. Keep the full journal for diagnostics.
 *
 * @since unreleased
 * @category Testing
 */
export const scenario = (recording: Recording): Recording => {
  const events = decisions(recording.events)
  const first = events.find((event) => event._tag === "NavigationStarted")
  return { start: first?.by === "initial" ? first.href : recording.start, events }
}

/** Compare the same portable events on both sides, preserving application scope changes.
 *
 * @since unreleased
 * @category Testing
 */
export const behavior = (events: ReadonlyArray<RouterEvent>): ReadonlyArray<string> => outline(decisions(events))

/** A recording lacks an input needed to replay it without a live data source.
 *
 * @since unreleased
 * @category Testing
 */
export class IncompleteRecording extends Schema.TaggedError<IncompleteRecording>()("IncompleteRecording", {
  message: Schema.String,
}) {}

/** Restore the first screen through the router's ordinary decoding and cache adoption.
 * Never seed it with a value from a later navigation or a server diagnostic.
 *
 * @since unreleased
 * @category Testing
 */
export const initial = Effect.fn("Replay.initial")(function* (recording: Recording, identity: string) {
  const entries: Array<ShippedEntry> = []
  const events = decisions(recording.events)
  const first = events.find((event) => event._tag === "NavigationStarted")
  if (first?.by !== "initial") {
    return yield* new IncompleteRecording({
      message: "The initial navigation is missing. Record again from page load.",
    })
  }
  let opening = false
  for (const event of events) {
    if (event._tag === "LoaderEnded" && event.outcome === "success" && event.data === undefined) {
      return yield* new IncompleteRecording({
        message: `Missing encoded loader data for ${event.key}. Supply a synthetic data fixture.`,
      })
    }
    if (event._tag === "NavigationStarted") opening = event === first
    if (event._tag === "NavigationEnded") opening = false
    if (!opening || event._tag !== "CacheHit" || entries.some((entry) => entry.key === event.key)) continue
    if (event.data === undefined || !event.seed) {
      return yield* new IncompleteRecording({
        message: `Missing initial cache fixture for ${event.key}. Record again or supply its encoded data and seed.`,
      })
    }
    entries.push({ ...event.seed, key: event.key, result: { _tag: "Success", value: event.data } })
  }
  return { activation: first.kind, hydrate: { identity, entries } }
})
