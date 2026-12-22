import { Array as Arr, Match, Option, Schema } from "effect"
import type { DataKey } from "../Ids"
import { RouterEvent } from "../journal/Event"
import type { RecordedAnswer } from "./Answers"

/**
 * The starting address and retained journal, encoded as JSON by DevTools.
 * `scenario` selects client decisions for testing. `initial` checks that the
 * recording contains the inputs needed to restore the first screen.
 *
 * @since 0.1.0
 * @category Testing
 */
export const Recording = /*#__PURE__*/ Schema.Struct({
  start: Schema.String,
  events: /*#__PURE__*/ Schema.Array(RouterEvent),
})
export type Recording = typeof Recording.Type

/** Reader actions and external invalidations in recorded order.
 *
 * @since 0.1.0
 * @category Testing
 */
export type Input =
  | { readonly _tag: "Invalidate"; readonly at: number; readonly keys: ReadonlyArray<string> }
  | { readonly _tag: "Navigate"; readonly at: number; readonly href: string; readonly history: "push" | "replace" }
  | { readonly _tag: "Reload"; readonly at: number; readonly href: string }
  | { readonly _tag: "Traverse"; readonly at: number; readonly href: string }
  | {
      readonly _tag: "Submit"
      readonly at: number
      readonly href: string
      readonly intent: string
      readonly fields: Readonly<Record<string, string>>
    }

/** Skip submissions whose inputs DevTools removed. Older recordings may omit
 * fields for an empty form without marking it redacted.
 *
 * @since 0.1.0
 * @category Testing
 */
export const inputsOf = (recording: Recording): ReadonlyArray<Input> => {
  // Submitting again reproduces the action's own expirations. A live feed can
  // inherit a layout operation, so a parent alone does not imply an action.
  const actions = new Set<string>()
  for (const event of recording.events) {
    if (event.origin !== "server" && event._tag === "ActionRun" && event.operationId) actions.add(event.operationId)
  }
  return Arr.flatMap(
    recording.events.filter((event) => event.origin !== "server"),
    (event): ReadonlyArray<Input> =>
      Match.value(event).pipe(
        Match.when({ _tag: "KeysExpired", cause: "explicit" }, (expiry): ReadonlyArray<Input> =>
          expiry.parentIds?.some((id) => actions.has(id))
            ? []
            : [{ _tag: "Invalidate", at: expiry.at, keys: expiry.requested ?? expiry.keys }],
        ),
        Match.when({ _tag: "NavigationStarted", by: "user" }, (started): ReadonlyArray<Input> =>
          Match.value(started.kind).pipe(
            Match.when("traverse", (): ReadonlyArray<Input> => [
              { _tag: "Traverse", at: started.at, href: started.href },
            ]),
            Match.when("reload", (): ReadonlyArray<Input> => [{ _tag: "Reload", at: started.at, href: started.href }]),
            Match.orElse((history): ReadonlyArray<Input> => [
              { _tag: "Navigate", at: started.at, href: started.href, history },
            ]),
          ),
        ),
        Match.when({ _tag: "ActionRun", status: "pending" }, (run): ReadonlyArray<Input> =>
          run.fieldsRedacted
            ? []
            : [
                {
                  _tag: "Submit",
                  at: run.at,
                  href: run.href,
                  intent: run.intent,
                  fields: run.fields ?? {},
                },
              ],
        ),
        Match.orElse((): ReadonlyArray<Input> => []),
      ),
  )
}

/** What each loader answered, by key, in the order it answered.
 *
 * @since 0.1.0
 * @category Testing
 */
export const answersOf = (recording: Recording): ReadonlyMap<string, ReadonlyArray<RecordedAnswer>> => {
  const byKey = new Map<DataKey, Array<RecordedAnswer>>()
  for (const event of recording.events) {
    if (event.origin === "server" || event._tag !== "LoaderEnded") continue
    const answers = byKey.get(event.key) ?? []
    answers.push({ outcome: event.outcome, millis: event.millis, data: event.data, error: event.error })
    byKey.set(event.key, answers)
  }
  return byKey
}

/**
 * A journal read for what it says happened, not when: each event in a line, without
 * its number, its time or its data. Two runs that did the same read the same: what a
 * diagnostic diff compares. Generated tests compare `behavior`.
 *
 * @since 0.1.0
 * @category Testing
 */
export const outline = (events: ReadonlyArray<RouterEvent>): ReadonlyArray<string> =>
  events.map((event) =>
    Match.valueTags(event, {
      NavigationStarted: (e) => `navigation ${e.href} ${e.kind} by ${e.by}`,
      NavigationEnded: (e) =>
        `navigation ended ${e.outcome}${Option.match(Option.fromUndefinedOr(e.screen), { onNone: () => "", onSome: (screen) => ` ${screen}` })}`,
      LoaderStarted: (e) => `loader ${e.route} ${e.key}`,
      LoaderEnded: (e) => `loader ${e.route} ${e.key} ${e.outcome}`,
      ActionRun: (e) => `action ${e.intent} ${e.href} ${e.status}`,
      KeysExpired: (e) => `expired ${e.cause} ${[...e.keys].sort().join(" ")}`,
      LoadJoined: (e) => `joined ${e.route} ${e.key}`,
      CacheHit: (e) => `cache hit ${e.route} ${e.key}${e.stale ? " stale" : ""}`,
      GuardEvaluated: (e) => `guard ${e.route} ${e.outcome}${e.target === undefined ? "" : ` ${e.target}`}`,
      OptimisticUpdated: (e) => `optimistic ${e.key} ${e.phase} depth=${e.depth}`,
      HydrationDecided: (e) => `hydration ${e.href} ${e.adopted ? "adopted" : "rejected"} ${e.reason}`,
      ScopeChanged: (e) => `scope ${e.route} ${e.action}`,
      LateEntrySettled: (e) => `late ${e.key} ${e.outcome}`,
      ModuleLoaded: (e) => `module ${e.route}`,
      RouterPhaseRecorded: (e) => `router ${e.phase}${e.label ? " " + e.label : ""}`,
      ResourceReadRecorded: (e) => `resource ${e.route} ${e.resource} ${e.source} ${e.outcome}`,
      ScreenIdentityRecorded: (e) => `screen ${e.reason} ${e.previousScreenId} -> ${e.screenId}`,
      HttpReadRecorded: (e) => `http ${e.route} ${e.cacheLayer} ${e.fetchStatus} ${e.representation}`,
      TransportRecorded: (e) => `transport ${e.route} ${e.transport} ${e.phase}`,
      RenderPhaseRecorded: (e) => `phase ${e.phase} ${e.label}`,
    }),
  )
