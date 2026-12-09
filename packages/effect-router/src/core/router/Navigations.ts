import {
  Array as Arr,
  Boolean as Bool,
  Cause,
  Deferred,
  Effect,
  Exit,
  Fiber,
  FiberSet,
  Match as Matching,
  MutableRef,
  Option,
  PubSub,
  Ref,
  Result,
  Scope,
} from "effect"
import { fromPorts } from "../Store"
import type { CacheRead } from "../Store"
import { NavigationId, ScreenId } from "../Ids"
import {
  LoadDefect,
  NavigationAborted,
  RedirectLoop,
  ViewUnavailable,
} from "../errors"
import { changesFragment, Navigation } from "../../navigation/Navigation"
import type { Commit, Decision, NavigationRequest, RouterInfo } from "../../navigation/Navigation"
import { Renderer } from "../Renderer"
import type { Cause as ShowCause, Target } from "../Renderer"
import { matchChain } from "../Route"
import { address, dataKeyOf, pathOf } from "./Addresses"
import { loadErrorOf, placementOf } from "./Failures"
import { owned } from "./Generations"
import { isScreen, loadedAgain, pageOf, sameLayouts } from "./Parts"
import type {
  Committed,
  Found,
  LayoutScreen,
  OriginErrorData,
  Source,
  State,
} from "./State"

import type {
  Match,
  MountedRoute,
} from "../Route"
import type * as Branches from "./Branches"
import type * as Following from "./Following"
import * as BranchReads from "./BranchReads"
import type * as Loads from "./Loads"
import type { LevelRead } from "./Loads"
import type * as Operations from "./Operations"
import type * as EntryRetention from "./EntryRetention"
import type * as Resources from "./Resources"
import type * as Runs from "./Runs"
import type * as Screens from "./Screens"
import type * as Availability from "./Availability"
import type * as Shipped from "./Shipped"
import type { Generation } from "./Generations"

// The one authority over navigations: which attempt is still current, when one is
// cancelled, and when its screen is published. Every other module is a capability it uses.

/** How many redirects in a row a navigation follows before it is a failure. */
const MAX_REDIRECTS = 5

const cancel: Decision = { _tag: "Cancel" }

/** What a navigation's pending or origin is once this navigation lets go of its own. */
const others = <A extends { readonly id?: number | undefined }>(held: A | null, id: NavigationId): A | null =>
  Option.getOrNull(Option.filter(Option.fromNullOr(held), (held) => held.id !== id))

/** What a decision the router made for itself goes on to: its drawing, if it commits. */
export const rendering = (decided: Decision): Effect.Effect<void> =>
  Matching.valueTags(decided, { Commit: (commit) => commit.render, Cancel: () => Effect.void })

/** Decides each navigation the history hands over, and draws the screen it commits. */
export const make = Effect.fnUntraced(function*<Services>(deps: {
  readonly routes: ReadonlyArray<MountedRoute>
  /** Whether an address is the router's: of this origin, and of one of its routes. */
  readonly claims: (url: URL) => boolean
  readonly onScreenReads: ((screenId: ScreenId, reads: ReadonlyArray<LevelRead>) => void) | undefined
  /** Runs what the history or the renderer starts from their own callbacks. */
  readonly fork: <A, E>(effect: Effect.Effect<A, E>) => unknown
  /** Where a guard led the document's first screen instead, if one did. */
  readonly firstRedirect: MutableRef.MutableRef<Option.Option<string>>
  /** The last navigation to take the screen. */
  readonly shown: Ref.Ref<number>
  readonly screenFibers: FiberSet.FiberSet<unknown, unknown>
  readonly generation: () => Generation
  readonly screens: Screens.Screens
  readonly operations: Operations.Operations
  readonly branches: Branches.Branches<Services>
  readonly loads: Loads.Loads<Services>
  readonly resources: Resources.Resources
  readonly entryRetention: EntryRetention.EntryRetention
  readonly shipped: Shipped.Shipped
  readonly availability: Availability.Availability
  readonly runs: Runs.Runs
  readonly following: Following.Following
}) {
  const backend = yield* Navigation
  const store = yield* fromPorts
  const scope = yield* Scope.Scope
  const renderer = yield* Renderer
  const { routes, claims, fork, firstRedirect, shown, screenFibers, generation } = deps
  const { nextScreen, loading, notFound, invalid, failed, now, publishWith, publish, publishFailure } = deps.screens
  const { redirect, settle, breakOperation, abortAttempt } = deps.operations
  const { guarded, branchesOf, guardBranch, mountBranches } = deps.branches
  const { readyScreen, revalidate } = deps.resources
  const { fromEntry } = deps.entryRetention
  const { forced, fromRender, keepsThroughReload } = deps.availability
  const loadChain = BranchReads.make({
    store, screenFibers, read: deps.loads.read, resources: deps.resources, shippedFirst: deps.shipped.first, fromRender,
  })
  type ChainLoaded = Effect.Success<ReturnType<typeof loadChain>>
  const { keepPendingRuns } = deps.runs
  const { catchUp } = deps.following
  // The newest navigation that has marked its pending and origin: which one may mark
  // them, apart from which one drew the screen (`shown`).
  const marked = yield* Ref.make(0)
  /** What the renderer needs to draw a screen, got ready before it is committed. No
   * route (a page with no layouts), nothing to ask. */
  const prepare = (target: Target): Effect.Effect<void, ViewUnavailable> =>
    Bool.match(Arr.isReadonlyArrayNonEmpty(target.routeIds), {
      onTrue: () =>
        Effect.suspend(() => renderer.prepare(target)).pipe(
          Effect.withSpan("Router.prepare", { attributes: { routeIds: target.routeIds.join(" "), state: target.state } }),
        ),
      onFalse: () => Effect.void,
    })
  const navigateBackend = (url: URL, history: "push" | "replace", info: RouterInfo) =>
    backend.navigate(url.href, { history, info, onAbort: () => fork(abortAttempt(info, address(url))) })

  const navigateFragment = (url: URL, history: "push" | "replace") =>
    Effect.suspend(() => {
      const href = address(url)
      const outcome: Committed = { _tag: "Committed", href }
      return backend.navigate(url.href, { history, info: {} }).committed.pipe(
        Effect.mapError(() => new NavigationAborted({ href })),
        Effect.as(outcome),
      )
    })

  // Drawing ---------------------------------------------------------------

  /** Hands the next screen to the renderer, which shows it as it likes and publishes
   * it with `apply`. The patch is worked out again as it is published: a renderer
   * may publish later than it was asked, and what another navigation set meanwhile
   * (its pending) must stand. */
  const show = Effect.fn("Router.show")(function*(
    cause: ShowCause,
    makePatch: () => Partial<State>,
    owns: (state: State) => boolean,
  ) {
    const to = makePatch().screen ?? now().screen
    let published = false
    yield* renderer.show(
      { cause, from: now().screen, to },
      publishWith((state) => {
        if (published || !owns(state)) return Option.none()
        const patch = makePatch()
        published = true
        return Option.some(patch)
      }),
    )
    return published
  })

  /** Draws a navigation's screen. Its `publish` comes after awaits (the screen's
   * fibers interrupted, the renderer's transition), during which a newer
   * navigation may have taken the screen: then it publishes nothing, and says so. */
  const draw = Effect.fn("Router.draw")(function*(makePatch: () => Partial<State>, request: NavigationRequest, id: NavigationId) {
    yield* FiberSet.clear(screenFibers)
    return yield* show(request.initial === true ? "first" : "navigation", makePatch, () => Ref.getUnsafe(shown) === id)
  })

  // A navigation ----------------------------------------------------------

  // Navigations in the order they started. One that started earlier than the last
  // to take the screen never takes it after: a slow first load among them.
  const started = MutableRef.make(0)
  /** Numbers a navigation as it starts: the later the greater. */
  const nextNavigation = (): NavigationId => NavigationId.make(MutableRef.incrementAndGet(started))

  /** A navigation that will never be drawn lets go of its pending and its origin. */
  const release = (id: NavigationId) =>
    publishWith(({ pending, origin }) =>
      Option.map(
        Option.liftPredicate({ pending, origin }, (held) => held.pending?.id === id || held.origin?.id === id),
        (held) => ({ pending: others(held.pending, id), origin: others(held.origin, id) }),
      )
    )

  // Navigations under way, from their decision until they are drawn, abandoned
  // or given up: the router's own included, the first screen not.
  const undrawn = new Set<object>()
  /** Counts a navigation under way until `done` is run: once, however often it is. */
  const underWay = () => {
    const one = {}
    undrawn.add(one)
    return Effect.sync(() => {
      undrawn.delete(one)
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
              Effect.succeed({ ...commit, render: Effect.ensuring(commit.render, done), abandon: Effect.andThen(done, commit.abandon) }),
            Cancel: (cancelled): Effect.Effect<Decision> => Effect.as(done, cancelled),
          })
        ),
        Effect.onError(() => done),
      )
    })

  /** The address in the URL bar without its fragment, as screens are told apart. */
  const urlPath = () => {
    const url = backend.currentUrl()
    return url.pathname + url.search
  }

  /** What the router decides for itself, with nobody's press behind it: the screen
   * of the address the URL bar has. */
  const ownRequest = (kind: NavigationRequest["kind"]): NavigationRequest => ({
    url: backend.currentUrl(),
    kind,
    deferred: false,
    formData: Option.none(),
    info: {},
    key: Option.none(),
    entryState: backend.currentState(),
  })

  /**
   * Once nothing is being decided, the screen is the one of the address in the URL
   * bar. A navigation that ends without drawing (interrupted, cancelled at its
   * origin, never committed) usually leaves both where they were; but Back, Forward
   * and a reload move the URL before they decide, and one of them stopped (Esc, a
   * link that then fails at its origin) left the URL without its screen. The router
   * then draws the URL's screen itself, as Back would have, numbered as the newest:
   * a navigation started after it still comes after it.
   */
  const resync: Effect.Effect<void> = Effect.suspend(() =>
    Bool.match(undrawn.size > 0 || pathOf(now().screen.href) === urlPath(), {
      onTrue: () => Effect.void,
      onFalse: () => Effect.flatMap(counted(decideAs(ownRequest("traverse"), nextNavigation())), rendering),
    })
  ).pipe(Effect.withSpan("Router.resync"))
  const resyncLater = Effect.suspend(() => Effect.forkIn(Effect.andThen(Effect.yieldNow, resync), scope)).pipe(Effect.asVoid)

  const decide = (request: NavigationRequest): Effect.Effect<Decision> =>
    Effect.suspend(() => {
      const id = nextNavigation()
      return counted(decideAs(request, id)).pipe(
        Effect.onError((cause) =>
          Bool.match(Cause.hasInterruptsOnly(cause), {
            onTrue: () => Effect.andThen(release(id), resyncLater),
            onFalse: () => Effect.andThen(breakOperation(request.info, cause), release(id)),
          })
        ),
        Effect.tap((decided) => Matching.valueTags(decided, { Cancel: () => resyncLater, Commit: () => Effect.void })),
      )
    })

  const decideAs = (request: NavigationRequest, id: NavigationId): Effect.Effect<Decision> =>
    Effect.uninterruptibleMask((restore) => Effect.gen(function*() {
      const owner = generation()
      const attempt = yield* Scope.fork(owner.scope, "sequential")
      const decision = yield* restore(owned(owner.scope,
        Effect.andThen(Deferred.await(owner.ready), decideAttempt(request, id, attempt)),
      )).pipe(Effect.onError((cause) => Scope.close(attempt, Exit.failCause(cause))))
      return yield* Matching.valueTags(decision, {
        Cancel: (cancelled): Effect.Effect<Decision> => Effect.as(Scope.close(attempt, Exit.interrupt()), cancelled),
        Commit: (commit): Effect.Effect<Decision> =>
          Effect.succeed({
            ...commit,
            render: owned(owner.scope, commit.render).pipe(Effect.onExit((exit) => Scope.close(attempt, exit))),
            abandon: commit.abandon.pipe(Effect.ensuring(Scope.close(attempt, Exit.interrupt()))),
          }),
      })
    }))

  /** How a navigation's decision commits: what draws its screen, and what it is
   * told if the browser never commits it. `page` is the route the address leads to,
   * if it leads to one, and `branch` the levels of it that load. */
  const committing = (request: NavigationRequest, id: NavigationId, page: Option.Option<Match>, branch: ReadonlyArray<Found>) => {
    const href = address(request.url)
    /** Another navigation has the screen: this one lets go, and says it was stopped. */
    const superseded = Effect.andThen(release(id), abortAttempt(request.info, href))
    return (patch: Partial<State>, after: Effect.Effect<unknown>, inPlace: boolean): Commit => {
      const settled = Effect.gen(function*() {
        const depth = branch.findIndex((at) => at.route.id === patch.screen?.routeId)
        const visible = Arr.findLast(branch.slice(0, depth + 1), (at) => guarded.has(at))
        yield* mountBranches(Option.match(visible, { onNone: () => [], onSome: branchesOf }), id)
        // What was written to the screen's keys while the navigation waited for the
        // rest of it (a slower layout, its views) was told to no screen: it reaches
        // this one now, as any later change would.
        yield* catchUp(now().screen)
        yield* settle(request.info, Result.succeed({ _tag: "Committed", href }))
        yield* after
      })
      const drawing = Effect.gen(function*() {
        yield* publishWith(({ origin }) =>
          Option.map(Option.filter(Option.fromNullOr(origin), (origin) => origin.id === id), (origin) => ({
            origin: { ...origin, phase: "committing" as const },
          }))
        )
        const drawn = yield* draw(() => ({
          linkFailure: null,
          source: "network",
          runs: keepPendingRuns(),
          ...patch,
          pending: others(now().pending, id),
          // Drawn: it settled. A newer one under way stays.
          origin: others(now().origin, id),
        }), request, id)
        // Not drawn: a newer navigation took the screen while this one was being drawn.
        yield* Bool.match(drawn, { onTrue: () => settled, onFalse: () => superseded })
      })
      return {
        _tag: "Commit",
        inPlace,
        render: Effect.gen(function*() {
          const newer = yield* Ref.modify(shown, (last) => [id < last, Math.max(last, id)] as const)
          yield* Bool.match(newer, { onTrue: () => superseded, onFalse: () => drawing })
        }).pipe(Effect.onError((cause) =>
          Bool.match(Cause.hasInterruptsOnly(cause), {
            onTrue: () => Effect.andThen(Effect.ignoreCause(release(id)), abortAttempt(request.info, href)),
            onFalse: () =>
              Effect.gen(function*() {
                yield* release(id).pipe(Effect.ignoreCause)
                // Surface a failed commit at its committed address. A broken
                // error view cannot prevent delivery of the original defect.
                const mine = (yield* Ref.get(shown)) === id
                for (const at of Option.toArray(Option.filter(page, () => mine))) {
                  yield* publish({ screen: failed(request.url, at, new LoadDefect({ routeId: at.route.id, cause }), []) }).pipe(Effect.ignoreCause)
                  yield* mountBranches([], id).pipe(Effect.ignoreCause)
                }
                yield* breakOperation(request.info, cause)
              }),
          })
        )),
        // The browser never commits it (aborted once its precommit handler had
        // resolved): its render never runs, and it is told here instead.
        abandon: release(id).pipe(
          Effect.ensuring(abortAttempt(request.info, href)),
          Effect.ensuring(resyncLater),
        ),
      }
    }
  }

  const decideAttempt = Effect.fn("Router.decideAttempt")(function*(request: NavigationRequest, id: NavigationId, attempt: Scope.Scope): Effect.fn.Return<Decision> {
    const { url } = request
    return yield* Option.match(yield* matchChain(routes, url), {
      onNone: () => Effect.sync((): Decision => committing(request, id, Option.none(), [])({ screen: notFound(url) }, Effect.void, false)),
      onSome: (chain) =>
        Matching.valueTags(chain.page, {
          // Drawn by the route's error view: its code is got ready first, as any screen's.
          Invalid: (page): Effect.Effect<Decision> =>
            Effect.andThen(
              Effect.ignore(prepare({ routeIds: [page.route.id], state: "error" })),
              Effect.sync(() => committing(request, id, Option.some(page), [])({ screen: invalid(url, page) }, Effect.void, false)),
            ),
          Decoded: (page) => decideFound(request, id, attempt, chain.layouts, page),
        }),
    })
  })

  /** Decides a navigation to a route whose address decoded: its guards, then its
   * data and its views, each step ending the decision or leading to the next. */
  const decideFound = Effect.fnUntraced(function*(
    request: NavigationRequest,
    id: NavigationId,
    attempt: Scope.Scope,
    layouts: ReadonlyArray<Found>,
    found: Found,
  ): Effect.fn.Return<Decision> {
    const { url } = request
    const href = address(url)
    const route = found.route
    const branch = [...layouts, found]
    const pageKey = dataKeyOf(found, url)
    // A sibling loader, a view or the browser's commit can outlive the cache's idle
    // period. Keep claims until the screen that follows these keys is on display.
    const keys = new Set(branch.filter((at) => !at.keyError).map((at) => dataKeyOf(at, url)))
    const retainInputs = () => store.retainWhile((key) => keys.has(key))
    // Each read of the destination received, at the turn it was received, and those made
    // old after that and not yet shown: loaded again, past HTTP caches, once it shows them.
    const received = new Map<string, number>()
    const expired = new Set<string>()
    const heard = (events: ReadonlyArray<Following.ExpiredBefore>) => Effect.sync(() => {
      for (const { keys, turn, shown } of events) {
        for (const key of keys) {
          const showing = branch.some((at) => shown.some((part) => part.params === at.params && part.keys.has(key)))
          if ((received.get(key) ?? turn) < turn && !showing) expired.add(key)
        }
      }
    })
    const drain = (expiries: PubSub.Subscription<Following.ExpiredBefore>) => Effect.flatMap(PubSub.takeUpTo(expiries, Number.MAX_SAFE_INTEGER), heard)
    // The keys made old while some scope of this navigation listens; what one heard is
    // taken in before it stops listening.
    const listening = MutableRef.make(Option.none<PubSub.Subscription<Following.ExpiredBefore>>())
    // Each is judged against the screen as it was when the batch was heard.
    const listen = () => Effect.flatMap(deps.following.listenBeforeCommit, (expiries) =>
      Effect.acquireRelease(
        Effect.sync(() => MutableRef.set(listening, Option.some(expiries))),
        () => Effect.andThen(drain(expiries), Effect.sync(() => MutableRef.set(listening, Option.none()))),
      ))
    const catchExpired = Effect.andThen(
      Effect.suspend(() => Option.match(MutableRef.get(listening), { onNone: () => Effect.void, onSome: drain })),
      Effect.suspend(() => {
        if (!expired.size) return Effect.void
        const stale = new Set(expired)
        expired.clear()
        return Effect.asVoid(Effect.forkIn(deps.following.refreshBehind(stale, true), generation().scope))
      }),
    )
    yield* Scope.provide(attempt)(Effect.andThen(retainInputs(), listen()))
    const first = request.initial === true
    const reloads = request.kind === "reload"
    const redirects = (request.info.redirects ?? 0) + 1
    const commit = committing(request, id, Option.some(found), branch)
    /** Whether a failure stays where the navigation started: the URL has not moved
     * yet, and its route draws that error at its origin. */
    const staysAtOrigin = (at: Found, error: OriginErrorData) => request.deferred && placementOf(at, error) === "origin"

    // The views of the screen it leads to get ready beside its data; the commit
    // waits for both. A failure drawn at the destination needs the error's view.
    const prepareError = (at: Found, held: ReadonlyArray<LayoutScreen>) =>
      Effect.ignore(prepare({ routeIds: [...held.map((layout) => layout.routeId), at.route.id], state: "error" }))

    // Guards ---------------------------------------------------------------

    /** Refused, or redirects that go round: the failure of the route whose guard
     * refused, at its origin or its destination as a load's would be. */
    const refusedAt = (at: Found, cause: Cause.Cause<unknown>): Effect.Effect<Decision> => {
      const error = loadErrorOf(at.route.id, cause)
      return Bool.match(staysAtOrigin(at, error), {
        onTrue: () =>
          Effect.gen(function*() {
            const publication = yield* publishFailure({ linkFailure: { href, key: Option.getOrNull(request.key), error } })
            yield* settle(request.info, Result.fail(publication))
            return cancel
          }),
        onFalse: () =>
          Effect.andThen(
            Effect.ignore(prepare({ routeIds: [at.route.id], state: "error" })),
            Effect.sync(() => commit({ screen: failed(url, at, error, []) }, Effect.void, false)),
          ),
      })
    }

    /** A guard led elsewhere: this decision ends, and the navigation there starts
     * once it has ended (not inside it: the history starts the redirect's own
     * decision, which would otherwise stop this one). */
    const follow = (to: URL): Effect.Effect<Decision> =>
      Effect.gen(function*() {
        MutableRef.update(firstRedirect, (before) => Option.orElse(Option.liftPredicate(address(to), () => first), () => before))
        // The navigation that asked is told once, when the redirect's is drawn.
        yield* redirect(request.info, address(to), redirects)
        // A link (the URL has not moved) goes on to the target, leaving no entry of the
        // guarded address; Back, a reload or the first screen (it moved) replace it.
        const history = Bool.match(request.deferred, { onTrue: () => "push" as const, onFalse: () => "replace" as const })
        const info = { token: request.info.token, key: Option.getOrNull(request.key), redirects }
        const redirecting = Effect.suspend(() =>
          Matching.value({ newer: id !== MutableRef.get(started), fragment: changesFragment(backend.currentUrl(), to) }).pipe(
            Matching.when({ newer: true }, () => abortAttempt(info, address(to))),
            Matching.when({ fragment: true }, () =>
              Effect.flatMap(Effect.result(navigateFragment(to, history)), (outcome) => settle(info, outcome))),
            Matching.orElse(() =>
              Effect.andThen(
                Effect.sync(() => navigateBackend(to, history, info)),
                // Not the router's: the browser loads it as a document.
                Effect.when(settle(info, Result.succeed({ _tag: "DocumentLoad", href: address(to) })), Effect.sync(() => !claims(to))),
              )
            ),
          )
        )
        yield* Effect.forkIn(
          Effect.andThen(Effect.yieldNow, redirecting).pipe(Effect.onError((cause) => breakOperation(info, cause))),
          scope,
        )
        return cancel
      })

    /** What a navigation draws: the page's data with its views, or the level that
     * failed and why (its load, or views that could not be had). */
    type Drawable = Result.Result<CacheRead, { readonly at: Found; readonly error: OriginErrorData }>
    type Prepared = Fiber.Fiber<Result.Result<void, ViewUnavailable>>
    /** The ready views of the screen, asked for apart: its page's, without which no
     * screen is Ready, and its layouts'. They load beside the data in the router's
     * scope, so what a navigation no longer waits for goes on loading for a retry. */
    const readyViews: Effect.Effect<{ readonly page: Prepared; readonly layouts: Prepared }> = Effect.all({
      page: Effect.forkIn(Effect.result(prepare({ routeIds: [route.id], state: "ready" })), scope),
      layouts: Effect.forkIn(Effect.result(prepare({ routeIds: layouts.map((layout) => layout.route.id), state: "ready" })), scope),
    })
    /** A screen waits for all its views, and what it fails with: any of them while it
     * can still be held at its origin. One that cannot draws without a layout's (it
     * stands aside, its page drawn in its place, until a later screen has it), never
     * without its page's. */
    const viewsFor = (views: Effect.Success<typeof readyViews>, held: boolean): Effect.Effect<Result.Result<void, ViewUnavailable>> =>
      Bool.match(held, {
        // Held: the first view that cannot be had is the answer, the others not waited for.
        onTrue: () =>
          Effect.raceAll([
            viewFailure(views.page),
            viewFailure(views.layouts),
            Effect.map(Effect.all([Fiber.join(views.page), Fiber.join(views.layouts)]), ([page, layouts]) => Result.flatMap(page, () => layouts)),
          ]),
        // Not held: every view is waited for, but only the page's failure keeps it from drawing.
        onFalse: () => Effect.map(Effect.all([Fiber.join(views.page), Fiber.join(views.layouts)]), ([page]) => page),
      })
    /** A view's failure, once it is known; never, if it is had. */
    const viewFailure = (prepared: Prepared): Effect.Effect<Result.Result<void, ViewUnavailable>> =>
      Effect.flatMap(Fiber.join(prepared), Result.match({ onFailure: (error) => Effect.succeed(Result.fail(error)), onSuccess: () => Effect.never }))
    /** Only data that came waits for its views: a failure is drawn without them. */
    const drawable = (chain: ChainLoaded, views: Effect.Effect<Result.Result<void, ViewUnavailable>>): Effect.Effect<Drawable> =>
      Result.match(chain.outcome, {
        onFailure: (failure) => Effect.succeed<Drawable>(Result.fail(failure)),
        onSuccess: (answer) =>
          Effect.map(views, Result.mapBoth({ onSuccess: () => answer, onFailure: (error) => ({ at: found, error }) })),
      })

    /** Tells whoever asked (a server) which read each level of a screen is drawn with:
     * its layouts that loaded, and its page if it did. */
    const tellReads = (screenId: ScreenId, chain: ChainLoaded, answer: Option.Option<CacheRead>) =>
      Effect.sync(() =>
        deps.onScreenReads?.(screenId, [...chain.reads, ...Option.toArray(Option.map(answer, (answer) => BranchReads.levelRead(route.id, pageKey, answer)))])
      )

    // An immediate commit moves the URL now and loads in place. It loads what a
    // deferred one would: its layouts and its page, side by side.
    const immediate = (load: (pageForce: boolean) => Effect.Effect<ChainLoaded>): Effect.Effect<Decision> =>
      Effect.gen(function*() {
        const shownNow = loading(url, found)
        // Nothing is waited for: what the renderer does not have yet, it draws as it can.
        yield* Effect.forkIn(Effect.ignore(prepare({ routeIds: [route.id], state: "loading" })), scope)
        const views = yield* readyViews
        const arrive = Effect.gen(function*() {
          const chain = yield* load(false)
          // It cannot wait at its origin: a page view that could not be had takes the
          // screen as a failure, never a Ready screen without it.
          const outcome = yield* drawable(chain, viewsFor(views, false))
          yield* Effect.when(
            Result.match(outcome, {
              onFailure: ({ at, error }) =>
                Effect.gen(function*() {
                  yield* prepareError(at, chain.held)
                  const screen = failed(url, at, error, chain.held)
                  yield* tellReads(screen.screenId, chain, Option.none())
                  yield* publishWith((state) => Option.map(Option.liftPredicate(state.screen, isScreen(shownNow.screenId)), () => ({ screen })))
                  if (now().screen.screenId === screen.screenId) yield* chain.startLayouts
                }),
              onSuccess: (answer) =>
                Effect.gen(function*() {
                  const ready = yield* readyScreen(found, url, {
                    data: answer.data,
                    layouts: chain.held,
                    storable: answer.storable,
                    lifetime: answer.lifetime,
          at: answer.at,
                    screenId: nextScreen(),
                    early: chain.early,
                  })
                  yield* tellReads(ready.screen.screenId, chain, Option.some(answer))
                  // The loading view goes, and the focus it held with it: the renderer moves it to the page.
                  const published = yield* show("arrived", () => ({ screen: ready.screen, source: answer.source }),
                    (state) => state.screen.screenId === shownNow.screenId)
                  if (!published || now().screen.screenId !== ready.screen.screenId) return
                  yield* chain.startLayouts
                  yield* ready.start
                  yield* catchExpired
                }),
            }),
            // Only into the Loading screen it was started for.
            Effect.sync(() => now().screen.screenId === shownNow.screenId),
          )
        })
        // An immediate commit closes the attempt after drawing Loading. Its arrival
        // owns the claims until Ready is published or another screen interrupts it.
        return commit({ screen: shownNow }, FiberSet.run(screenFibers, Effect.scoped(Effect.andThen(listen(), Effect.andThen(retainInputs(), arrive)))), false)
      })

    // Kept at the origin: the URL does not move, and the link says why.
    const failAtOrigin = Effect.fn("Router.failAtOrigin")(function*(error: OriginErrorData) {
      const state = now()
      const publication = yield* publishFailure({
        pending: others(state.pending, id),
        linkFailure: { href, key: Option.getOrNull(request.key), error },
        origin: Option.getOrNull(Option.map(Option.fromNullOr(state.origin), (origin) =>
          Bool.match(origin.id === id, { onTrue: () => ({ ...origin, phase: "failed" as const, error }), onFalse: () => origin }))),
      })
      yield* settle(request.info, Result.fail(publication))
      return cancel
    })

    /** A navigation that waits for its data before it moves the URL (a deferred
     * commit), or that already moved it and waits to draw (Back, a reload). */
    const waited = (load: (pageForce: boolean) => Effect.Effect<ChainLoaded>, force: boolean, restored: Option.Option<EntryRetention.Restored>): Effect.Effect<Decision> =>
      Effect.gen(function*() {
        // Only while no newer navigation has taken the screen, nor marked its own: one held
        // meanwhile (by a guard, say) that goes on after another page was drawn, or while
        // a newer one is still pending, marks nothing over it.
        yield* Effect.when(
          publish({
            pending: { href, key: Option.getOrNull(request.key), id },
            linkFailure: null,
            // A newer navigation supersedes the one under way, and whatever failed before.
            origin: { id, phase: "pending", href, key: Option.getOrNull(request.key), source: request.source ?? null, error: null },
          }),
          Effect.flatMap(Ref.get(shown), (last) =>
            Ref.modify(marked, (newest) => Bool.match(Math.max(last, newest) <= id, {
              onTrue: () => [true, id] as const,
              onFalse: () => [false, newest] as const,
            }))),
        )
        // Start the data read before an immediately rejected import can cancel its waiter.
        const loadingData = yield* Effect.forkChild(load(force), { startImmediately: true })
        const views = yield* readyViews
        // A navigation that can still be held cannot commit without its views: if they
        // fail first, it fails at its origin then, without waiting for its data, whose
        // load goes on into the store. Whichever fails first is the one told.
        const failureOf = (prepared: Prepared) =>
          Effect.flatMap(Fiber.join(prepared), Result.match({ onFailure: Effect.succeed, onSuccess: () => Effect.never }))
        const viewFailed = Effect.raceFirst(failureOf(views.page), failureOf(views.layouts))
        const loaded = Effect.map(Fiber.join(loadingData), (chain): Result.Result<ChainLoaded, ViewUnavailable> => Result.succeed(chain))
        const chain = yield* Bool.match(request.deferred, {
          onTrue: () => Effect.raceFirst(loaded, Effect.map(viewFailed, (error): Result.Result<ChainLoaded, ViewUnavailable> => Result.fail(error))),
          onFalse: () => loaded,
        })
        return yield* Result.match(chain, {
          onFailure: (error): Effect.Effect<Decision> => failAtOrigin(error),
          onSuccess: (chain) =>
            Effect.flatMap(drawable(chain, viewsFor(views, request.deferred)), Result.match({
              onFailure: ({ at, error }): Effect.Effect<Decision> =>
                Bool.match(staysAtOrigin(at, error), {
                  onTrue: () => failAtOrigin(error),
                  onFalse: () =>
                    Effect.andThen(
                      prepareError(at, chain.held),
                      Effect.suspend(() => {
                        const screen = failed(url, at, error, chain.held)
                        return Effect.as(tellReads(screen.screenId, chain, Option.none()), commit({ screen }, chain.startLayouts, false))
                      }),
                    ),
                }),
              // The data and its views are here; the data is in the store too, so a retry
              // after views that could not be had finds it while it is fresh. Those keep a
              // navigation that can still be held at its origin; one that cannot (Back, a
              // reload) draws them as its failure.
              // Drawn from what the entry kept, when that is what the page read.
              onSuccess: (answer): Effect.Effect<Decision> =>
                arrived(chain, answer, Option.exists(restored, (restored) => Object.is(restored.answer, answer))),
            })),
        })
      })

    /** Its data and its views are here: the screen it draws. */
    const arrived = (chain: ChainLoaded, answer: CacheRead, fromEntry: boolean): Effect.Effect<Decision> =>
      Effect.gen(function*() {
        const source: Source = Matching.value({ fromEntry, stored: chain.storedByLayout && answer.source === "stale-cache" }).pipe(
          Matching.when({ fromEntry: true }, () => "persisted" as const),
          Matching.when({ stored: true }, () => "stored" as const),
          Matching.orElse(() => answer.source),
        )
        // A reload checks the browser's cached page behind the drawing. The first
        // document's own render already fetched its page for this reload.
        const again = loadedAgain[source] || (reloads && source === "cache" && !fromRender(found, url, first))
        // Only its query changed, on the same route, data and layouts: the screen on
        // display is updated in place, as a change to its data would be. It keeps its
        // id, so a renderer draws nothing anew, moves no focus and keeps the scroll.
        const inPlace = Option.filter(pageOf(now().screen), (shownNow) =>
          !reloads && shownNow.routeId === route.id &&
          shownNow.key === pageKey && pathOf(shownNow.href) !== pathOf(href) &&
          new URL(shownNow.href, url).pathname === url.pathname &&
          sameLayouts(shownNow.layouts, chain.held))
        const ready = yield* readyScreen(found, url, {
          data: answer.data,
          layouts: chain.held,
          storable: answer.storable,
          lifetime: answer.lifetime,
          at: answer.at,
          screenId: Option.match(inPlace, { onNone: nextScreen, onSome: (shownNow) => shownNow.screenId }),
          early: chain.early,
        })
        yield* tellReads(ready.screen.screenId, chain, Option.some(answer))
        const behind = Bool.match(again, { onTrue: () => revalidate(found, url, ready.screen.screenId), onFalse: () => Effect.void })
        return commit(
          { screen: ready.screen, source },
          Effect.andThen(chain.startLayouts, Effect.andThen(ready.start, Effect.andThen(behind, catchExpired))),
          Option.isSome(inPlace),
        )
      })

    /** Its guards let it open: what it draws, and when. */
    const opened: Effect.Effect<Decision> = Effect.gen(function*() {
      // Back, Forward, a reload and the first screen of a document can draw what the
      // entry kept, and load it again behind it.
      const restored = yield* Bool.match(request.deferred, {
        onTrue: () => Effect.succeedNone,
        onFalse: () => fromEntry(found, url, request.entryState),
      })
      // A route that persists: a reload draws what is held (memory, store or entry)
      // and loads behind it, instead of waiting for the network. Which reads a reload
      // forces is judged as the wait for the first screen judges it (`Availability`).
      const keeps = !request.deferred && (Option.isSome(restored) || (yield* keepsThroughReload(found, url)))
      const activation = { reloads, keeps, first }
      const force = forced(found, url, activation) || Option.isSome(request.formData)
      const load = (pageForce: boolean) => loadChain({
        layouts, found, url, first, formData: request.formData, keys,
        received: (key) => { received.set(key, deps.following.turn()) }, pageForce, layoutForce: (layout) => forced(layout, url, activation), restored,
      })
      // An immediate commit moves the URL now, unless the cache already has the
      // data. Back, Forward and reload always wait.
      return yield* Bool.match(route.commitWhen === "immediate" && request.deferred && !force && (Boolean(found.keyError) || Option.isNone(store.peek(pageKey))), {
        onTrue: () => immediate(load),
        onFalse: () => waited(load, force, restored),
      })
    })

    // Guards first, outermost to the page: nothing of the branch is read before they
    // let it open. A redirect leads elsewhere; a refusal is a failure of the route
    // whose guard refused.
    return yield* Matching.valueTags(yield* guardBranch(branch, url, attempt, first), {
      Open: () => opened,
      Refused: (refused) =>
        refusedAt(Option.getOrElse(Arr.findFirst(branch, (candidate) => candidate.route === refused.at), () => found), refused.cause),
      Redirect: (redirect) => {
        const to = new URL(redirect.href, url)
        return Bool.match(redirects <= MAX_REDIRECTS && address(to) !== href, {
          onTrue: () => follow(to),
          onFalse: () => refusedAt(found, Cause.die(new RedirectLoop({ href, redirects }))),
        })
      },
    })
  })

  /** Decides the address on display again, as a reload would, and draws what it decides,
   * in `owner` (a new session's generation): nobody waits for it. */
  const redecide = (owner: Scope.Scope) =>
    Effect.suspend(() => Effect.forkIn(Effect.flatMap(counted(decideAs(ownRequest("reload"), nextNavigation())), rendering), owner)).pipe(Effect.asVoid)
  return { nextNavigation, ownRequest, decide, decideAs, redecide, navigateBackend, navigateFragment }
})

export type Navigations<Services> = Effect.Success<ReturnType<typeof make<Services>>>
