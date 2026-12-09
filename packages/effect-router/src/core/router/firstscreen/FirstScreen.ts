import { Boolean as Bool, Deferred, Effect, Option, Scope } from "effect"
import { Navigation } from "../../../navigation/Navigation"
import type { NavigationId } from "../../Ids"
import { isDecoded, matchChain } from "../../route/Route"
import type { MountedRoute } from "../../route/Route"
import { detached } from "../../effect/services"
import type * as Availability from "../reads/Availability"
import { dataKeyOf } from "../reads/Addresses"
import { branchOf } from "../reads/Loads"
import type * as Navigations from "../navigation/Navigations"
import { rendering } from "../navigation/Navigations"
import type * as EntryRetention from "../history/EntryRetention"
import type * as Shipped from "./Shipped"
import type { Found } from "../screen/State"

/** Decides the document's first screen, and says when it is drawn. */
export const make = Effect.fnUntraced(function*<Services>(deps: {
  readonly routes: ReadonlyArray<MountedRoute>
  readonly initialUrl: URL
  /** Numbered before the history was listened to: whatever came after it is newer. */
  readonly firstId: NavigationId
  readonly navigations: Pick<Navigations.Navigations<Services>, "decideAs" | "ownRequest">
  readonly entryRetention: EntryRetention.EntryRetention
  readonly shipped: Shipped.Shipped
  readonly availability: Availability.Availability
}) {
  const backend = yield* Navigation
  const scope = yield* Scope.Scope
  const { routes, initialUrl, firstId } = deps
  const { decideAs, ownRequest } = deps.navigations
  const { fromEntry } = deps.entryRetention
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

  const request = { ...ownRequest(backend.activation()), url: initialUrl, initial: true }
  const first = decideAs(request, firstId).pipe(
    Effect.flatMap(rendering),
    // The server's no-store answers were for this decision alone: they go however it ends.
    Effect.onExit((exit) => Effect.andThen(Effect.sync(shippedFirst.end), Deferred.done(firstDrawn, exit))),
  )
  // At hand: in the entry, in memory or the store's storage, or shipped by a server's
  // render, and not a read this activation forces to the network (`Availability`, as
  // the decision itself judges it). A first screen whose every level is at hand is
  // drawn without the network, so it is waited for; one with any level still to load
  // is not, and the router is handed over at once.
  const { atHand, held } = deps.availability
  const kept = yield* Effect.flatMap(matchChain(routes, initialUrl), (chain) =>
    Option.match(Option.filter(Option.map(chain, (chain) => chain.page), isDecoded), {
      onNone: () => Effect.succeed(false),
      onSome: (page) =>
        Effect.gen(function*() {
          const layouts = Option.getOrElse(Option.map(Option.flatMap(chain, branchOf), (branch) => branch.slice(0, -1)), (): ReadonlyArray<Found> => [])
          // The page: also what its history entry kept of it, which a page that
          // persists draws through a reload.
          const restored = yield* fromEntry(page, initialUrl, backend.currentState())
          const inEntry = Option.isSome(restored)
          const keeps = page.route.persists && (inEntry || (yield* held(page, initialUrl)))
          const activation = { reloads: request.kind === "reload", keeps, first: true }
          // A layout under the page's own key is drawn from the entry too.
          const levels = yield* Effect.forEach(layouts, (at) =>
            Bool.match(Option.exists(restored, (restored) => restored.key === dataKeyOf(at, initialUrl)), {
              onTrue: () => Effect.succeed(true),
              onFalse: () => atHand(at, initialUrl, activation),
            }))
          return (inEntry || (yield* atHand(page, initialUrl, activation))) && levels.every((ready) => ready)
        }),
    }))
  yield* Bool.match(kept, {
    onTrue: () => first,
    // Not waited for: it outlives the span the router is made under.
    onFalse: () => Effect.forkIn(detached(first), scope),
  })
  return firstDrawn
})
