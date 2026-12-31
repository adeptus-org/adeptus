import { Array as Arr, Boolean as Bool, Cause, Context, Effect, Match as Matching, Option, Result, Scope } from "effect"
import { intentOf } from "../../route/Actions"
import { fromPorts } from "../../store/Store"
import { ScreenState } from "../screen/Screens"
import { NavigationOperations } from "./Operations"
import { BranchAccess } from "../session/Branches"
import { EntryHistory } from "../history/EntryRetention"
import { LevelAvailability } from "../reads/Availability"
import { DestinationExpiries } from "./Expiries"
import { ScreenDrawing } from "../screen/Drawing"
import { CommitSteps, terminal } from "./Commits"
import { Redirecting } from "./Redirects"
import { ScreenArrivals } from "./Arrivals"
import { ChainReads } from "../reads/BranchReads"
import type { NavigationId } from "../../Ids"
import { RedirectLoop } from "../../errors"
import type { Decision, NavigationRequest } from "../../Navigation"
import { address, dataKeyOf } from "../reads/Addresses"
import type { Destination } from "./Arrivals"
import { loadErrorOf, placementOf } from "../screen/Failures"
import { MAX_REDIRECTS } from "./Redirects"
import type { Found } from "../screen/State"
import { ScreenNames } from "../screen/ScreenNames"
import * as Wiring from "../../effect/Wiring"

// Decides a navigation to a route whose address decoded: its guards, outermost to the
// page, then its data and its views, each step ending the decision or leading to the next.

const cancel: Decision = { _tag: "Cancel" }

/** Decides a navigation to a route whose address decoded: its guards, outermost to
 * the page, then its data and its views. */
export type Destinations = (
  request: NavigationRequest,
  id: NavigationId,
  attempt: Scope.Scope,
  layouts: ReadonlyArray<Found>,
  found: Found,
) => Effect.Effect<Decision>

export const make = /*#__PURE__*/ Effect.fnUntraced(function* () {
  const store = yield* fromPorts
  const { now, publishFailure } = yield* ScreenState
  const { failed } = yield* ScreenNames
  const { settle } = yield* NavigationOperations
  const { openBranch } = yield* BranchAccess
  const entryRetention = yield* EntryHistory
  const availability = yield* LevelAvailability
  const { forBranch } = yield* DestinationExpiries
  const { prepare } = yield* ScreenDrawing
  const { commits } = yield* CommitSteps
  const { follow: redirectTo } = yield* Redirecting
  const arrivals = yield* ScreenArrivals
  const { loadChain } = yield* ChainReads

  /** Refused, or redirects that go round: the failure of the route whose guard
   * refused, at its origin or its destination as a load's would be. */
  const refusedAt = (to: Destination, at: Found, cause: Cause.Cause<unknown>): Effect.Effect<Decision> => {
    const error = loadErrorOf(at.route.id, cause)
    return Bool.match(to.staysAtOrigin(at, error), {
      onTrue: () =>
        Effect.gen(function* () {
          const { id, href, request } = to
          const key = Option.getOrNull(request.key)
          // A guard refuses before the navigation is marked pending: what started it, and
          // whatever failed before, is told here. A newer navigation under way stays.
          const publication = yield* publishFailure({
            linkFailure: { href, key, error },
            origin: Option.getOrElse(
              Option.filter(Option.fromNullOr(now().origin), (origin) => origin.id > id),
              () => ({ id, phase: "failed" as const, href, key, source: request.source, error }),
            ),
          })
          yield* settle(to.request.info, Result.fail(publication))
          return cancel
        }),
      onFalse: () =>
        Effect.as(
          Effect.ignore(prepare({ routeIds: [at.route.id], state: "error" })),
          to.commit(terminal("failed", () => failed(to.url, at, error, []))),
        ),
    })
  }

  /** Its guards let it open: what it draws, and when. */
  const opened = (to: Destination, keys: Set<string>): Effect.Effect<Decision> =>
    Effect.gen(function* () {
      const { request, url, found, layouts, first, reloads } = to
      // A POST can be checked at both submit and navigate. Only the unclaimed
      // navigation reaches the loader, so report a missing action intent here once.
      if (
        Option.isSome(request.formData) &&
        Option.isNone(intentOf(request.formData.value)) &&
        [found, ...layouts].some(({ route }) => Object.keys(route.actionsOf).length > 0)
      ) {
        yield* Effect.logWarning(
          "Adeptus received a POST without an intent on a route with actions. No action ran. Pass page.intent(name) to the submit button and use form.requestSubmit(button) for programmatic submission.",
        )
      }
      // Back, Forward, a reload and the first screen of a document can draw what the
      // entry kept, and load it again behind it.
      const restored = yield* Bool.match(request.deferred, {
        onTrue: () => Effect.succeedNone,
        onFalse: () => entryRetention.fromEntry(found, url, request.entryState),
      })
      // A route that persists: a reload draws what is held (memory, store or entry)
      // and loads behind it, instead of waiting for the network. Which reads a reload
      // forces is judged as the wait for the first screen judges it (`Availability`).
      const keeps =
        !request.deferred && (Option.isSome(restored) || (yield* availability.keepsThroughReload(found, url)))
      const activation = { reloads, keeps, first }
      const afterAction = request.info.afterAction
      const force = afterAction || availability.forced(found, url, activation) || Option.isSome(request.formData)
      const load = (pageForce: boolean) =>
        loadChain({
          layouts,
          found,
          url,
          first,
          formData: request.formData,
          keys,
          received: to.expiries.receive,
          afterAction,
          revalidateInputs: request.info.revalidateInputs === true,
          pageForce,
          layoutForce: (layout) => afterAction || availability.forced(layout, url, activation),
          restored,
          entryState: request.deferred ? undefined : request.entryState,
        })
      // An immediate commit moves the URL now, unless the cache already has the
      // data. Back, Forward and reload always wait.
      const now =
        found.route.commitWhen === "immediate" &&
        request.deferred &&
        !force &&
        (Result.isFailure(found.prepared) || Option.isNone(store.peek(to.pageKey)))
      return yield* Bool.match(now, {
        onTrue: () => arrivals.immediate(to, load),
        onFalse: () => arrivals.waited(to, load, force, restored),
      })
    })

  return DestinationDecisions.of(
    Effect.fnUntraced(function* (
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
      const keys = new Set<string>(branch.filter((at) => Result.isSuccess(at.prepared)).map((at) => dataKeyOf(at, url)))
      const expiries = yield* forBranch(branch)
      const redirects = request.info.redirects + 1
      const to: Destination = {
        request,
        id,
        url,
        href,
        found,
        layouts,
        pageKey: dataKeyOf(found, url),
        first: request.initial,
        reloads: request.kind === "reload",
        commit: commits(request, id, Option.some(found), branch),
        expiries,
        retainInputs: () => store.retainWhile((key) => keys.has(key)),
        // A successful write can have removed the origin. If the new screen
        // cannot load, show its error at the destination as a native POST would.
        staysAtOrigin: (at, error) =>
          !request.info.afterAction && request.deferred && placementOf(at, error) === "origin",
        leadsTo: (redirect) => {
          const target = new URL(redirect.href, url)
          return Bool.match(redirects <= MAX_REDIRECTS && address(target) !== href, {
            onTrue: () => Result.succeed({ to: target, status: redirect.status }),
            onFalse: () => Result.fail(new RedirectLoop({ href, redirects })),
          })
        },
        // A URL that has moved cannot be held: what follows takes its entry.
        follow: (target, moved) =>
          redirectTo({ ...request, deferred: request.deferred && !moved }, id, redirects, target),
      }
      yield* Scope.provide(attempt)(Effect.andThen(to.retainInputs(), expiries.listen()))

      // Guards first, outermost to the page: nothing of the branch is read before they
      // let it open. A redirect leads elsewhere; a refusal is a failure of the route
      // whose guard refused.
      return yield* Matching.valueTags(yield* openBranch(branch, url, attempt, to.first), {
        Open: () => opened(to, keys),
        Refused: (refused) =>
          refusedAt(
            to,
            Option.getOrElse(
              Arr.findFirst(branch, (candidate) => candidate.route === refused.at),
              () => found,
            ),
            refused.cause,
          ),
        Redirect: (redirect) =>
          Result.match(to.leadsTo(redirect), {
            onSuccess: (target) => to.follow(target, false),
            onFailure: (loop) => refusedAt(to, found, Cause.die(loop)),
          }),
      })
    }),
  )
})

/** How a destination a route leads to is decided: guarded, read and drawn. */
export class DestinationDecisions
  extends /*#__PURE__*/ Context.Service<DestinationDecisions, Destinations>()("adeptus/router/DestinationDecisions") {}

export const piece = /*#__PURE__*/ Wiring.piece(DestinationDecisions, make())
