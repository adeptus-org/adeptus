import { Context, Effect, Match as Matching, MutableRef } from "effect"
import { NavigationId } from "../../Ids"
import type { Decision } from "../../Navigation"
import * as Wiring from "../../effect/Wiring"

// Navigations in the order they started, and those still under way: from their
// decision until they are drawn, abandoned or given up. The router's own count; the
// first screen does not.

/** The navigations under way, as the router numbers and counts them. Read and changed
 * from the history's callbacks too, so each operation is synchronous. */
export interface Underway {
  /** Numbers a navigation as it starts: the later the greater. */
  readonly nextNavigation: () => NavigationId
  /** Whether no navigation started after this one. */
  readonly isNewest: (id: NavigationId) => boolean
  /** The number of the newest navigation. */
  readonly latest: () => number
  /** Whether nothing is being decided or drawn. */
  readonly idle: () => boolean
  /** A decision, counted as under way until what it decided is drawn or abandoned. */
  readonly counted: (decision: Effect.Effect<Decision>) => Effect.Effect<Decision>
}

export const make = (): Underway => {
  // One that started earlier than the last to take the screen never takes it after:
  // a slow first load among them.
  const started = MutableRef.make(0)
  /** Numbers a navigation as it starts: the later the greater. */
  const nextNavigation = (): NavigationId => NavigationId.make(MutableRef.incrementAndGet(started))
  /** Whether no navigation started after this one. */
  const isNewest = (id: NavigationId): boolean => id === MutableRef.get(started)

  // How many are under way: each counted once, however often its end is told.
  const undrawn = MutableRef.make(0)
  /** Whether nothing is being decided or drawn. */
  const idle = (): boolean => MutableRef.get(undrawn) === 0
  /** Counts a navigation under way until `done` is run: once, however often it is. */
  const underWay = (): Effect.Effect<void> => {
    MutableRef.increment(undrawn)
    const done = MutableRef.make(false)
    return Effect.sync(() => {
      if (!MutableRef.getAndSet(done, true)) MutableRef.decrement(undrawn)
    })
  }
  /** A decision, counted as under way until what it decided is drawn or abandoned. */
  const counted = (decision: Effect.Effect<Decision>): Effect.Effect<Decision> =>
    Effect.suspend(() => {
      const done = underWay()
      return decision.pipe(
        Effect.flatMap((decided) =>
          Matching.valueTags(decided, {
            Commit: (commit): Effect.Effect<Decision> =>
              Effect.succeed({
                ...commit,
                render: Effect.ensuring(commit.render, done),
                abandon: Effect.andThen(done, commit.abandon),
              }),
            Cancel: (cancelled): Effect.Effect<Decision> => Effect.as(done, cancelled),
            // The navigation it leads to is another, counted when it starts.
            Redirect: (redirect): Effect.Effect<Decision> => Effect.as(done, redirect),
          }),
        ),
        Effect.onError(() => done),
      )
    })

  return { nextNavigation, isNewest, latest: () => MutableRef.get(started), idle, counted }
}

/** The navigations under way: how they are numbered, and whether any is still deciding. */
export class NavigationsUnderway
  extends /*#__PURE__*/ Context.Service<NavigationsUnderway, Underway>()("adeptus/router/NavigationsUnderway") {}

export const piece = /*#__PURE__*/ Wiring.piece(NavigationsUnderway, /*#__PURE__*/ Effect.sync(make))

/** The piece made alone, as a Layer. */
export const layer = /*#__PURE__*/ Wiring.layer(piece)
