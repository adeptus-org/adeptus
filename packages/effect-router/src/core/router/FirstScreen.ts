import { Boolean as Bool, Deferred, Effect, Option, Scope } from "effect"
import { Navigation } from "../../navigation/Navigation"
import type { NavigationId } from "../Ids"
import { isDecoded, matchChain } from "../Route"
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
  const { first: shippedFirst } = deps.shipped
  // The first screen of the document. With data its entry kept (a reload, a
  // traversal into a fresh document) that is drawn at once and loaded again
  // behind it, so the router waits for it here: nothing reaches the network.
  // With nothing kept (an address typed or followed from elsewhere) the router
  // starts on the Loading screen, which an outlet draws as the route's
  // loadingView, and the data replaces it when it comes.
  // Numbered before the history was listened to (`firstId`): whatever came after it is newer.
  const firstDrawn = yield* Deferred.make<void>()
  yield* Effect.addFinalizer(() => Effect.andThen(Effect.sync(shippedFirst.end), Deferred.interrupt(firstDrawn)))

  const first = decideAs({ ...ownRequest(backend.activation()), url: initialUrl, initial: true }, firstId).pipe(
    Effect.flatMap(rendering),
    // The server's no-store answers were for this decision alone: they go however it ends.
    Effect.onExit((exit) => Effect.andThen(Effect.sync(shippedFirst.end), Deferred.done(firstDrawn, exit))),
  )
  // At hand: in the entry, in the store's storage (a reload over sessionStorage or
  // localStorage), or shipped by a server's render. A first screen whose every level is
  // at hand is drawn without the network, so it is waited for; one with any level
  // still to load is not, and the router is handed over at once.
  /** Whether a level's data is in the store, or in its storage, for a level that keeps it there. */
  const stored = (at: Found) =>
    Bool.match(at.route.persists || Option.isSome(queryAt(at, initialUrl)), {
      onTrue: () => store.holds(dataKeyOf(at, initialUrl), Option.getOrUndefined(dataCodecOf(at, initialUrl))),
      onFalse: () => Effect.succeed(false),
    })
  /** Whether a server's render answered the level for this first screen: its no-store
   * answer, or its failure, ready to draw. */
  const shippedNow = (at: Found) =>
    Option.isSome(shippedFirst.onceOf(dataKeyOf(at, initialUrl))) || Option.isSome(shippedFirst.failureOf(dataKeyOf(at, initialUrl)))
  /** The page: also what its history entry kept of it. */
  const pageAtHand = (page: Found) =>
    Effect.gen(function*() {
      return shippedNow(page) || Option.isSome(yield* keptData(page, initialUrl, backend.currentState())) || (yield* stored(page))
    })
  const layoutAtHand = (at: Found) => Bool.match(shippedNow(at), { onTrue: () => Effect.succeed(true), onFalse: () => stored(at) })
  const kept = yield* Effect.flatMap(matchChain(routes, initialUrl), (chain) =>
    Option.match(Option.filter(Option.map(chain, (chain) => chain.page), isDecoded), {
      onNone: () => Effect.succeed(false),
      onSome: (page) =>
        Effect.gen(function*() {
          const layouts = Option.getOrElse(Option.map(Option.flatMap(chain, branchOf), (branch) => branch.slice(0, -1)), (): ReadonlyArray<Found> => [])
          return (yield* pageAtHand(page)) && (yield* Effect.forEach(layouts, layoutAtHand)).every((held) => held)
        }),
    }))
  yield* Bool.match(kept, {
    onTrue: () => first,
    // Not waited for: it outlives the span the router is made under.
    onFalse: () => Effect.forkIn(detached(first), scope),
  })
  return firstDrawn
})
