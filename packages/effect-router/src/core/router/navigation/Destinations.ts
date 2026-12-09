import { Array as Arr, Boolean as Bool, Cause, Effect, Match as Matching, Option, Result, Scope } from "effect"
import type { NavigationId } from "../../Ids"
import { RedirectLoop } from "../../errors"
import type { Decision, NavigationRequest } from "../../../navigation/Navigation"
import type { StoreShape } from "../../store/Store"
import { address, dataKeyOf } from "../reads/Addresses"
import type { Arrivals, Destination } from "./Arrivals"
import type { Availability } from "../reads/Availability"
import type { BranchRead, ChainLoaded } from "../reads/BranchReads"
import type { Branches } from "../session/Branches"
import type { Commits } from "./Commits"
import type { Drawing } from "../screen/Drawing"
import type { EntryRetention } from "../history/EntryRetention"
import * as Expiries from "./Expiries"
import { loadErrorOf, placementOf } from "../screen/Failures"
import type { Following } from "../resources/Following"
import type { Generation } from "../session/Generations"
import type { Operations } from "./Operations"
import { MAX_REDIRECTS } from "./Redirects"
import type { Redirects } from "./Redirects"
import type { Screens } from "../screen/Screens"
import type { Found } from "../screen/State"

// Decides a navigation to a route whose address decoded: its guards, outermost to the
// page, then its data and its views, each step ending the decision or leading to the next.

const cancel: Decision = { _tag: "Cancel" }

export const make = <Services>(deps: {
  readonly store: StoreShape
  readonly generation: () => Generation
  readonly screens: Pick<Screens, "publishFailure" | "failed">
  readonly operations: Pick<Operations, "settle">
  readonly branches: Pick<Branches<Services>, "guardBranch">
  readonly entryRetention: Pick<EntryRetention, "fromEntry">
  readonly availability: Pick<Availability, "forced" | "keepsThroughReload">
  readonly following: Pick<Following, "listenBeforeCommit" | "refreshBehind" | "turn">
  readonly drawing: Pick<Drawing, "prepare">
  readonly commits: Commits
  readonly redirects: Redirects
  readonly arrivals: Arrivals
  readonly loadChain: (branch: BranchRead) => Effect.Effect<ChainLoaded>
}) => {
  const { store, arrivals } = deps
  const { publishFailure, failed } = deps.screens
  const { prepare } = deps.drawing

  /** Refused, or redirects that go round: the failure of the route whose guard
   * refused, at its origin or its destination as a load's would be. */
  const refusedAt = (to: Destination, at: Found, cause: Cause.Cause<unknown>): Effect.Effect<Decision> => {
    const error = loadErrorOf(at.route.id, cause)
    return Bool.match(to.staysAtOrigin(at, error), {
      onTrue: () =>
        Effect.gen(function*() {
          const publication = yield* publishFailure({ linkFailure: { href: to.href, key: Option.getOrNull(to.request.key), error } })
          yield* deps.operations.settle(to.request.info, Result.fail(publication))
          return cancel
        }),
      onFalse: () =>
        Effect.andThen(
          Effect.ignore(prepare({ routeIds: [at.route.id], state: "error" })),
          Effect.sync(() => to.commit({ screen: failed(to.url, at, error, []) }, Effect.void, false)),
        ),
    })
  }

  /** Its guards let it open: what it draws, and when. */
  const opened = (to: Destination, keys: Set<string>): Effect.Effect<Decision> =>
    Effect.gen(function*() {
      const { request, url, found, layouts, first, reloads } = to
      // Back, Forward, a reload and the first screen of a document can draw what the
      // entry kept, and load it again behind it.
      const restored = yield* Bool.match(request.deferred, {
        onTrue: () => Effect.succeedNone,
        onFalse: () => deps.entryRetention.fromEntry(found, url, request.entryState),
      })
      // A route that persists: a reload draws what is held (memory, store or entry)
      // and loads behind it, instead of waiting for the network. Which reads a reload
      // forces is judged as the wait for the first screen judges it (`Availability`).
      const keeps = !request.deferred && (Option.isSome(restored) || (yield* deps.availability.keepsThroughReload(found, url)))
      const activation = { reloads, keeps, first }
      const force = deps.availability.forced(found, url, activation) || Option.isSome(request.formData)
      const load = (pageForce: boolean) => deps.loadChain({
        layouts, found, url, first, formData: request.formData, keys,
        received: to.expiries.receive, pageForce, layoutForce: (layout) => deps.availability.forced(layout, url, activation), restored,
      })
      // An immediate commit moves the URL now, unless the cache already has the
      // data. Back, Forward and reload always wait.
      const now = found.route.commitWhen === "immediate" && request.deferred && !force &&
        (Option.isSome(found.keyError) || Option.isNone(store.peek(to.pageKey)))
      return yield* Bool.match(now, {
        onTrue: () => arrivals.immediate(to, load),
        onFalse: () => arrivals.waited(to, load, force, restored),
      })
    })

  return Effect.fnUntraced(function*(
    request: NavigationRequest,
    id: NavigationId,
    attempt: Scope.Scope,
    layouts: ReadonlyArray<Found>,
    found: Found,
  ): Effect.fn.Return<Decision> {
    const { url } = request
    const href = address(url)
    const branch = [...layouts, found]
    // A sibling loader, a view or the browser's commit can outlive the cache's idle
    // period. Keep claims until the screen that follows these keys is on display.
    const keys = new Set(branch.filter((at) => Option.isNone(at.keyError)).map((at) => dataKeyOf(at, url)))
    const expiries = Expiries.make({ following: deps.following, generation: deps.generation, branch })
    const to: Destination = {
      request,
      id,
      url,
      href,
      found,
      layouts,
      pageKey: dataKeyOf(found, url),
      first: request.initial === true,
      reloads: request.kind === "reload",
      commit: deps.commits(request, id, Option.some(found), branch),
      expiries,
      retainInputs: () => store.retainWhile((key) => keys.has(key)),
      staysAtOrigin: (at, error) => request.deferred && placementOf(at, error) === "origin",
    }
    yield* Scope.provide(attempt)(Effect.andThen(to.retainInputs(), expiries.listen()))
    const redirects = (request.info.redirects ?? 0) + 1

    // Guards first, outermost to the page: nothing of the branch is read before they
    // let it open. A redirect leads elsewhere; a refusal is a failure of the route
    // whose guard refused.
    return yield* Matching.valueTags(yield* deps.branches.guardBranch(branch, url, attempt, to.first), {
      Open: () => opened(to, keys),
      Refused: (refused) =>
        refusedAt(to, Option.getOrElse(Arr.findFirst(branch, (candidate) => candidate.route === refused.at), () => found), refused.cause),
      Redirect: (redirect) => {
        const target = new URL(redirect.href, url)
        return Bool.match(redirects <= MAX_REDIRECTS && address(target) !== href, {
          onTrue: () => deps.redirects(request, id, redirects, target),
          onFalse: () => refusedAt(to, found, Cause.die(new RedirectLoop({ href, redirects }))),
        })
      },
    })
  })
}

export type Destinations = ReturnType<typeof make>
