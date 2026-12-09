import { Array as Arr, Boolean as Bool, Deferred, Effect, Option, Scope } from "effect"
import { Navigation } from "../../navigation/Navigation"
import type { NavigationId } from "../Ids"
import { isDecoded, match, matchChain } from "../Route"
import type { MountedRoute } from "../Route"
import { Store } from "../Store"
import { detached } from "../services"
import { dataKeyOf } from "./Addresses"
import { branchOf, dataCodecOf, queryAt } from "./Loads"
import type * as Navigations from "./Navigations"
import { rendering } from "./Navigations"
import type * as Persistence from "./Persistence"
import type * as Shipped from "./Shipped"
import type { Found } from "./State"

/** Decides the document's first screen, and says when it is drawn. */
export const make = Effect.fnUntraced(function*<Services>(deps: {
  readonly routes: ReadonlyArray<MountedRoute>
  readonly initialUrl: URL
  /** Numbered before the history was listened to: whatever came after it is newer. */
  readonly firstId: NavigationId
  readonly navigations: Pick<Navigations.Navigations<Services>, "decideAs" | "ownRequest">
  readonly persistence: Persistence.Persistence<Services>
  readonly shipped: Shipped.Shipped
}) {
  const backend = yield* Navigation
  const store = yield* Store
  const scope = yield* Scope.Scope
  const { routes, initialUrl, firstId } = deps
  const { decideAs, ownRequest } = deps.navigations
  const { keptData } = deps.persistence
  const { failedForFirst, onceForFirst } = deps.shipped
  // The first screen of the document. With data its entry kept (a reload, a
  // traversal into a fresh document) that is drawn at once and loaded again
  // behind it, so the router waits for it here: nothing reaches the network.
  // With nothing kept (an address typed or followed from elsewhere) the router
  // starts on the Loading screen, which an outlet draws as the route's
  // loadingView, and the data replaces it when it comes.
  // Numbered before the history was listened to (`firstId`): whatever came after it is newer.
  const firstDrawn = yield* Deferred.make<void>()
  yield* Effect.addFinalizer(() => Effect.andThen(Effect.sync(() => onceForFirst.clear()), Deferred.interrupt(firstDrawn)))

  const first = decideAs({ ...ownRequest(backend.activation()), url: initialUrl, initial: true }, firstId).pipe(
    Effect.flatMap(rendering),
    // The server's no-store answers were for this decision alone: they go however it ends.
    Effect.onExit((exit) => Effect.andThen(Effect.sync(() => onceForFirst.clear()), Deferred.done(firstDrawn, exit))),
  )
  // Kept: in the entry, or in the store's storage (a reload over sessionStorage
  // or localStorage). Either is drawn without the network, so it is waited for.
  /** Whether every level of the first screen's branch can be drawn without the network. */
  const branchAtHand = Effect.flatMap(matchChain(routes, initialUrl), (chain) =>
    Effect.forEach(Option.getOrElse(Option.flatMap(chain, branchOf), (): ReadonlyArray<Found> => []), (at) => {
      const key = dataKeyOf(at, initialUrl)
      return Bool.match(onceForFirst.has(key) || failedForFirst.has(key), {
        onTrue: () => Effect.succeed(true),
        onFalse: () =>
          Option.match(dataCodecOf(at, initialUrl), {
            onNone: () => Effect.succeed(false),
            onSome: (codec) => store.holds(key, codec),
          }),
      })
    })).pipe(Effect.map(Arr.every((held) => held)))
  const kept = yield* Option.match(Option.filter(yield* match(routes, initialUrl), isDecoded), {
    onNone: () => Effect.succeed(false),
    onSome: (found) =>
      Effect.gen(function*() {
        return Option.isSome(yield* keptData(found, initialUrl, backend.currentState())) ||
          // Its failure, shipped by a server's render: drawn without the network too.
          failedForFirst.has(dataKeyOf(found, initialUrl)) ||
          // The server's no-store answer, with every level of the branch at hand: the
          // first screen is decided from them, so the first drawing is that screen.
          (onceForFirst.has(dataKeyOf(found, initialUrl)) && (yield* branchAtHand)) ||
          // In the store already (hydrated from a server's render), or in its storage.
          ((found.route.persists || Option.isSome(queryAt(found, initialUrl))) &&
            (yield* store.holds(dataKeyOf(found, initialUrl), Option.getOrUndefined(dataCodecOf(found, initialUrl)))))
      }),
  })
  yield* Bool.match(kept, {
    onTrue: () => first,
    // Not waited for: it outlives the span the router is made under.
    onFalse: () => Effect.forkIn(detached(first), scope),
  })
  return firstDrawn
})
