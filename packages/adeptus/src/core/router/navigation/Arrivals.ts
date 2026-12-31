import {
  Array as Arr,
  Boolean as Bool,
  Cause,
  Context,
  Effect,
  Fiber,
  Match as Matching,
  Option,
  Ref,
  Result,
  Scope,
} from "effect"
import type { DataKey, NavigationId, ScreenId } from "../../Ids"
import * as RouterTiming from "../../inspector/RouterTiming"
import { LoadDefect } from "../../errors"
import type { RedirectLoop, ViewUnavailable } from "../../errors"
import type { Redirect } from "../../route/Redirect"
import type { Led } from "./Redirects"
import { redirectIn } from "../screen/Failures"
import { redirectedAnew } from "../../Navigation"
import type { Decision, NavigationRequest } from "../../Navigation"
import { pageIdentity } from "../screen/Identity"
import { sameMatch } from "../screen/Matches"
import { levelRead } from "../reads/BranchReads"
import type { ChainLoaded } from "../reads/BranchReads"
import { Revalidation, type BranchAnswer } from "../reads/Shapes"
import { CommitSteps, type Committing } from "./Commits"
import type { Restored } from "../history/EntryRetention"
import type { Expiries } from "./Expiries"
import { others } from "./Holds"
import { MatchHolds } from "../session/MatchHolds"
import { isScreen, loadedAgain, partAt, sameLayout } from "../screen/Parts"
import { dataKeyOf } from "../reads/Addresses"
import * as ScreenViews from "../screen/ScreenViews"
import { layoutsOf } from "../screen/State"
import type { Found, LayoutScreen, OriginErrorData, ScreenData, Source } from "../screen/State"
import { EngineConfig } from "../Config"
import { ScreenState } from "../screen/Screens"
import { ScreenDrawing } from "../screen/Drawing"
import { NavigationOperations } from "./Operations"
import { ScreenResources } from "../resources/Resources"
import { Refresh, Refreshing } from "../resources/Refresh"
import { ResourceRevalidation } from "../resources/ResourceRevalidation"
import { LevelAvailability } from "../reads/Availability"
import { ScreenNames } from "../screen/ScreenNames"
import { fromPorts } from "../../store/Store"
import * as Wiring from "../../effect/Wiring"

// A navigation whose guards let it open: when it moves the URL, what it waits for,
// and the screen it draws once its data and its views are here.

const cancel: Decision = { _tag: "Cancel" }

/** One navigation to a route whose address decoded, as its arrival sees it. */
export interface Destination {
  readonly request: NavigationRequest
  readonly id: NavigationId
  readonly url: URL
  /** The address it leads to, as screens are told apart. */
  readonly href: string
  readonly found: Found
  readonly layouts: ReadonlyArray<Found>
  /** The page's data key. */
  readonly pageKey: DataKey
  /** The first screen of the document. */
  readonly first: boolean
  readonly reloads: boolean
  readonly commit: Committing
  readonly expiries: Expiries
  /** Holds the claims on the destination's keys while the scope lasts. */
  readonly retainInputs: () => Effect.Effect<void, never, Scope.Scope>
  /** Whether a failure stays where the navigation started: the URL has not moved yet,
   * and its route draws that error at its origin. */
  readonly staysAtOrigin: (at: Found, error: OriginErrorData) => boolean
  /** Where a redirect leads from here: an address, or that its redirects go round. */
  readonly leadsTo: (redirect: Pick<Redirect, "href" | "status">) => Result.Result<Led, RedirectLoop>
  /** The navigation on to where a redirect leads, in place of this one. `moved`: the
   * URL is at this address already (an immediate commit), so that one takes its entry. */
  readonly follow: (target: Led, moved: boolean) => Effect.Effect<Decision>
}

/** Reads the destination's branch: its page forced or not. */
export type Load = (pageForce: boolean) => Effect.Effect<ChainLoaded>

/** The layouts on screen that the destination has too, outermost first, down to the
 * first it does not: ready already, they stay drawn around its loading view. */
export const sharedLayouts = (
  screen: ScreenData,
  to: Pick<Destination, "layouts" | "url">,
): ReadonlyArray<LayoutScreen> =>
  Arr.takeWhile(Arr.zip(layoutsOf(screen), to.layouts), ([shown, layout]) =>
    sameLayout(shown, {
      routeId: layout.route.id,
      key: dataKeyOf(layout, to.url),
      scoped: Option.isSome(layout.route.provides),
      params: layout.params,
    }),
  ).map(([shown]) => shown)

/** How a destination arrives: drawn at once, or once its reads are in. */
export interface Arrivals {
  /** An immediate commit moves the URL now and loads in place. */
  readonly immediate: (to: Destination, load: Load) => Effect.Effect<Decision>
  /** A navigation that waits for its data before it moves the URL (a deferred
   * commit), or that already moved it and waits to draw (Back, a reload). */
  readonly waited: (
    to: Destination,
    load: Load,
    force: boolean,
    restored: Option.Option<Restored>,
  ) => Effect.Effect<Decision>
}

export const make = /*#__PURE__*/ Effect.fnUntraced(function* () {
  const { server } = yield* EngineConfig
  const { now, publish, publishScreen, publishFailure, behindScreen, lastShown } = yield* ScreenState
  const { loading, failed, nextScreen } = yield* ScreenNames
  const { prepare, show } = yield* ScreenDrawing
  const { settle } = yield* NavigationOperations
  const { drawDefect } = yield* CommitSteps
  const { readyScreen } = yield* ScreenResources
  const { hold } = yield* MatchHolds
  const { refreshBehind } = yield* Refreshing
  const { revalidate } = yield* ResourceRevalidation
  const { fromRender } = yield* LevelAvailability
  const store = yield* fromPorts
  const timing = yield* RouterTiming.make
  const scope = yield* Scope.Scope
  // The newest navigation that has marked its pending and origin: which one may mark
  // them, apart from which one drew the screen (`shown`).
  const marked = yield* Ref.make(0)

  // The views of the screen it leads to get ready beside its data; the commit waits
  // for both. A failure drawn at the destination needs the error's view.
  const prepareError = (at: Found, held: ReadonlyArray<LayoutScreen>) =>
    Effect.ignore(prepare({ routeIds: [...held.map((layout) => layout.routeId), at.route.id], state: "error" }))

  /** What a level's failure is to the navigation: where its load led (`Route.redirect`
   * in a load of its own), or the failure to draw: its own, or that its redirects go round. */
  const ledBy = (to: Destination, at: Found, error: OriginErrorData): Result.Result<Led, OriginErrorData> =>
    Option.match(redirectIn(error), {
      onNone: () => Result.fail(error),
      onSome: (redirect) =>
        Result.mapError(
          to.leadsTo(redirect),
          (loop): OriginErrorData => new LoadDefect({ routeId: at.route.id, cause: Cause.die(loop) }),
        ),
    })

  /** Tells whoever asked (a server) which read each level of a screen is drawn with:
   * its layouts that loaded, and its page if it did. */
  const tellReads = (to: Destination, screenId: ScreenId, chain: ChainLoaded, answer: Option.Option<BranchAnswer>) =>
    Effect.sync(() => {
      if (Option.isSome(server)) {
        server.value.onScreenReads(screenId, [
          ...chain.reads,
          ...Option.toArray(Option.map(answer, (answer) => levelRead(to.found.route.id, to.pageKey, answer))),
        ])
      }
    })

  /** A failed confirmation belongs to the match that projected it. Use the live
   * ancestors, which may have received their own answers while it was pending. */
  const recheck = (
    to: Destination,
    chain: ChainLoaded,
    at: Found,
    key: DataKey,
    page: Option.Option<ScreenId>,
    source: Source,
  ) => {
    if (chain.early.revalidations.has(key)) return Effect.void
    const ancestors = (screen: ScreenData) =>
      Option.map(partAt(screen, at, page), () => Arr.takeWhile(layoutsOf(screen), (layout) => !sameMatch(layout, at)))
    const policy = Bool.match(source === "placeholder", {
      onFalse: () => Revalidation.Refresh(),
      onTrue: () =>
        Revalidation.Confirm({
          fail: (error) =>
            Effect.suspend(() =>
              Option.match(ancestors(now().screen), {
                onNone: () => Effect.void,
                onSome: (held) =>
                  Effect.andThen(
                    prepareError(at, held),
                    publishScreen(to.id, "failed", (state) =>
                      Option.map(ancestors(state.screen), (current) => ({
                        screen: failed(to.url, at, error, current),
                      })),
                    ),
                  ),
              }),
            ),
        }),
    })
    return Effect.asVoid(revalidate(at, to.url, page, policy))
  }

  const startLayouts = (to: Destination, chain: ChainLoaded) =>
    Effect.andThen(
      Effect.andThen(
        chain.startLayouts,
        Effect.when(
          behindScreen(refreshBehind(Refresh.Keys({ keys: chain.early.revalidations, force: true, batch: [] }))),
          Effect.succeed(chain.early.revalidations.size > 0),
        ),
      ),
      Effect.forEach(
        chain.recheck,
        ({ layout, screen, source }) => recheck(to, chain, layout, screen.key, Option.none(), source),
        { discard: true },
      ),
    )

  /** Whether another read replaced the page's answer before it was drawn, and the cache
   * cannot give what that one brought: what it can reaches the screen as any change does. */
  const replaced = (key: DataKey, { version }: BranchAnswer) =>
    version !== undefined &&
    store.ports.cache.current().replaced?.(key, version) === true &&
    Option.isNone(store.peek(key))

  /** Reads the page again behind it, if its answer asks for it. Not for a page that
   * failed meanwhile: its services are gone, and its read would keep their absence. */
  const behindPage = (to: Destination, chain: ChainLoaded, screenId: ScreenId, source: Source, answer: BranchAnswer) =>
    Effect.suspend(() =>
      Bool.match(
        now().screen.screenId === screenId &&
          (loadedAgain[source] ||
            (to.reloads && source === "cache" && !fromRender(to.found, to.url, to.first)) ||
            replaced(to.pageKey, answer)),
        {
          onTrue: () => recheck(to, chain, to.found, to.pageKey, Option.some(screenId), source),
          onFalse: () => Effect.void,
        },
      ),
    )

  /** An immediate commit moves the URL now and loads in place. It loads what a
   * deferred one would: its layouts and its page, side by side. */
  const immediate = (to: Destination, load: Load): Effect.Effect<Decision> =>
    Effect.gen(function* () {
      const { url, found } = to
      // Nothing is waited for: what the renderer does not have yet, it draws as it can.
      yield* Effect.forkIn(Effect.ignore(prepare({ routeIds: [found.route.id], state: "loading" })), scope)
      const views = yield* ScreenViews.ready(prepare, scope, found, to.layouts, timing, to.id)
      const arrive = (loadingId: ScreenId) =>
        Effect.gen(function* () {
          const stillLoading = () => now().screen.screenId === loadingId
          const chain = yield* load(false)
          // It cannot wait at its origin: a page view that could not be had takes the
          // screen as a failure, never a Ready screen without it.
          const outcome = yield* ScreenViews.drawable(found, chain, ScreenViews.waitFor(views, false))
          yield* Effect.when(
            Result.match(outcome, {
              onFailure: ({ at, error: met }) =>
                Result.match(ledBy(to, at, met), {
                  // Its load led elsewhere: that address takes this one's entry.
                  // Decided after the history let this navigation go: nothing holds it.
                  onSuccess: (target) => Effect.flatMap(to.follow(target, true), redirectedAnew),
                  onFailure: (error) =>
                    Effect.gen(function* () {
                      yield* prepareError(at, chain.held)
                      const screen = failed(url, at, error, chain.held)
                      yield* tellReads(to, screen.screenId, chain, Option.none())
                      yield* publishScreen(to.id, "failed", (state) =>
                        Option.map(Option.liftPredicate(state.screen, isScreen(loadingId)), () => ({ screen })),
                      )
                      yield* Effect.when(
                        startLayouts(to, chain),
                        Effect.sync(() => now().screen.screenId === screen.screenId),
                      )
                    }),
                }),
              onSuccess: (answer) =>
                Effect.gen(function* () {
                  const ready = yield* timing.measure(
                    readyScreen(found, url, {
                      data: answer.data,
                      layouts: chain.held,
                      storable: answer.storable,
                      lifetime: answer.lifetime,
                      at: answer.at,
                      screenId: nextScreen(),
                      early: chain.early,
                    }),
                    "screen-prepare",
                    to.id,
                    found.route.id,
                  )
                  yield* tellReads(to, ready.screen.screenId, chain, Option.some(answer))
                  // The loading view goes, and the focus it held with it: the renderer moves it to the page.
                  const published = yield* timing.measure(
                    show(
                      "arrived",
                      to.id,
                      "arrived",
                      () => ({ screen: ready.screen, source: answer.source }),
                      stillLoading,
                    ),
                    "screen-publish",
                    to.id,
                    found.route.id,
                  )
                  yield* Effect.when(
                    Effect.andThen(
                      startLayouts(to, chain),
                      Effect.andThen(
                        ready.start,
                        Effect.andThen(
                          behindPage(to, chain, ready.screen.screenId, answer.source, answer),
                          to.expiries.catchExpired,
                        ),
                      ),
                    ),
                    Effect.sync(() => published && now().screen.screenId === ready.screen.screenId),
                  )
                }),
            }),
            // Only into the Loading screen it was started for.
            Effect.sync(stillLoading),
          )
        })
      // An immediate commit closes the attempt after drawing Loading. Its arrival
      // owns the claims until Ready is published or another screen interrupts it.
      return to.commit(
        Effect.sync(() => {
          const screen = loading(url, found, sharedLayouts(now().screen, to))
          // The arrival keeps its matches (their owners, their levels' services) until
          // it ends: the attempt that held them ends with the loading screen.
          const held = Effect.flatMap(Effect.scope, (arrival) =>
            Effect.forEach([...to.layouts, found], (at) => hold(at, arrival), { discard: true }),
          )
          const work = Effect.andThen(
            held,
            Effect.andThen(to.expiries.listen(), Effect.andThen(to.retainInputs(), arrive(screen.screenId))),
          )
          // Nobody waits for an arrival: what it could not draw is drawn as the page's
          // failure, as when the commit waits for the data.
          const watched = Effect.catchCause(Effect.scoped(work), (cause) =>
            Bool.match(Cause.hasInterruptsOnly(cause), {
              onTrue: () => Effect.failCause(cause),
              onFalse: () => drawDefect(to.id, url, found, cause),
            }),
          )
          return { patch: { screen }, reason: "loading", after: behindScreen(watched) }
        }),
      )
    })

  /** Kept at the origin: the URL does not move, and the link says why. */
  const failAtOrigin = Effect.fn("Router.failAtOrigin")(function* (to: Destination, error: OriginErrorData) {
    const { id, href, request } = to
    const state = now()
    const publication = yield* publishFailure({
      pending: others(state.pending, id),
      linkFailure: { href, key: Option.getOrNull(request.key), error },
      origin: Option.getOrNull(
        Option.map(Option.fromNullOr(state.origin), (origin) =>
          Bool.match(origin.id === id, {
            onTrue: () => ({ ...origin, phase: "failed" as const, error }),
            onFalse: () => origin,
          }),
        ),
      ),
    })
    yield* settle(request.info, Result.fail(publication))
    return cancel
  })

  /** Marks the navigation pending at its origin, only while no newer navigation has
   * taken the screen, nor marked its own: one held meanwhile (by a guard, say) that
   * goes on after another page was drawn, or while a newer one is still pending,
   * marks nothing over it. */
  const markPending = (to: Destination) => {
    const { id, href, request } = to
    return Effect.when(
      publish({
        pending: { href, key: Option.getOrNull(request.key), id },
        linkFailure: null,
        // A newer navigation supersedes the one under way, and whatever failed before.
        origin: {
          id,
          phase: "pending",
          href,
          key: Option.getOrNull(request.key),
          source: request.source,
          error: null,
        },
      }),
      Effect.flatMap(lastShown, (last) =>
        Ref.modify(marked, (newest) =>
          Bool.match(Math.max(last, newest) <= id, {
            onTrue: () => [true, id] as const,
            onFalse: () => [false, newest] as const,
          }),
        ),
      ),
    )
  }

  /** A navigation that waits for its data before it moves the URL (a deferred
   * commit), or that already moved it and waits to draw (Back, a reload). */
  const waited = (
    to: Destination,
    load: Load,
    force: boolean,
    restored: Option.Option<Restored>,
  ): Effect.Effect<Decision> =>
    Effect.gen(function* () {
      const { request, url } = to
      yield* markPending(to)
      // Start the data read before an immediately rejected import can cancel its waiter.
      const loadingData = yield* Effect.forkChild(load(force), { startImmediately: true })
      const views = yield* ScreenViews.ready(prepare, scope, to.found, to.layouts, timing, to.id)
      // A navigation that can still be held cannot commit without its views: if they
      // fail first, it fails at its origin then, without waiting for its data, whose
      // load goes on into the store. Whichever fails first is the one told.
      const loaded = Effect.map(Fiber.join(loadingData), (chain): Result.Result<ChainLoaded, ViewUnavailable> =>
        Result.succeed(chain),
      )
      const chain = yield* Bool.match(request.deferred, {
        onTrue: () =>
          Effect.raceFirst(
            loaded,
            Effect.map(ScreenViews.firstFailure(views), (error): Result.Result<ChainLoaded, ViewUnavailable> =>
              Result.fail(error),
            ),
          ),
        onFalse: () => loaded,
      })
      return yield* Result.match(chain, {
        onFailure: (error): Effect.Effect<Decision> => failAtOrigin(to, error),
        onSuccess: (chain) =>
          Effect.flatMap(
            ScreenViews.drawable(to.found, chain, ScreenViews.waitFor(views, request.deferred)),
            Result.match({
              onFailure: ({ at, error: met }): Effect.Effect<Decision> =>
                Result.match(ledBy(to, at, met), {
                  // Its load led elsewhere: the navigation goes on there, as from a guard.
                  onSuccess: (target) => to.follow(target, false),
                  onFailure: (error) =>
                    Bool.match(to.staysAtOrigin(at, error), {
                      onTrue: () => failAtOrigin(to, error),
                      onFalse: () =>
                        Effect.as(
                          prepareError(at, chain.held),
                          to.commit(
                            Effect.gen(function* () {
                              const screen = failed(url, at, error, chain.held)
                              yield* tellReads(to, screen.screenId, chain, Option.none())
                              return { patch: { screen }, after: startLayouts(to, chain), reason: "failed" }
                            }),
                          ),
                        ),
                    }),
                }),
              // The data and its views are here; the data is in the store too, so a retry
              // after views that could not be had finds it while it is fresh. Those keep a
              // navigation that can still be held at its origin; one that cannot (Back, a
              // reload) draws them as its failure.
              // Drawn from what the entry kept, when that is what the page read.
              onSuccess: (answer): Effect.Effect<Decision> => {
                const fromEntry = Option.exists(restored, (restored) => Object.is(restored.answer, answer))
                return Effect.succeed(to.commit(arrived(to, chain, answer, fromEntry)))
              },
            }),
          ),
      })
    })

  /** Its data and its views are here: the screen it draws. */
  const arrived = (to: Destination, chain: ChainLoaded, answer: BranchAnswer, fromEntry: boolean) =>
    Effect.gen(function* () {
      const { found, url } = to
      const source: Source = Matching.value({
        fromEntry,
        stored: chain.storedByLayout && answer.source === "stale-cache",
      }).pipe(
        Matching.when({ fromEntry: true }, () => "persisted" as const),
        Matching.when({ stored: true }, () => "stored" as const),
        Matching.orElse(() => answer.source),
      )
      const previous = now().screen
      const reason = pageIdentity(previous, to, chain.held)
      const screenId = Bool.match(reason === "reused", { onTrue: () => previous.screenId, onFalse: nextScreen })
      const ready = yield* timing.measure(
        readyScreen(found, url, {
          data: answer.data,
          layouts: chain.held,
          storable: answer.storable,
          lifetime: answer.lifetime,
          at: answer.at,
          screenId,
          early: chain.early,
        }),
        "screen-prepare",
        to.id,
        found.route.id,
      )
      yield* tellReads(to, ready.screen.screenId, chain, Option.some(answer))
      return {
        patch: { screen: ready.screen, source },
        reason,
        after: timing.measure(
          Effect.andThen(
            startLayouts(to, chain),
            Effect.andThen(
              ready.start,
              Effect.andThen(behindPage(to, chain, screenId, source, answer), to.expiries.catchExpired),
            ),
          ),
          "resources-start",
          to.id,
        ),
      }
    })

  return ScreenArrivals.of({ immediate, waited })
})

/** How a destination arrives: drawn at once, or once its reads are in. */
export class ScreenArrivals
  extends /*#__PURE__*/ Context.Service<ScreenArrivals, Arrivals>()("adeptus/router/ScreenArrivals") {}

export const piece = /*#__PURE__*/ Wiring.piece(ScreenArrivals, make())
