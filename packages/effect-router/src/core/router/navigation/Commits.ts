import { Array as Arr, Boolean as Bool, Cause, Effect, Option, Ref, Result } from "effect"
import type { NavigationId } from "../../Ids"
import { LoadDefect } from "../../errors"
import type { Commit, NavigationRequest } from "../../../navigation/Navigation"
import type { Match } from "../../route/Route"
import { address } from "../reads/Addresses"
import type { Branches } from "../session/Branches"
import type { Drawing } from "../screen/Drawing"
import type { Following } from "../resources/Following"
import { others, release } from "./Holds"
import type { Operations } from "./Operations"
import type { Runs } from "../actions/Runs"
import type { Screens } from "../screen/Screens"
import type { Found, State } from "../screen/State"

// How a navigation's decision commits: what draws its screen, what settles once it is
// drawn, and what it is told if another took the screen or the browser never committed it.

export const make = <Services>(deps: {
  readonly screens: Pick<Screens, "now" | "publish" | "publishWith" | "failed">
  readonly operations: Pick<Operations, "settle" | "abortAttempt" | "breakOperation">
  readonly branches: Pick<Branches<Services>, "guarded" | "branchesOf" | "mountBranches">
  readonly following: Pick<Following, "catchUp">
  readonly runs: Pick<Runs, "keepPendingRuns">
  readonly draw: Drawing["draw"]
  /** The last navigation to take the screen. */
  readonly shown: Ref.Ref<number>
  /** Draws the URL's screen once nothing is being decided, if it is not on display. */
  readonly resyncLater: Effect.Effect<void>
}) => {
  const { now, publish, publishWith, failed } = deps.screens
  const { settle, abortAttempt, breakOperation } = deps.operations
  const { guarded, branchesOf, mountBranches } = deps.branches
  const releasing = release(publishWith)

  /** `page` is the route the address leads to, if it leads to one, and `branch` the
   * levels of it that load. */
  return (request: NavigationRequest, id: NavigationId, page: Option.Option<Match>, branch: ReadonlyArray<Found>) => {
    const href = address(request.url)
    /** Another navigation has the screen: this one lets go, and says it was stopped. */
    const superseded = Effect.andThen(releasing(id), abortAttempt(request.info, href))

    /** Drawn: the guarded levels it shows are mounted, and whoever asked is told. */
    const settled = (patch: Partial<State>, after: Effect.Effect<unknown>) =>
      Effect.gen(function*() {
        const depth = branch.findIndex((at) => at.route.id === patch.screen?.routeId)
        const visible = Arr.findLast(branch.slice(0, depth + 1), (at) => guarded.has(at))
        yield* mountBranches(Option.match(visible, { onNone: () => [], onSome: branchesOf }), id)
        // What was written to the screen's keys while the navigation waited for the
        // rest of it (a slower layout, its views) was told to no screen: it reaches
        // this one now, as any later change would.
        yield* deps.following.catchUp(now().screen)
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
        const drawn = yield* deps.draw(() => ({
          linkFailure: null,
          source: "network",
          runs: deps.runs.keepPendingRuns(),
          ...patch,
          pending: others(now().pending, id),
          // Drawn: it settled. A newer one under way stays.
          origin: others(now().origin, id),
        }), request, id)
        // Not drawn: a newer navigation took the screen while this one was being drawn.
        yield* Bool.match(drawn, { onTrue: () => settled(patch, after), onFalse: () => superseded })
      })

    /** A render that failed: it lets go, and a defect is drawn at its committed
     * address if it still has the screen. A broken error view cannot prevent delivery
     * of the original defect. */
    const broken = (cause: Cause.Cause<never>) =>
      Effect.gen(function*() {
        yield* releasing(id).pipe(Effect.ignoreCause)
        const mine = (yield* Ref.get(deps.shown)) === id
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
        const newer = yield* Ref.modify(deps.shown, (last) => [id < last, Math.max(last, id)] as const)
        yield* Bool.match(newer, { onTrue: () => superseded, onFalse: () => drawing(patch, after) })
      }).pipe(Effect.onError((cause) =>
        Bool.match(Cause.hasInterruptsOnly(cause), {
          onTrue: () => Effect.andThen(Effect.ignoreCause(releasing(id)), abortAttempt(request.info, href)),
          onFalse: () => broken(cause),
        })
      )),
      // The browser never commits it (aborted once its precommit handler had
      // resolved): its render never runs, and it is told here instead.
      abandon: releasing(id).pipe(
        Effect.ensuring(abortAttempt(request.info, href)),
        Effect.ensuring(deps.resyncLater),
      ),
    })
  }
}

/** How one navigation commits, given the patch it draws, what follows it, and whether in place. */
export type Committing = ReturnType<ReturnType<typeof make>>

/** How each navigation commits. */
export type Commits = ReturnType<typeof make>
