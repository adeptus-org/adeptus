/**
 * What a source (a button, a form) shows of the actions it sent: the latest run of
 * each, read from the router's state. Functions over the state and its changes, not
 * members of the router: any code that reads the state reads this too.
 *
 * @since 0.1.0
 * @category Actions
 */

import { Array as Arr, Effect, MutableRef, Option } from "effect"

/** A state with the runs of its actions, each sent from a source. */
interface WithRuns {
  readonly runs: ReadonlyArray<{ readonly source: unknown }>
}

/** What a router gives to follow its state: its state now and each change. */
interface Followed<S extends WithRuns> {
  readonly snapshot: () => S
  readonly subscribe: (listener: (state: S) => void) => () => void
}

type RunOf<S extends WithRuns> = S["runs"][number]

const latest = <S extends WithRuns>(state: S, source: unknown): Option.Option<RunOf<S>> =>
  Option.flatMap(Option.fromNullishOr(source), (source) => Arr.findFirst(state.runs, (run) => run.source === source))

/** The latest run a source sent, in a state: what that button shows.
 *
 * @since 0.1.0
 * @category Actions
 */
export const of = <S extends WithRuns>(state: S, source: unknown): RunOf<S> | null =>
  Option.getOrNull(latest(state, source))

/** The latest run a source sent, read from the router's state when the effect runs.
 *
 * @since 0.1.0
 * @category Actions
 */
export const now = <S extends WithRuns>(
  router: { readonly state: Effect.Effect<S> },
  source: unknown,
): Effect.Effect<RunOf<S> | null> => Effect.map(router.state, (state) => of(state, source))

/** Calls `listener` now and whenever the latest run of a source changes; told once
 * for each change: a state that leaves the run as it was says nothing. Returns what
 * stops it.
 *
 * @since 0.1.0
 * @category Actions
 */
export const listen = <S extends WithRuns>(
  router: Followed<S>,
  source: unknown,
  listener: (run: RunOf<S> | null) => void,
): (() => void) => {
  const last = MutableRef.make(Option.getOrNull(latest(router.snapshot(), source)))
  listener(MutableRef.get(last))
  return router.subscribe((state) => {
    const run = of(state, source)
    if (run !== MutableRef.getAndSet(last, run)) listener(run)
  })
}
