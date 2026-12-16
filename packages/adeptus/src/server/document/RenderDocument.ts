import {
  Array as Arr,
  Boolean as Bool,
  Clock,
  Context,
  Effect,
  Exit,
  Fiber,
  Match,
  MutableHashSet,
  Option,
  Scope,
} from "effect"
import { elapsedMillis } from "../../core/effect/Elapsed"
import type { DataKey, MatchId, RouteId, ScreenId } from "../../core/Ids"
import { CurrentTree, hrefIn, addressChain, prepareAddress, rootsOf, openRequestBranch } from "../../core/route/Route"
import type {
  AnyRoute,
  AsLayout,
  DecodedAddress,
  DecodedMatch,
  ErrorOf,
  MountedRoute,
  RouteTree,
} from "../../core/route/Route"
import { readsOnServer, type AnyRouteQuery } from "../../core/query/RouteQuery"
import { bindingOf, publish } from "../../core/query/PublishedResource"
import { makeInitial } from "../../core/router/Router"
import type { LevelRead } from "../../core/router/reads/Shapes"
import * as Renderer from "../../core/Renderer"
import type { ServerPayload } from "../../core/ServerPayload"
import * as Journal from "../../core/journal/Journal"
import { SessionIdentity } from "../../core/Session"
import * as Store from "../../core/store/Store"
import type { Cache } from "../../core/cache/CachePort"
import type { Loads } from "../../core/loads/Loads"
import { RouteNotFound } from "../../core/errors"
import type { InvalidRoutes, LoadError } from "../../core/errors"
import { contractAt } from "../../core/router/reads/Queries"
import { dataKeyOfMatch } from "../../core/cache/CacheKey"
import { dataKeyOf } from "../../core/router/reads/Addresses"
import { resourceAnswer } from "../../core/router/screen/Failures"
import { Screen } from "../../core/router/screen/State"
import type { ReadyScreen } from "../../core/router/screen/State"
import { appServices } from "../../core/effect/services"
import type { Navigation } from "../../core/Navigation"
import { withDefaults } from "../../dom/FallbackRenderer"
import { ViewRenderer } from "../../dom/DomView"
import { tableOf } from "../../dom/Definition"
import type { Definition } from "../../dom/Definition"
import { Dom } from "../../dom/Dom"
import { Outlet } from "../../dom/outlet/Outlet"
import { inertNavigator, Navigator, RouterStatus, staticRouterStatus } from "../../renderer/view/NavigationServices"
import { pageInfoOf } from "../../renderer/view/View"
import { mergeHeads } from "../../screen/page/Head"
import type { DocumentHead } from "../../screen/page/Head"
import { collectConfig } from "../../screen/PublicConfig"
import type { InvalidPages } from "../../screen/page/Page"
import type { ViewTools } from "../../dom/DomView"
import { lookupFor } from "../../screen/view/ViewRegistry"
import * as defaults from "../../dom/defaults"
import { complete, DEFAULT_STREAM_TIMEOUT, done, streaming } from "./DocumentResponse"
import type { Pending } from "./LateRead"
import { lateChunks } from "./LateChunk"
import type { Reply } from "./DocumentResponse"
import {
  branchEntry,
  onceAnswers,
  RenderIds,
  secret,
  serializeDocument,
  serializePayload,
  sharedReads,
  shippedWithScreen,
  tellRedacted,
} from "./RenderPayload"
import type { Queried } from "./RenderPayload"
import { entryAt } from "./PayloadTiming"
import { disclosedKeys, publicEntry } from "./PayloadDependencies"
import { loadingResources, writeScreen } from "./RenderScreen"
import type { DocumentScreen, Drawn, MountedViews, ResourceStates, RouteRegion } from "./RenderScreen"
import { accessDenied, unlessInterrupted } from "../Request"
import type { HandlerOptions } from "../HandlerOptions"
import type { Rejected } from "../Actions"
import type { BuiltPayload } from "./PublicJournal"
import * as Shell from "./Shell"
import { DocumentShell } from "./Shell"
import { Beyond, failedScreen, failureAt, nothingMore, sameKey, statusOf } from "./ScreenOutcome"

/** The title of a screen that has no page of its own to say one: the heading its
 * fallback view shows. A screen still loading says nothing yet. */
const fallbackHead = (screen: ServerPayload["screen"]): Option.Option<DocumentHead> =>
  Match.value(screen).pipe(
    Match.when("NotFound", () => Option.some({ title: "Page not found" })),
    Match.when(
      (kind) => kind === "Failed" || kind === "Invalid",
      () => Option.some({ title: "This page could not be opened" }),
    ),
    Match.orElse(() => Option.none<DocumentHead>()),
  )

/**
 * The page for a request, run in the request's scope, with its history and its store.
 * One decision a step, each ending the reply or handing on to the next: no route has
 * the address (404); its address does not decode (400); a guard leads elsewhere (302, or its own status)
 * or refuses (403, 500); a level lacks a public contract (the client loads it); and
 * otherwise the screen is loaded and drawn here.
 */
export const respond = <Routes extends AnyRoute, Services, Reads, PR, Layouts extends AnyRoute, Self>(
  app: Definition<Routes, Services, Reads, PR, Layouts, Self>,
  options: Omit<HandlerOptions<Routes | AsLayout<Layouts>>, "cache" | "actions" | "headers"> & {
    readonly reusable: Effect.Effect<boolean>
  },
  request: Request,
  routerScope: Scope.Scope,
  told: MutableHashSet.MutableHashSet<string>,
  nonce: string | undefined,
  rejected: Option.Option<Rejected>,
): Effect.Effect<
  Reply,
  InvalidPages | InvalidRoutes,
  Reads | PR | SessionIdentity | Cache | Loads | Navigation | Scope.Scope | DocumentShell | ViewRenderer
> =>
  Effect.gen(function* () {
    const url = new URL(request.url)
    const render = yield* (yield* RenderIds).next
    // The session the request is for, as the app provides it (`Session.fixed`, say): its
    // `requestLayer`'s, before the caller's.
    const identity = yield* (yield* SessionIdentity).current
    // The app's pages, made now, in the request's scope and with its services: a table
    // of this request's own.
    const views = yield* tableOf(app.tree, yield* app.pages)
    // The table was made just above, of this tree: it cannot be of another.
    const lookup = yield* Effect.orDie(lookupFor(app.tree, views))
    const template = yield* DocumentShell
    const shell = nonce === undefined ? template : Shell.withNonce(template, nonce)
    const fallbacks = defaults.fallbacksOf(app.screens)
    const renderer = withDefaults(yield* ViewRenderer)
    const noPage = pageInfoOf({ href: url.pathname + url.search, routeId: null })
    const initialBuiltins = Context.merge(
      Context.make(Navigator, inertNavigator),
      Context.make(RouterStatus, yield* staticRouterStatus(noPage)),
    )
    // The app's services, as the router keeps them: what a view of no level is drawn with.
    const tools: Pick<ViewTools, "url" | "href" | "services"> = {
      url,
      href: hrefIn.bind(undefined, app.tree),
      services: Context.merge(initialBuiltins, appServices(yield* Effect.context<Reads>())),
    }
    type AppScreen = DocumentScreen<ErrorOf<Routes | AsLayout<Layouts>>>
    const builtinsFor = (screen: AppScreen) => {
      const page =
        screen._tag === "Ready"
          ? pageInfoOf({ routeId: screen.routeId, href: url.pathname + url.search, params: screen.params })
          : noPage
      return Effect.map(
        staticRouterStatus(
          page,
          Option.map(rejected, (posted) => posted.submitted),
        ),
        (status) => Context.merge(Context.make(Navigator, inertNavigator), Context.make(RouterStatus, status)),
      )
    }
    const drawViews = (screen: AppScreen, mounted: Option.Option<MountedViews>) =>
      writeScreen(renderer, screen, lookup, fallbacks, tools, render, mounted).pipe(
        Effect.catchCause(
          unlessInterrupted((cause) =>
            Effect.as(Effect.logWarning("The view could not be drawn on the server.", cause), Option.none<Drawn>()),
          ),
        ),
      )
    const headOf = (
      screen: AppScreen,
      servicesOf: (part: { readonly matchId: MatchId }) => Context.Context<never>,
    ): Effect.Effect<DocumentHead | undefined> => {
      // A failed page has no head of its own: its layouts' heads, and the failure's title.
      if (screen._tag !== "Ready" && screen._tag !== "Failed") return Effect.succeed(undefined)
      const href = tools.url.pathname + tools.url.search
      const under = pageInfoOf({ routeId: screen.routeId, href, params: screen.params })
      const parts = screen._tag === "Ready" ? [...screen.layouts, screen] : screen.layouts
      const fallback = Option.toArray(fallbackHead(screen._tag))
      return Effect.try(() => {
        const collected: Array<DocumentHead> = []
        for (const part of parts) {
          const headSpec = Option.flatMap(lookup(part.routeId), (drawn) => drawn.head)
          if (Option.isSome(headSpec)) {
            collected.push(
              headSpec.value.evaluate(
                {
                  data: part.data,
                  params: part.params,
                  search: part.search,
                  url: tools.url,
                  href,
                  under,
                },
                servicesOf(part),
              ),
            )
          }
        }
        collected.push(...fallback)
        return collected.length > 0 ? mergeHeads(collected) : undefined
      }).pipe(
        Effect.catchCause(
          unlessInterrupted((cause) =>
            Effect.as(Effect.logWarning("The head could not be evaluated on the server.", cause), undefined),
          ),
        ),
      )
    }
    const config = collectConfig(typeof options.config === "function" ? options.config(request) : options.config)
    /** The client will load its own data. A marked shell can still have the screen drawn. */
    const clientOnly = (
      status: number,
      screen: ServerPayload["screen"],
      routeId: RouteId | null,
      initial: Option.Option<AppScreen>,
    ) => {
      // A refused form whose page the client would load answers with its form page.
      if (Option.isSome(rejected))
        return Effect.succeed(done(rejected.value.fallback, Option.some({ routeId, reason: "a posted form" })))
      const payload: BuiltPayload = {
        href: url.pathname + url.search,
        status,
        screen,
        routeId,
        rendered: false,
        render,
        identity,
        entries: [],
        pending: [],
        ...(config !== undefined ? { config } : {}),
      }
      const head = Option.getOrUndefined(fallbackHead(screen))
      return Match.valueTags(shell, {
        Marked: (marked) =>
          Effect.map(
            Option.match(initial, {
              onNone: () => Effect.succeedNone,
              onSome: (first) => drawViews(first, Option.none()),
            }),
            (drawn) =>
              complete(
                Shell.write(
                  marked,
                  {
                    html: Option.getOrElse(
                      Option.map(drawn, (one) => one.html),
                      () => "",
                    ),
                    payload: serializePayload({ ...payload, rendered: Option.isSome(drawn) }),
                    tail: "None",
                    render,
                    head,
                  },
                  nonce,
                ),
                status,
                Option.none(),
              ),
          ),
        Parsed: (parsed) =>
          Effect.map(parsed.parse, (dom) =>
            complete(
              Shell.writeParsed(dom, serializePayload(payload), false, nonce, head, render),
              status,
              Option.none(),
            ),
          ),
      })
    }
    // A query or an Effect loader with an explicit public contract.
    const queriedAt = (at: DecodedMatch): Option.Option<Queried> =>
      Option.map(contractAt(at), (query) => ({ at, query }))
    const keyAt = ({ at }: Queried) => dataKeyOf(at, url)

    const deferred = (page: DecodedAddress) =>
      clientOnly(
        200,
        "Loading",
        page.route.id,
        Option.some({
          _tag: "Loading",
          routeId: page.route.id,
          params: page.params,
          search: page.search,
          layouts: [],
        }),
      )

    // Authorize and build the branch before the first byte or load. A redirect
    // is a 302 unless it said another status. Guard refusals yield 403 and service failures yield 500.
    type DecodedChain<A extends DecodedAddress> = { readonly layouts: ReadonlyArray<A>; readonly page: A }
    const enter = Effect.fnUntraced(function* (chain: DecodedChain<DecodedAddress>) {
      const branch = [...chain.layouts, chain.page]
      // Without this fiber's Scope and span, as the router keeps them: a load they are
      // provided to runs in its own scope, under its own span.
      // Its tree too: what a guard's redirect to a route finds its address in.
      const services = Context.add(
        appServices(yield* Effect.context<Reads>()),
        CurrentTree,
        Option.some<RouteTree>(app.tree),
      )
      const { outcome, given } = yield* openRequestBranch(branch, url, services)
      return yield* Match.value(outcome).pipe(
        Match.tag("Redirect", ({ href, status }) =>
          Effect.succeed(done(new Response(null, { status, headers: { location: new URL(href, url).href } }))),
        ),
        Match.tag("Refused", (failure) =>
          clientOnly(
            Bool.match(accessDenied(failure), { onTrue: () => 403, onFalse: () => 500 }),
            "Failed",
            failure.at.id,
            Option.none(),
          ),
        ),
        Match.tag("Open", () =>
          Bool.match(
            branch.some(({ route }) => route.ssr === false),
            {
              onTrue: () => deferred(chain.page),
              onFalse: () => queried(chain, given),
            },
          ),
        ),
        Match.exhaustive,
      )
    })

    // A missing public contract or a redacted schema defers the entire branch
    // to the client before any loader runs, so no work is paid for twice.
    const queried = Effect.fnUntraced(function* (
      addresses: DecodedChain<DecodedAddress>,
      given: ReadonlyMap<MountedRoute, Context.Context<never>>,
    ) {
      const layouts = yield* Effect.forEach(addresses.layouts, (address) => prepareAddress(address, url))
      const page = yield* prepareAddress(addresses.page, url)
      const branch = [...layouts, page]
      const queries = branch.map(queriedAt)
      const blocked = Arr.zip(branch, queries)
        .filter(([, query]) => Option.isNone(query))
        .map(([at]) => at)
      if (blocked.length > 0) {
        options.onClientOnly?.(blocked.map((at) => at.route.id))
        yield* Effect.logDebug(
          "SSR deferred to the client. These routes lack a public data contract.",
          blocked.map((at) => at.route.id),
        )
      }
      const secrets = Arr.getSomes(queries).filter(({ query }) => secret(query))
      yield* tellRedacted(
        told,
        secrets.map(({ query }) => query),
      )
      return yield* Option.match(
        Option.filter(Option.all(queries), () => secrets.length === 0),
        {
          onNone: () => deferred(page),
          onSome: (levels) => rendered({ layouts, page }, levels, given),
        },
      )
    })

    // Every route of the screen has a public contract: loaded here, and drawn whether it is
    // Ready or Failed (its error view, with the status the app says).
    const rendered = Effect.fnUntraced(function* (
      chain: DecodedChain<DecodedMatch>,
      branch: ReadonlyArray<Queried>,
      given: ReadonlyMap<MountedRoute, Context.Context<never>>,
    ) {
      // Draws at once, once the views' code is here: a lazy view loads before the commit.
      const drawing: Renderer.RendererShape = { show: (_, apply) => apply, prepare: views.prepare }
      // The resources that are queries start as soon as their route's data is here,
      // beside a slower layout: whatever is fresh when the screen is drawn goes with it.
      const started = new Map<
        DataKey,
        { asked: AnyRouteQuery; fiber: Fiber.Fiber<Store.CacheRead, typeof LoadError.Type> }
      >()
      // The resource can finish while a slower layout is still loading. Time its
      // fiber, not the later join that writes the document.
      const clock = yield* Clock.Clock
      const durations = new Map<DataKey, number>()
      // The read each level of a screen was decided with, by screen: the one drawn says
      // what each of its entries holds, for how long, and which nobody may keep.
      const readsOf = new Map<ScreenId, ReadonlyArray<LevelRead>>()
      // Built for one render, which runs no action: what only the routes' actions use
      // is never read, so the server asks for what reading them needs alone.
      const serverJournal =
        options.includeJournal === true ? Option.some(yield* Journal.make({ size: 200 })) : Option.none<Journal.Kept>()
      const ambientJournal = yield* Journal.RouterJournal
      const journalService = Option.match(serverJournal, {
        onNone: () => ambientJournal,
        onSome: (kept) => Journal.fanout(kept, ambientJournal),
      })
      const router = yield* makeInitial(app.tree, {
        prepared: chain,
        given,
        resourceStarted: (key) => started.get(key),
        onResourceStarted: (key, asked, answer) => {
          started.set(key, { asked, fiber: answer })
          const start = clock.monotonicTimeNanosUnsafe()
          answer.addObserver(() => {
            durations.set(key, Math.trunc(elapsedMillis(start, clock.monotonicTimeNanosUnsafe())))
          })
        },
        onScreenReads: (screenId, reads) => readsOf.set(screenId, reads),
      }).pipe(
        Effect.provideService(Renderer.Renderer, drawing),
        // Acquire the router's subscriptions in the render scope.
        Effect.provideService(Scope.Scope, routerScope),
        Effect.provideService(Journal.RouterJournal, journalService),
      )
      yield* router.firstScreen
      const led = router.redirected()
      if (led !== null) return done(new Response(null, { status: led.status, headers: { location: led.href } }))
      const state = router.snapshot()
      const screen = state.screen
      const failed = failureAt(screen, branch)
      // The state the router keeps, read typed by the routes it was built with.
      // A screen drawn in answer to a refused form says so, unless it failed to load itself.
      const status = Option.match(
        Option.filter(rejected, () => screen._tag === "Ready"),
        {
          onNone: () => statusOf(screen._tag, failed, options.status?.(state) ?? Option.none()),
          onSome: (posted) => posted.status,
        },
      )

      // Only the entries this screen reads, each encoded with its own query's JSON codec
      // and with the time it may still be used: nothing else the store holds goes out.
      const screenReads = readsOf.get(screen.screenId) ?? []
      const shared = sharedReads(screenReads)
      const ofBranch = Arr.getSomes(
        yield* Effect.forEach(
          Arr.dedupeWith(
            branch.map((level) => ({ key: keyAt(level), query: level.query })),
            sameKey,
          ),
          branchEntry(shared),
        ),
      )

      // A Ready screen's resources that are queries: shipped now if the store holds them
      // fresh, or loaded here and sent later. Browser-only queries have no reservation.
      const resources = Effect.fnUntraced(function* (ready: typeof ReadyScreen.Type): Effect.fn.Return<Beyond> {
        const parts = [...ready.layouts, ready]
        const asked = parts.flatMap((part) =>
          Object.entries(part.resources).flatMap(([name, state]) =>
            Option.toArray(bindingOf(state))
              .filter(({ query }) => readsOnServer(query))
              .map((binding) => ({ part, name, binding, query: binding.query })),
          ),
        )
        yield* tellRedacted(told, asked.map(({ query }) => query).filter(secret))
        // A failed encoder and a deferred declaration have no key to serialize.
        const keyed = asked
          .filter(({ query }) => !secret(query))
          .flatMap((one) => Option.toArray(one.binding.key).map((key) => ({ ...one, key })))
        const withBranch = new Set(ofBranch.map(({ entry }) => entry.key))
        const news = Arr.dedupeWith(keyed, sameKey).filter(({ key }) => !withBranch.has(key))
        // Answered already, and fresh as it was read: it goes with the screen. The rest
        // goes later, as its read ends.
        const answered = (key: DataKey) =>
          Effect.flatMap(Clock.currentTimeMillis, (now) =>
            Effect.sync(() =>
              Option.flatMap(
                Option.flatMapNullishOr(Option.fromNullishOr(started.get(key)?.fiber), (fiber) => fiber.pollUnsafe()),
                (exit) =>
                  // Its response let it be kept, and it is still fresh: it goes with the screen,
                  // whether the request's cache kept it or not.
                  Option.filter(
                    Exit.getSuccess(exit),
                    (answer) => answer.storable && Store.remainingAt(answer.lifetime, answer.at, now).freshFor > 0,
                  ),
              ),
            ),
          )
        const fresh = Arr.getSomes(
          yield* Effect.forEach(news, (one) =>
            Effect.map(
              answered(one.key),
              Option.map((answer) => ({ ...one, answer })),
            ),
          ),
        )
        const freshKeys = new Set(fresh.map(({ key }) => key))
        const late = news.filter(({ key }) => !freshKeys.has(key))
        const entries = yield* Effect.forEach(fresh, ({ key, query, answer }) => shippedWithScreen(key, query, answer))
        // Use the same eligible snapshot for the initial HTML and payload. An early
        // read can finish between firstScreen and serialization, or fail its codec.
        const included = new Map([...ofBranch, ...entries].map(({ entry, data }) => [entry.key, data]))
        const states = new Map(
          parts.map((level) => [
            level.routeId,
            {
              ...loadingResources(level),
              ...Object.fromEntries(
                keyed
                  .filter(({ part, key }) => part === level && included.has(key))
                  .map(({ name, key, binding }) => [
                    name,
                    publish(binding, { _tag: "Ready", value: included.get(key) }),
                  ]),
              ),
            },
          ]),
        )
        const pending = late.map(({ part, name, key, query }): Pending => ({
          bindings: keyed
            .filter((binding) => binding.key === key)
            .map(({ part, name, query }) => ({ routeId: part.routeId, name, query })),
          key,
          query,
          elapsed: () => durations.get(key),
          read: resourceAnswer(
            Option.match(Option.fromNullishOr(started.get(key)?.fiber), {
              onSome: Fiber.join,
              onNone: () => router.readResource(part, name, key),
            }),
            part.routeId,
            query.source.definition,
          ),
        }))
        return Beyond.Resources({ entries: entries.map(({ entry }) => entry), pending, states })
      })

      const beyond = yield* Screen.match({
        Ready: resources,
        Failed: () => failedScreen(failed, keyAt),
        Loading: () => nothingMore,
        Invalid: () => nothingMore,
        NotFound: () => nothingMore,
      })(screen)
      const late = Beyond.$match(beyond, {
        Nothing: () => [],
        Failed: () => [],
        Resources: ({ pending }) => pending,
      })

      const payload = {
        render,
        identity,
        href: screen.href,
        status,
        screen: screen._tag,
        routeId: screen.routeId,
        rendered: false,
        entries: [
          ...ofBranch.map(({ entry }) => entry),
          ...Beyond.$match(beyond, {
            Nothing: () => [],
            Failed: ({ entry }) => Option.toArray(entry),
            Resources: ({ entries }) => entries,
          }),
        ],
        pending: late.map(({ key, query }) => ({ key, query: query.source.definition.name })),
        ...(config !== undefined ? { config } : {}),
      }
      // Private answers and dependencies need the final set of disclosed keys.
      const initialData = yield* onceAnswers(shared, branch, payload)
      const disclosed = disclosedKeys(payload)
      const serverEvents = yield* Option.match(serverJournal, {
        onNone: () => Effect.succeed(undefined),
        onSome: (kept) => kept.events,
      })
      const personal = Option.as(
        Option.liftPredicate(screenReads, (reads) => reads.some((read) => !read.storable)),
        { routeId: screen.routeId, reason: "a no-store read" as const },
      ).pipe(Option.orElse(() => Option.as(rejected, { routeId: screen.routeId, reason: "a posted form" as const })))
      const payloadFor = Effect.fnUntraced(function* (rendered: boolean) {
        const reusable = yield* Effect.when(
          options.reusable,
          Effect.succeed(Option.isNone(personal) && late.length === 0),
        )
        const now = yield* Clock.currentTimeMillis
        const entries = payload.entries.map((entry) => publicEntry(entryAt(entry, now), disclosed))
        // The status of the form the screen was drawn in answer to, for the client to go
        // on showing once it hydrates. A screen that failed to load itself shows none.
        const withAction = Option.match(
          Option.filter(rejected, () => screen._tag === "Ready"),
          {
            onNone: () => ({}),
            onSome: (posted) => ({ action: posted.shipped }),
          },
        )
        const withJournal = serverEvents !== undefined && serverEvents.length > 0 ? { journal: serverEvents } : {}
        return serializeDocument({
          ...payload,
          ...withJournal,
          ...withAction,
          entries,
          rendered,
          ...(Option.contains(reusable, true) && { sentAt: now }),
          ...(rendered && initialData.length > 0 && { initialData }),
        })
      })

      // Whether the screen can be drawn here, and with which states of its resources.
      const drawable = Beyond.$match(beyond, {
        Nothing: () => Option.none<ReadonlyMap<RouteId, ResourceStates>>(),
        Failed: () => Option.some(new Map()),
        Resources: ({ states }) => Option.some(states),
      })
      const screenBuiltins = yield* builtinsFor(screen)
      const servicesFor = (part: { readonly matchId: MatchId }) =>
        Context.merge(
          screenBuiltins,
          Option.getOrElse(router.servicesOf(part), () => Context.empty()),
        )
      const head = yield* headOf(screen, servicesFor)
      const written = yield* Match.valueTags(shell, {
        Marked: (marked) =>
          Effect.gen(function* () {
            const drawn = yield* Option.match(drawable, {
              onNone: () => Effect.succeedNone,
              onSome: (states) =>
                drawViews(
                  screen,
                  Option.some({ resources: states, dataKey: router[dataKeyOfMatch], servicesOf: servicesFor }),
                ),
            })
            const regions = Option.match(drawn, { onNone: () => [], onSome: (one) => one.regions })
            return {
              regions,
              drawn: Option.isSome(drawn),
              parts: Shell.write(
                marked,
                {
                  html: Option.getOrElse(
                    Option.map(drawn, (one) => one.html),
                    () => "",
                  ),
                  payload: yield* payloadFor(Option.isSome(drawn)),
                  tail: Shell.tailOf(late.length > 0, regions.length > 0),
                  render,
                  head,
                },
                nonce,
              ),
            }
          }),
        Parsed: (parsed) =>
          Effect.gen(function* () {
            const dom = yield* parsed.parse
            const root = Option.fromNullishOr(dom.document.querySelector<HTMLElement>(parsed.root))
            // Drawn and read in one go, the outlet mounted in a scope of its own: its unmount
            // empties the element, so the HTML is read before. The views draw with this
            // request's own document (`ViewTools.document`), never the global scope's, so
            // requests drawn at once never share one. A view that throws is a defect, and the
            // client draws that screen instead.
            const draw = (into: HTMLElement) =>
              Effect.scoped(
                Effect.map(Outlet.mount(router, into, views, { ...fallbacks, head: false }), () => into.innerHTML),
              ).pipe(Effect.provide(Dom.layer({ document: dom.document, base: () => url })))
            // The router draws a parsed shell with its own state, which holds no posted form.
            const html = yield* Option.match(
              Option.filter(root, () => Option.isSome(drawable) && Option.isNone(rejected)),
              {
                onNone: () => Effect.succeedNone,
                onSome: (into) =>
                  Effect.matchCauseEffect(draw(into), {
                    onSuccess: (html) => Effect.succeedSome(html),
                    onFailure: (cause) =>
                      Effect.as(
                        Effect.logWarning("The screen could not be drawn on the server; the client draws it.", cause),
                        Option.none<string>(),
                      ),
                  }),
              },
            )
            if (Option.isSome(root)) root.value.innerHTML = Option.getOrElse(html, () => "")
            return {
              regions: Arr.empty<RouteRegion>(),
              drawn: Option.isSome(html),
              parts: Shell.writeParsed(
                dom,
                yield* payloadFor(Option.isSome(html)),
                late.length > 0,
                nonce,
                head,
                render,
              ),
            }
          }),
      })
      // A refused form whose page could not be drawn here answers with its form page.
      if (Option.isSome(rejected) && !written.drawn) return done(rejected.value.fallback, personal)
      return yield* Arr.match(late, {
        onEmpty: () => Effect.succeed(complete(written.parts, status, personal)),
        onNonEmpty: (pending) =>
          streaming({
            routeId: screen.routeId,
            status,
            document: written.parts,
            chunks: lateChunks(payload, pending, written.regions, router.store, nonce),
            timeout: options.streamTimeout ?? DEFAULT_STREAM_TIMEOUT,
          }),
      })
    })

    const found = yield* addressChain(rootsOf(app.tree), url)
    return yield* Option.match(found, {
      onNone: () =>
        clientOnly(
          404,
          "NotFound",
          null,
          Option.some({
            _tag: "NotFound",
            routeId: null,
            error: new RouteNotFound({ href: url.pathname + url.search }),
          }),
        ),
      // Its address is decoded, which runs no loader, for its status.
      onSome: ({ page, layouts }) =>
        Match.valueTags(page, {
          Decoded: (decoded) => enter({ layouts, page: decoded }),
          Invalid: (invalid) =>
            clientOnly(
              400,
              "Invalid",
              invalid.route.id,
              Option.some({ _tag: "Invalid", routeId: invalid.route.id, error: invalid.error }),
            ),
        }),
    })
  })
