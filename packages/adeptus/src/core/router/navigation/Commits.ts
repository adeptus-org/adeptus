import { Array as Arr, Boolean as Bool, Cause, Context, Effect, Option, Result } from "effect"
import type { NavigationId } from "../../Ids"
import * as RouterTiming from "../../inspector/RouterTiming"
import { LoadDefect } from "../../errors"
import type { ScreenReason } from "../../journal/Event"
import type { Commit, CommitOutcome, NavigationRequest } from "../../Navigation"
import type { Match } from "../../route/Route"
import { address } from "../reads/Addresses"
import { others, release } from "./Holds"
import type { Found, ScreenData, State } from "../screen/State"
import { ScreenState } from "../screen/Screens"
import { NavigationOperations } from "./Operations"
import { BranchAccess } from "../session/Branches"
import { ScreenFollowing } from "../resources/Following"
import { PendingCatchUp } from "../actions/Optimism"
import { pendingRuns } from "../actions/Runs"
import { ScreenDrawing } from "../screen/Drawing"
import { type FailedAt, ScreenNames } from "../screen/ScreenNames"
import { JournalWriter } from "../../journal/Writer"
import * as Wiring from "../../effect/Wiring"

// How a navigation's decision commits: what draws its screen, what settles once it is
// drawn, and what it is told if another took the screen or the browser never committed it.

export interface Publication {
  readonly patch: Pick<State, "screen"> & Partial<Pick<State, "source">>
  readonly after: Effect.Effect<unknown>
  readonly reason: ScreenReason
}

/** A terminal screen has no resource jobs. Allocate its id only when the
 * history renders the decision, just like a ready page. */
export const terminal = (
  reason: Extract<ScreenReason, "not-found" | "invalid" | "failed">,
  screen: () => ScreenData,
): Effect.Effect<Publication> => Effect.sync(() => ({ reason, patch: { screen: screen() }, after: Effect.void }))

export const make = /*#__PURE__*/ Effect.fnUntraced(function* () {
  const { now, publishScreen, publishWith, lastShown, claimScreen, endScreenWork, dismissScreenWork } =
    yield* ScreenState
  const { failed } = yield* ScreenNames
  const { settle, abortAttempt, breakOperation } = yield* NavigationOperations
  const { isOpen, branchesOf, mountBranches } = yield* BranchAccess
  const following = yield* ScreenFollowing
  const optimism = yield* PendingCatchUp
  const { draw } = yield* ScreenDrawing
  const journal = yield* JournalWriter
  const timing = yield* RouterTiming.make
  const releasing = release(publishWith)

  /** A defect of the drawing itself, drawn as the route's failure at its address while its
   * navigation still has the screen. Without the layouts, one of which may be what threw.
   * What still loads for the screen it replaces ends: it would hold the services of its
   * levels. An error view that throws in its turn is said, and not drawn again. */
  const drawDefect: CommitService["drawDefect"] = (id, url, at, cause) =>
    Effect.when(
      dismissScreenWork,
      Effect.map(lastShown, (shown) => shown === id),
    ).pipe(
      Effect.andThen(
        publishScreen(id, "failed", () =>
          Option.some({
            screen: failed(url, at, new LoadDefect({ routeId: at.route.id, cause }), []),
          }),
        ).pipe(Effect.ignoreCause({ log: "Error", message: "The failure of a screen could not be drawn" })),
      ),
      Effect.andThen(Effect.suspend(() => mountBranches([], id, now().screen.screenId)).pipe(Effect.ignoreCause)),
    )

  /** `page` is the route the address leads to, if it leads to one, and `branch` the
   * levels of it that load. */
  const commits = (
    request: NavigationRequest,
    id: NavigationId,
    page: Option.Option<Match>,
    branch: ReadonlyArray<Found>,
  ): Committing => {
    const href = address(request.url)
    /** Another navigation has the screen: this one lets go, and says it was stopped. */
    const superseded = Effect.andThen(
      Effect.andThen(journal.write({ _tag: "NavigationEnded", navigation: id, outcome: "superseded" }), releasing(id)),
      Effect.as(abortAttempt(request.info, href), "superseded" as const),
    )

    /** Drawn: mount the open levels and catch up changes before announcing the commit. */
    const syncScreen = Effect.fnUntraced(function* (patch: Publication["patch"]) {
      const depth = branch.findIndex((at) => at.route.id === patch.screen.routeId)
      const visible = Arr.findLast(branch.slice(0, depth + 1), isOpen)
      yield* mountBranches(Option.match(visible, { onNone: () => [], onSome: branchesOf }), id, patch.screen.screenId)
      // What was written to the screen's keys while the navigation waited for the
      // rest of it (a slower layout, its views) was told to no screen: it reaches
      // this one now, as any later change would.
      // The changes still pending over them too.
      yield* following.catchUp(now().screen, request.info.afterAction)
      yield* optimism.catchUp
    })

    /** The renderer may return long after it drew (a transition), and the screen have
     * failed to be drawn again by then: nothing is mounted or started for one that is
     * gone, and the navigation settles all the same. */
    const settled = (patch: Publication["patch"], after: Effect.Effect<unknown>) =>
      Effect.gen(function* () {
        const stays = Effect.sync(() => now().screen.screenId === patch.screen.screenId)
        yield* Effect.when(timing.measure(syncScreen(patch), "screen-sync", id), stays)
        const mine = (yield* lastShown) === id
        yield* journal.write({
          _tag: "NavigationEnded",
          navigation: id,
          outcome: "committed",
          screen: mine ? now().screen._tag : patch.screen._tag,
        })
        yield* settle(request.info, Result.succeed({ _tag: "Committed", href }))
        yield* Effect.when(after, stays)
      })

    const drawing = ({ patch, after, reason }: Publication): Effect.Effect<CommitOutcome> =>
      Effect.gen(function* () {
        yield* publishWith(({ origin }) =>
          Option.map(
            Option.filter(Option.fromNullOr(origin), (origin) => origin.id === id),
            (origin) => ({
              origin: { ...origin, phase: "committing" as const },
            }),
          ),
        )
        const drawn = yield* timing.measure(
          draw(
            () => ({
              linkFailure: null,
              source: "network",
              runs: pendingRuns(now()),
              ...patch,
              navigation: id,
              pending: others(now().pending, id),
              // Drawn: it settled. A newer one under way stays.
              origin: others(now().origin, id),
            }),
            request,
            id,
            reason,
          ),
          "screen-publish",
          id,
        )
        // Not drawn: a newer navigation took the screen while this one was being drawn.
        const outcome = Bool.match(reason === "reused", {
          onTrue: () => "reused" as const,
          onFalse: () => "replaced" as const,
        })
        return yield* Bool.match(drawn, {
          onTrue: () => Effect.as(settled(patch, after), outcome),
          onFalse: () => superseded,
        })
      })

    /** A render that failed: it lets go, and a defect is drawn at its committed
     * address if it still has the screen. A broken error view cannot prevent delivery
     * of the original defect. */
    const broken = (cause: Cause.Cause<never>) =>
      Effect.gen(function* () {
        yield* releasing(id).pipe(Effect.ignoreCause)
        const mine = (yield* lastShown) === id
        yield* Effect.forEach(
          Option.toArray(Option.filter(page, () => mine)),
          (at) => drawDefect(id, request.url, at, cause),
          { discard: true },
        )
        yield* breakOperation(request.info, cause)
      })

    // Resolve the page and all jobs that capture its id only after winning
    // the render. An older decision can publish until this point.
    return (prepare: Effect.Effect<Publication>): Commit => ({
      _tag: "Commit",
      render: Effect.gen(function* () {
        const newer = yield* claimScreen(id)
        return yield* Bool.match(newer, {
          onTrue: () => superseded,
          onFalse: () => Effect.andThen(endScreenWork, Effect.flatMap(prepare, drawing)),
        })
      }).pipe(
        Effect.onError((cause) =>
          Bool.match(Cause.hasInterruptsOnly(cause), {
            onTrue: () => Effect.andThen(Effect.ignoreCause(releasing(id)), abortAttempt(request.info, href)),
            onFalse: () => broken(cause),
          }),
        ),
      ),
      // The browser never commits it (aborted once its precommit handler had
      // resolved): its render never runs, and it is told here instead.
      abandon: releasing(id).pipe(Effect.ensuring(abortAttempt(request.info, href))),
    })
  }
  return CommitSteps.of({ commits, drawDefect })
})

/** How one navigation commits a screen and the work that follows it: given what
 * prepares its publication, the commit the history renders. */
export type Committing = (prepare: Effect.Effect<Publication>) => Commit

/** How each navigation commits: `page` is the route the address leads to, if it leads
 * to one, and `branch` the levels of it that load. */
export type Commits = (
  request: NavigationRequest,
  id: NavigationId,
  page: Option.Option<Match>,
  branch: ReadonlyArray<Found>,
) => Committing

interface CommitService {
  readonly commits: Commits
  /** Draws what the renderer threw as the failure of the route `at`. */
  readonly drawDefect: (id: NavigationId, url: URL, at: FailedAt, cause: Cause.Cause<never>) => Effect.Effect<void>
}

/** How each navigation commits, for the decisions that end in one. */
export class CommitSteps
  extends /*#__PURE__*/ Context.Service<CommitSteps, CommitService>()("adeptus/router/CommitSteps") {}

export const piece = /*#__PURE__*/ Wiring.piece(CommitSteps, make())

/** The piece made alone, as a Layer. */
export const layer = /*#__PURE__*/ Wiring.layer(piece)
