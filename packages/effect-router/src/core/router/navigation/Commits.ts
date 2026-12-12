import { Array as Arr, Boolean as Bool, Cause, Context, Effect, Layer, Option, Ref, Result } from "effect"
import type { NavigationId } from "../../Ids"
import * as RouterTiming from "../../inspector/RouterTiming"
import { LoadDefect } from "../../errors"
import type { Commit, NavigationRequest } from "../../Navigation"
import type { Match } from "../../route/Route"
import { address } from "../reads/Addresses"
import { others, release } from "./Holds"
import type { Found, State } from "../screen/State"
import { ScreenState } from "../screen/Screens"
import { NavigationOperations } from "./Operations"
import { Guarding } from "../session/Branches"
import { ScreenFollowing } from "../resources/Following"
import { PendingCatchUp } from "../actions/Optimism"
import { ActionRuns } from "../actions/Runs"
import { ScreenDrawing } from "../screen/Drawing"
import { ScreenNames } from "../screen/ScreenNames"
import { JournalWriter } from "../../journal/Writer"

// How a navigation's decision commits: what draws its screen, what settles once it is
// drawn, and what it is told if another took the screen or the browser never committed it.

export const make = Effect.fnUntraced(function*() {
  const { now, publish, publishWith, shown } = yield* ScreenState
  const { failed } = yield* ScreenNames
  const { settle, abortAttempt, breakOperation } = yield* NavigationOperations
  const { isGuarded, branchesOf, mountBranches } = yield* Guarding
  const following = yield* ScreenFollowing
  const optimism = yield* PendingCatchUp
  const runs = yield* ActionRuns
  const { draw } = yield* ScreenDrawing
  const journal = yield* JournalWriter
  const timing = yield* RouterTiming.make
  const releasing = release(publishWith)

  /** `page` is the route the address leads to, if it leads to one, and `branch` the
   * levels of it that load. */
  return (request: NavigationRequest, id: NavigationId, page: Option.Option<Match>, branch: ReadonlyArray<Found>) => {
    const href = address(request.url)
    /** Another navigation has the screen: this one lets go, and says it was stopped. */
    const superseded = Effect.andThen(
      Effect.andThen(journal.write({ _tag: "NavigationEnded", navigation: id, outcome: "superseded" }), releasing(id)),
      abortAttempt(request.info, href),
    )

    /** Drawn: mount the guarded levels and catch up changes before announcing the commit. */
    const syncScreen = Effect.fnUntraced(function*(patch: Partial<State>) {
      const depth = branch.findIndex((at) => at.route.id === patch.screen?.routeId)
      const visible = Arr.findLast(branch.slice(0, depth + 1), isGuarded)
      yield* mountBranches(Option.match(visible, { onNone: () => [], onSome: branchesOf }), id)
      // What was written to the screen's keys while the navigation waited for the
      // rest of it (a slower layout, its views) was told to no screen: it reaches
      // this one now, as any later change would.
      // The changes still pending over them too.
      yield* following.catchUp(now().screen)
      yield* optimism.catchUp
    })

    const settled = (patch: Partial<State>, after: Effect.Effect<unknown>) =>
      Effect.gen(function*() {
        yield* timing.measure(syncScreen(patch), "screen-sync", id)
        yield* journal.write({ _tag: "NavigationEnded", navigation: id, outcome: "committed", screen: now().screen._tag })
        yield* settle(request.info, Result.succeed({ _tag: "Committed", href }))
        yield* after
      })

    const drawing = (patch: Partial<State>, after: Effect.Effect<unknown>) =>
      Effect.gen(function*() {
        yield* publishWith(({ origin }) =>
          Option.map(Option.filter(Option.fromNullOr(origin), (origin) => origin.id === id), (origin) => ({
            origin: { ...origin, phase: "committing" as const },
          }))
        )
        const drawn = yield* timing.measure(draw(() => ({
          linkFailure: null,
          source: "network",
          runs: runs.keepPendingRuns(),
          ...patch,
          navigation: id,
          pending: others(now().pending, id),
          // Drawn: it settled. A newer one under way stays.
          origin: others(now().origin, id),
        }), request, id), "screen-publish", id)
        // Not drawn: a newer navigation took the screen while this one was being drawn.
        yield* Bool.match(drawn, { onTrue: () => settled(patch, after), onFalse: () => superseded })
      })

    /** A render that failed: it lets go, and a defect is drawn at its committed
     * address if it still has the screen. A broken error view cannot prevent delivery
     * of the original defect. */
    const broken = (cause: Cause.Cause<never>) =>
      Effect.gen(function*() {
        yield* releasing(id).pipe(Effect.ignoreCause)
        const mine = (yield* Ref.get(shown)) === id
        yield* Effect.forEach(Option.toArray(Option.filter(page, () => mine)), (at) =>
          Effect.andThen(
            publish({ screen: failed(request.url, at, new LoadDefect({ routeId: at.route.id, cause }), []) }).pipe(Effect.ignoreCause),
            mountBranches([], id).pipe(Effect.ignoreCause),
          ), { discard: true })
        yield* breakOperation(request.info, cause)
      })

    return (patch: Partial<State>, after: Effect.Effect<unknown>, inPlace: boolean): Commit => ({
      _tag: "Commit",
      inPlace,
      render: Effect.gen(function*() {
        const newer = yield* Ref.modify(shown, (last) => [id < last, Math.max(last, id)] as const)
        yield* Bool.match(newer, { onTrue: () => superseded, onFalse: () => drawing(patch, after) })
      }).pipe(Effect.onError((cause) =>
        Bool.match(Cause.hasInterruptsOnly(cause), {
          onTrue: () => Effect.andThen(Effect.ignoreCause(releasing(id)), abortAttempt(request.info, href)),
          onFalse: () => broken(cause),
        })
      )),
      // The browser never commits it (aborted once its precommit handler had
      // resolved): its render never runs, and it is told here instead.
      abandon: releasing(id).pipe(Effect.ensuring(abortAttempt(request.info, href))),
    })
  }
})

/** How one navigation commits, given the patch it draws, what follows it, and whether in place. */
export type Committing = ReturnType<Commits>

/** How each navigation commits. */
export type Commits = Effect.Success<ReturnType<typeof make>>

/** How each navigation commits, for the decisions that end in one. */
export class CommitSteps extends Context.Service<CommitSteps, Commits>()("effect-router/router/CommitSteps") {}

export const layer = Layer.effect(CommitSteps, make())
