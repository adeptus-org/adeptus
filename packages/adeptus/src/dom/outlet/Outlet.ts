import { Array as Arr, Clock, Context, Duration, Effect, FiberSet, MutableRef, Option, Result } from "effect"
import type { Scope } from "effect"
import { RouterJournal } from "../../core/journal/Journal"
import type { ServerPayload } from "../../core/ServerPayload"
import type { MatchId, RouteId } from "../../core/Ids"
import { recording, type Work } from "./OutletRecording"
import { ScreenInspection } from "./ScreenInspection"
import type { AnyRoute, AsLayout, ErrorOf } from "../../core/route/Route"
import type { Views } from "../DomView"
import { lookupFor } from "../../screen/view/ViewRegistry"
import type { ForeignViews } from "../../screen/page/Page"
import { end, ended, mountWithListeners, placed } from "../view/ViewListeners"
import type { Listeners } from "../view/ViewListeners"
import type { View } from "../../renderer/view/View"
import { pageInfoOf } from "../../renderer/view/View"
import type { PageInfo } from "../../renderer/view/View"
import type { ScreenShown } from "../view/ViewStatus"
import { makeRouterServices } from "../view/RouterServices"
import { toolsFor } from "../view/ViewTools"
import { dataKeyOfMatch, type redrawFailed } from "../../core/cache/CacheKey"
import type { Router } from "../../core/router/Router"
import { Screen } from "../../core/router/screen/State"
import type { LayoutScreen, ReadyData as ReadyScreenData, RouterState } from "../../core/router/screen/State"
import { detached } from "../../core/effect/services"
import { viewScope, withChildSlot } from "../../renderer/Markers"
import type { ViewKind } from "../../renderer/Markers"
import { withDefaults } from "../FallbackRenderer"
import { ViewRenderer } from "../DomView"
import { Dom } from "../Dom"
import { isFocusable } from "../../renderer/Nodes"
import { makeDocumentHead } from "./DocumentHeadDom"
import * as Marks from "./Marks"
import * as Announcer from "./Announcer"
import { findMark, outletMark, slotMark } from "./OutletMarks"
import type { Mark } from "./OutletMarks"
import { nothing, viewsOn } from "./OutletScreen"
import type { Applied, Frame, LayoutDrawn, Level, OnScreen, Stopped } from "./OutletScreen"
import { contentOf, FramePlan, pageViewOf, plan, Plan, told, viewOf } from "./OutletPlan"
import type { Content, ScreenData } from "./OutletPlan"
import type { Fallbacks } from "../DomView"

/** How the outlet draws: the app's own views for what a route does not draw itself
 * (`Fallbacks`), and what it does around a screen.
 *
 * @since 0.1.0
 * @category Views
 */
export interface OutletOptions<E = unknown> extends Fallbacks<E> {
  /** The render whose metadata belongs to this outlet, even if its view did
   * not render. A detached preview opts out of document metadata entirely. */
  readonly head?: false | Pick<ServerPayload, "render"> | undefined
  /** The initial screen whose matching layout, frame and page may adopt the document. */
  readonly adopt?: Pick<ServerPayload, "routeId" | "href" | "render" | "screen"> | undefined
  /** After a new page is drawn: to set the title, for instance. */
  readonly onScreen?: ((outlet: HTMLElement) => void) | undefined
  /** How long a navigation waits before the element that started it says it is
   * pending, so a fast one never flashes: a Duration (`"150 millis"`), or a number of
   * milliseconds. Defaults to 100 ms. */
  readonly pendingAfter?: Duration.Input | undefined
}

/**
 * Draws each route's `view`, `errorView` or `loadingView` into `outlet`, inside
 * the layouts of its chain.
 *
 * A layout stays in the document for as long as the pages under it change: only
 * its `data-router-outlet` is redrawn, so what the layout holds of its own (a field
 * being typed in, an open panel) stays. A layout whose data changes hears it through
 * `onUpdate`, and which page is under it through `onPage`. The same page updated in
 * place (a resource arriving, the data loaded again, its query changed) is told
 * through `onUpdate` too, and is not drawn again.
 *
 * For each state the router publishes it decides first, from values alone
 * (`OutletPlan.plan`), and then does what was decided (`apply`): the only place that
 * mounts a view, ends its listeners or tells it something.
 *
 * It draws with the document of `Dom`, handed to every view (`ViewTools.document`): a
 * server's own, one per request, or the page's. Nothing of it reads the global scope.
 */
export const mount = /*#__PURE__*/ Effect.fn("Outlet.mount")(function* <R extends AnyRoute, L extends AnyRoute = never>(
  router: Pick<
    Router<NoInfer<R> | AsLayout<L>>,
    | "tree"
    | "reload"
    | "retryResource"
    | "navigate"
    | "back"
    | "forward"
    | "urlAt"
    | "block"
    | "subscribe"
    | "subscribeRenderer"
    | "link"
    | "snapshot"
    | "store"
    | "servicesOf"
    | "services"
    | typeof dataKeyOfMatch
    | typeof redrawFailed
  >,
  outlet: HTMLElement,
  views: Views<R>,
  options: OutletOptions<ErrorOf<NoInfer<R> | AsLayout<NoInfer<L>>>>,
): Effect.fn.Return<Drawn, ForeignViews, Scope.Scope | Dom | ViewRenderer> {
  type Rt = R | AsLayout<L>
  const lookup = yield* lookupFor(router.tree, views)
  const dom = yield* Dom
  const renderer = withDefaults(yield* ViewRenderer)
  // What the app left unsaid, said once: nothing to do after a screen, 100 ms.
  const onScreen = options.onScreen ?? (() => undefined)
  const pendingAfter = Duration.fromInputUnsafe(options.pendingAfter ?? 100)
  // What a view asks for (a navigation, a change to the cache) runs in this
  // scope, and ends with it.
  const run = yield* detached(FiberSet.makeRuntime<never>())
  /** A warning for the app's developer, through the app's `Logger`. */
  const warn = (message: string) => void run(Effect.logWarning(message))
  const dataKey = router[dataKeyOfMatch]
  const reload = () => void run(router.reload)
  const builtin = makeRouterServices<Rt>(router, dom.base)
  const routerWithBuiltins = { ...router, services: Context.merge(builtin.context, router.services) }
  const tools = yield* toolsFor<Rt>(routerWithBuiltins, run)
  /** The services of the level a part on screen is drawn in: the router's own for
   * it. A part it did not mount (none it publishes) is drawn with none. */
  const servicesOf = (part: { readonly matchId: MatchId }) =>
    Context.merge(
      builtin.context,
      Option.getOrElse(router.servicesOf(part), () => Context.empty()),
    )

  // What is on screen ----------------------------------------------------------

  const shown = MutableRef.make(nothing<Rt>())
  /** The server's first screen, while the outlet may still adopt its HTML: only for
   * the first screen it draws, and only if that is the one the server wrote. */
  const adopting = MutableRef.make(Option.fromNullishOr(options.adopt))

  /** The server's HTML for a view, if the document has it: the container's first
   * element, written by the same render for the same view. */
  const adoptFrom = (container: Option.Option<Element>, kind: ViewKind, id: RouteId | null): Option.Option<Element> =>
    Option.flatMap(MutableRef.get(adopting), (initial) =>
      Option.flatMap(container, (within) => Option.fromNullishOr(within.firstElementChild)).pipe(
        Option.filter(
          (root) =>
            root.getAttribute("data-router-render") === initial.render &&
            root.getAttribute("data-router-scope") === viewScope(kind, Option.fromNullishOr(id)),
        ),
      ),
    )

  const isInitial = (initial: { readonly routeId: RouteId | null; readonly href: string }, screen: ScreenShown) =>
    screen.routeId === initial.routeId && screen.href.split("#")[0] === initial.href.split("#")[0]

  /** The Loading screen the document starts on when the answer the server drew it with
   * has expired. Its page stays as the server wrote it, with no view mounted, until a
   * read answers. Known by the very screen: the Loading of another session is another
   * one, and clears what was drawn for the session before. */
  const awaited = MutableRef.make(
    Option.liftPredicate(
      router.snapshot().screen,
      (screen) =>
        screen._tag === "Loading" &&
        Option.exists(
          MutableRef.get(adopting),
          (initial) =>
            initial.screen === "Ready" &&
            isInitial(initial, screen) &&
            outlet.firstElementChild?.getAttribute("data-router-render") === initial.render,
        ),
    ),
  )
  const awaits = (screen: unknown) => Option.exists(MutableRef.get(awaited), (first) => first === screen)

  /** Ends the wait. The new answer may bind a region to another key than the server's
   * did: what the server wrote in it, or still sends for it, is no longer its content. */
  const endWait = () => {
    if (Option.isNone(MutableRef.getAndSet(awaited, Option.none()))) return
    for (const region of outlet.querySelectorAll("[data-router-region][data-router-render]"))
      if (region.getAttribute("data-router-render") === options.adopt?.render)
        region.removeAttribute("data-router-render")
  }

  // Keep an adopted node connected even when the shell indents it with whitespace.
  const place = (container: HTMLElement, node: Node) => {
    if (node.parentNode === container) {
      for (const sibling of Array.from(container.childNodes).filter((other) => other !== node)) sibling.remove()
    } else container.replaceChildren(node)
  }

  /** Where the page goes under these layouts: the innermost one's outlet, or the outlet itself. */
  const targetOf = (levels: ReadonlyArray<Level<Rt>>): HTMLElement =>
    Option.match(Arr.last(levels), { onNone: () => outlet, onSome: (level) => level.outlet })

  /** The element a view marked for what goes inside it: one is added at its end,
   * with a warning, when it marked none. */
  const markedIn = (node: Node, mark: Mark, routeId: RouteId): HTMLElement =>
    findMark(Option.some(node), mark).pipe(
      Option.getOrElse(() => {
        warn(mark.missing(routeId))
        const added = dom.document.createElement("div")
        added.setAttribute(mark.attribute, "")
        node.appendChild(added)
        return added
      }),
    )

  // Doing what was decided -----------------------------------------------------

  const lastHref = MutableRef.make<string | undefined>(undefined)
  /** Deliver each content change once. Even a listener that throws has received
   * that snapshot. A pending link must be able to navigate away from its view. */
  const updateViews = (on: OnScreen<Rt>, planned: Plan, screen: ScreenShown): Applied<Rt> => {
    let failure = Option.none<unknown>()
    // Told with the screen's address as it is now: its query may be what changed.
    const url = new URL(screen.href, dom.base())
    // A self-link can retain fields owned by another level. A search-only
    // navigation changes the URL for every retained view, even if its own
    // decoded search stayed the same. A new screen already tells layouts via onPage.
    const newAddress = MutableRef.getAndSet(lastHref, screen.href) !== screen.href && planned._tag === "Keep"
    /** Tells a view what it shows now, with the store key of that data (its query
     * may have led to another), read off the part of this screen it draws. */
    const notify = (own: Listeners<Rt>, next: Content, part: LayoutScreen | ReadyScreenData) => {
      const change = {
        ...next,
        url,
        under: pageInfoOf(screen),
        dataKey: dataKey({ routeId: part.routeId, matchId: part.matchId, key: next.key }),
      }
      for (const listener of own.updates) {
        try {
          listener(change)
        } catch (error) {
          if (Option.isNone(failure)) failure = Option.some(error)
        }
      }
      return next
    }
    const kept = planned._tag === "Keep" ? on.levels.length : planned.kept
    const levels = on.levels.map((level, index) => {
      const layout = Arr.get(planned.layouts, index)
      if (index >= kept || Option.isNone(layout)) return level
      const next = told(level.content, layout.value)
      if (Option.isSome(next)) return { ...level, content: notify(level.own, next.value, layout.value) }
      return newAddress ? { ...level, content: notify(level.own, level.content, layout.value) } : level
    })
    let page = on.page
    if (planned._tag === "Keep" && Option.isSome(page)) {
      const next = Option.isNone(planned.tell) && newAddress ? page.value.content : planned.tell
      // A page with content is a ready one: a screen keeps its kind as long as its id.
      if (Option.isSome(next) && Screen.guards.Ready(screen)) {
        const content = notify(page.value.own, next.value, screen)
        page = Option.some({ ...page.value, content: Option.some(content) })
      }
    }
    const shown = { ...on, levels, page }
    return Option.match(failure, {
      onNone: () => Result.succeed(shown),
      onSome: (error) => Result.fail({ shown, error }),
    })
  }

  const mountLayout = (layout: LayoutScreen, under: PageInfo, into: HTMLElement): Result.Result<Level<Rt>, unknown> =>
    mountWithListeners((own) =>
      Result.try(() => {
        // A layout whose module is not here is drawn as nothing around its pages: a
        // stand-in, replaced once its view is there.
        const drawn = Option.match(
          Option.flatMap(lookup(layout.routeId), (route) => route.ready.now()),
          {
            onNone: (): LayoutDrawn => {
              warn(`The view of layout ${layout.routeId} is not loaded; its pages are drawn without it.`)
              return { standIn: true, node: dom.document.createDocumentFragment() }
            },
            onSome: (view): LayoutDrawn => ({
              standIn: false,
              node: renderer.mount(
                view,
                {
                  ...withChildSlot(tools(under.href, own), "outlet"),
                  routeId: layout.routeId,
                  dataKey: dataKey(layout),
                  params: layout.params,
                  search: layout.search,
                  data: layout.data,
                  resources: layout.resources,
                  services: servicesOf(layout),
                  under,
                  onUpdate: (listener) => own.updates.push(listener),
                },
                adoptFrom(Option.some(into), "layout", layout.routeId),
              ),
            }),
          },
        )
        const inner = markedIn(drawn.node, outletMark, layout.routeId)
        place(into, drawn.node)
        placed(own)
        return {
          own,
          routeId: layout.routeId,
          key: layout.key,
          scoped: layout.scoped,
          params: layout.params,
          search: layout.search,
          standIn: drawn.standIn,
          outlet: inner,
          content: contentOf(layout),
        }
      }),
    )

  /** Mounts the layouts the screen has besides those on screen, each inside the one
   * before it. Stops at the first whose view throws, with those mounted by then. */
  const mountLevels = (on: OnScreen<Rt>, layouts: ReadonlyArray<LayoutScreen>, under: PageInfo): Applied<Rt> => {
    const start: Applied<Rt> = Result.succeed(on)
    return Arr.reduce(layouts, start, (applied, layout) =>
      Result.flatMap(applied, (so) =>
        Result.mapBoth(mountLayout(layout, under, targetOf(so.levels)), {
          onSuccess: (level): OnScreen<Rt> => ({ ...so, levels: [...so.levels, level] }),
          onFailure: (error): Stopped<Rt> => ({ shown: so, error }),
        }),
      ),
    )
  }

  /** The innermost outlet is what moves when only the page changes. */
  const nameMoving = (levels: ReadonlyArray<Level<Rt>>) => {
    for (const level of levels) level.outlet.style.viewTransitionName = ""
    const innermost = Arr.last(levels)
    if (Option.isSome(innermost)) innermost.value.outlet.style.viewTransitionName = "router-outlet"
  }

  const mountFrame = (
    framed: typeof FramePlan.cases.Mount.Type,
    into: HTMLElement,
  ): Result.Result<Frame<Rt>, unknown> =>
    mountWithListeners((own) =>
      Result.try(() => {
        const made = framed.draw(
          withChildSlot(tools(framed.href, own), "frame"),
          adoptFrom(Option.some(into), "frame", framed.routeId),
        )
        const slot = markedIn(made, slotMark, framed.routeId)
        place(into, made)
        placed(own)
        return { own, routeId: framed.routeId, href: framed.href, slot }
      }),
    )

  /**
   * Draws the route's frame again around the page that stays (its address is
   * another: a search of the same screen). The page's nodes move into the new slot
   * as they are, with what was typed in them, and the focus goes back where it was.
   * If the frame throws, nothing on screen changes.
   */
  const reframe = (on: OnScreen<Rt>, framed: typeof FramePlan.cases.Mount.Type): Applied<Rt> => {
    const into = targetOf(on.levels)
    const page = Array.from(Option.match(on.frame, { onNone: () => into, onSome: (frame) => frame.slot }).childNodes)
    const focused = Option.fromNullishOr(into.ownerDocument.activeElement).pipe(
      Option.filter((element) => page.some((node) => node.contains(element))),
      Option.filter(isFocusable),
    )
    return Result.mapBoth(mountFrame(framed, into), {
      onSuccess: (frame): OnScreen<Rt> => {
        frame.slot.replaceChildren(...page)
        if (Option.isSome(focused)) focused.value.focus({ preventScroll: true })
        end(Option.toArray(on.frame))
        return { ...on, frame: Option.some(frame) }
      },
      onFailure: (error): Stopped<Rt> => ({ shown: on, error }),
    })
  }

  /**
   * Draws the page and puts it in the document, in one mount: if its view or its
   * frame's throws, what the page subscribed to ends with it. The route's frame,
   * drawn with its params alone, stays while its state changes on the same address;
   * another route or address draws it anew. The page goes in its frame's slot, or
   * where the layouts leave it when it has no frame.
   */
  const mountPage = (on: OnScreen<Rt>, screen: ScreenShown, planned: typeof Plan.cases.Mount.Type): Applied<Rt> => {
    const into = targetOf(on.levels)
    const existingContainer: Option.Option<Element> = FramePlan.match(planned.frame, {
      Mount: (framed) => findMark(adoptFrom(Option.some(into), "frame", framed.routeId), slotMark),
      Keep: () => Option.some(Option.match(on.frame, { onNone: () => into, onSome: (frame) => frame.slot })),
      None: () => Option.some(Option.match(on.frame, { onNone: () => into, onSome: (frame) => frame.slot })),
    })
    const adopt = adoptFrom(existingContainer, "page", screen.routeId)
    let byPage = false
    const mounted = mountWithListeners<Rt, OnScreen<Rt>>((own) =>
      Result.gen(function* () {
        const node = yield* Result.try({
          try: () =>
            planned.draw({
              dataKey,
              tools: tools(screen.href, own, Option.some(screen.screenId)),
              adopt,
              reload,
              services: servicesOf,
              onUpdate: (listener) => own.updates.push(listener),
            }),
          catch: (error) => {
            byPage = true
            return error
          },
        })
        const frame = yield* FramePlan.match(planned.frame, {
          None: () => Result.succeed(on.frame),
          Keep: () => Result.succeed(on.frame),
          Mount: (framed) => Result.map(mountFrame(framed, into), Option.some),
        })
        return yield* Result.try((): OnScreen<Rt> => {
          const container = Option.match(frame, { onNone: () => into, onSome: (around) => around.slot })
          place(container, node)
          placed(own)
          return {
            levels: on.levels,
            frame,
            page: Option.some({ screenId: screen.screenId, own, content: planned.content }),
          }
        })
      }),
    )
    return Result.mapError(mounted, (error): Stopped<Rt> => ({ shown: on, error, byPage }))
  }

  /** Says a new page is on screen: to the document, to the layouts over it, to the app. */
  const announce = (next: OnScreen<Rt>, screen: ScreenShown): Applied<Rt> =>
    Result.mapBoth(
      Result.try(() => {
        outlet.dataset.route = screen.routeId ?? "none"
        for (const level of next.levels) {
          for (const listener of level.own.pages) listener(pageInfoOf(screen))
        }
        onScreen(outlet)
      }),
      { onSuccess: () => next, onFailure: (error): Stopped<Rt> => ({ shown: next, error }) },
    )

  /** Says another page is about to be drawn, to every view on screen: `beforePage`. */
  const foretell = (on: OnScreen<Rt>, screen: ScreenShown): Result.Result<void, unknown> =>
    Result.try(() => {
      for (const { own } of viewsOn(on)) {
        for (const listener of own.leaves) listener(pageInfoOf(screen))
      }
    })

  /** Does what was decided: what is on screen, and the plan, to what is on screen next. */
  const apply = (on: OnScreen<Rt>, screen: ScreenShown, planned: Plan): Applied<Rt> =>
    Plan.match(planned, {
      Keep: ({ frame }) =>
        FramePlan.match(frame, {
          None: () => Result.succeed(on),
          Keep: () => Result.succeed(on),
          Mount: (framed) => reframe(on, framed),
        }),
      Mount: (mounting) => {
        // What goes: the layouts the screen does not keep, the page (the screen is
        // another's, drawn or not), and the frame unless the page is drawn in it.
        const staying = on.levels.slice(0, mounting.kept)
        const leaving = FramePlan.match(mounting.frame, {
          Keep: () => Option.none<Frame<Rt>>(),
          None: () => on.frame,
          Mount: () => on.frame,
        })
        // Told while the document is still as the reader left it: what goes, and what stays.
        const foretold = foretell(on, screen)
        end([...on.levels.slice(mounting.kept), ...Option.toArray(on.page), ...Option.toArray(leaving)])
        // What is on screen if nothing more gets drawn: the page of this screen, ended.
        const left: OnScreen<Rt> = {
          levels: staying,
          frame: FramePlan.match(mounting.frame, {
            Keep: () => on.frame,
            None: () => Option.none(),
            Mount: () => Option.none(),
          }),
          page: Option.some({ screenId: screen.screenId, own: ended(), content: Option.none() }),
        }
        return Result.mapError(foretold, (error): Stopped<Rt> => ({ shown: left, error })).pipe(
          Result.flatMap(() => mountLevels(left, mounting.layouts.slice(mounting.kept), pageInfoOf(screen))),
          Result.tap((leveled) => nameMoving(leveled.levels)),
          Result.flatMap((leveled) => mountPage(leveled, screen, mounting)),
          Result.flatMap((next) => announce(next, screen)),
        )
      },
    })

  /** A failure without layouts: whatever of it can be drawn is what the outlet shows. */
  const isLast = (screen: ScreenData<ErrorOf<Rt>>) => Screen.guards.Failed(screen) && screen.layouts.length === 0

  /** A failure whose own view could not be drawn, or its route's frame: the app's error
   * view takes the outlet, or nothing does if that is what threw. The page before is gone
   * either way, and never stays as if it still worked. */
  const lastResort = (stopped: Stopped<Rt>, screen: ScreenData<ErrorOf<Rt>>): Stopped<Rt> => {
    const undrawn = Option.exists(stopped.shown.page, ({ own }) => own.lifetime.signal.aborted)
    if (!undrawn || !isLast(screen)) return stopped
    end(viewsOn(stopped.shown))
    MutableRef.set(adopting, Option.none())
    const emptied = (): Stopped<Rt> => {
      outlet.replaceChildren()
      return { ...stopped, shown: { ...nothing<Rt>(), page: stopped.shown.page } }
    }
    const threw = Option.filter(pageViewOf(screen, lookup, options), () => stopped.byPage === true)
    if (Option.exists(threw, (view) => view === options.errorView)) return emptied()
    const bare = plan<ErrorOf<Rt>>(nothing<Rt>(), screen, () => Option.none(), options, renderer)
    return Result.match(apply(nothing<Rt>(), screen, bare), {
      onSuccess: (shown) => ({ ...stopped, shown }),
      onFailure: emptied,
    })
  }

  const draw = (
    state: RouterState<Rt>,
    screen: ScreenData<ErrorOf<Rt>> = state.screen,
  ): Result.Result<Work, unknown> => {
    const on = MutableRef.get(shown)
    if (awaits(screen)) return Result.succeed("keep")
    endWait()
    MutableRef.update(
      adopting,
      Option.filter((initial) => screen._tag === initial.screen && isInitial(initial, screen)),
    )
    const priorRoot = Option.isSome(MutableRef.get(adopting)) ? outlet.firstElementChild : null
    const planned = plan<ErrorOf<Rt>>(on, screen, lookup, options, renderer)
    const applied = Result.flatMap(updateViews(on, planned, screen), (updated) => apply(updated, screen, planned)).pipe(
      Result.mapError((stopped) => lastResort(stopped, screen)),
    )
    MutableRef.set(adopting, Option.none())
    // What is on screen is known either way, and kept before anything is thrown.
    MutableRef.set(shown, Result.match(applied, { onSuccess: (next) => next, onFailure: (stopped) => stopped.shown }))
    // The router fails the commit with what a view threw, given back as it was.
    return Result.mapBoth(applied, {
      onFailure: (stopped) => stopped.error,
      onSuccess: (next): Work => {
        let notified = false
        for (const { own } of viewsOn(next)) {
          for (const watch of own.watches) if (watch.tell(state)) notified = true
        }
        if (planned._tag === "Mount") return priorRoot && outlet.firstElementChild === priorRoot ? "adopt" : "mount"
        if (
          planned.frame._tag === "Mount" ||
          next.page !== on.page ||
          next.levels.some((level, index) => level !== on.levels[index])
        )
          return "update"
        return notified ? "watch" : "keep"
      },
    })
  }

  const marks = yield* Marks.make(router, { pendingAfter, run })
  const announcer = yield* Announcer.make<Rt>(dom.document, outlet, { pendingAfter, run, warn })
  const documentHead =
    options.head === false
      ? undefined
      : makeDocumentHead({
          document: dom.document,
          render: options.head?.render ?? options.adopt?.render,
          base: dom.base,
          lookup,
          servicesOf,
          appServices: routerWithBuiltins.services,
          run,
        })
  const inspector = yield* ScreenInspection
  const inspection = inspector?.attach<ErrorOf<Rt>>(
    outlet,
    () => router.snapshot().screen,
    // A preview of the inspector's is drawn at its own edge, where a failure is thrown.
    (preview) => Result.getOrThrow(draw(router.snapshot(), preview)),
  )

  const journal = yield* RouterJournal
  const clock = yield* Clock.Clock
  const record = journal.enabled ? recording(outlet, journal, clock, inspection) : undefined
  const follow = (state: RouterState<Rt>): Result.Result<void, unknown> => {
    inspection?.reset()
    const drawn = record ? record(state, draw) : draw(state)
    // The last resort is on screen though its own view failed: the rest says so too.
    if (Result.isSuccess(drawn) || isLast(state.screen)) {
      builtin.sync(state)
      // The server's title and tags stay with its page.
      if (!awaits(state.screen)) documentHead?.sync(state.screen)
      marks.follow(state)
      announcer.follow(state)
    }
    return Result.map(drawn, () => undefined)
  }
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      inspection?.dispose()
      end(viewsOn(MutableRef.get(shown)))
      documentHead?.clear()
      marks.clear()
      announcer.clear()
      // Unmounted: what it drew goes with it.
      outlet.replaceChildren()
      delete outlet.dataset.route
    }),
  )
  yield* Effect.orDie(Effect.fromResult(follow(router.snapshot())))
  // Followed until the scope ends, and no longer by the time the document is emptied.
  yield* Effect.acquireRelease(
    Effect.sync(() => router.subscribeRenderer(follow)),
    (stop) => Effect.sync(stop),
  )

  /** Each view on screen, with the view its route has for it now. */
  const viewsNow = (
    on: OnScreen<Rt>,
    screen: ScreenData<ErrorOf<Rt>>,
  ): ReadonlyArray<readonly [Listeners<Rt>, Option.Option<View<never>>]> => [
    ...on.levels.map(
      (level) => [level.own, viewOf(lookup, level.routeId, (drawn) => Option.some(drawn.ready))] as const,
    ),
    ...Option.toArray(on.frame).map(
      (frame) => [frame.own, viewOf(lookup, frame.routeId, (drawn) => drawn.frame)] as const,
    ),
    ...Option.toArray(on.page).map((page) => [page.own, pageViewOf(screen, lookup, options)] as const),
  ]
  const redraw = Effect.suspend(() => {
    const state = router.snapshot()
    // Nothing is mounted yet: the read's answer is drawn with the new views.
    if (awaits(state.screen)) return Effect.void
    const on = MutableRef.get(shown)
    const swapped = viewsNow(on, state.screen).every(
      ([own, view]) => own.swaps.length > 0 && Option.exists(view, (next) => own.swaps.every((swap) => swap(next))),
    )
    if (swapped) return Effect.sync(() => documentHead?.sync(state.screen))
    // Drawn anew: where the reader was in the document stays.
    const window = Option.fromNullishOr(dom.document.defaultView)
    const at = Option.map(window, (view) => [view.scrollX, view.scrollY] as const)
    end(viewsOn(on))
    MutableRef.set(shown, nothing())
    return Effect.fromResult(follow(state)).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          if (Option.isSome(window) && Option.isSome(at)) window.value.scrollTo(...at.value)
        }),
      ),
    )
  })
  return { redraw }
})

/** What a mounted outlet can be asked besides following the router. */
export interface Drawn {
  /**
   * Draws the screen on display again with the views its table holds now (once the
   * app's code changed in development): each view on screen draws its route's view
   * over what it drew, keeping its elements, what is typed in them and its components'
   * state. When one cannot (a view of its own DOM code, a view whose code is not here),
   * the whole screen is drawn anew; the router, its store and the address stay as they
   * are either way. Fails with what a view threw.
   */
  readonly redraw: Effect.Effect<void, unknown>
}

/** The element a router's screens are drawn in, for a renderer put together by hand:
 * what `WebRouter.layer` mounts in its `root`.
 *
 * @since 0.1.0
 * @category Views
 */
export const Outlet = {
  /** Draws the router's screens into an element, each route by its views, inside the
   * layouts of its chain, for as long as its scope lasts.
   *
   * A layout stays in the document while the pages under it change: only its
   * `data-router-outlet` is redrawn. It draws in the document of `Dom` with the
   * `ViewRenderer` provided, and fails with `ForeignViews` when the views table was made
   * for another route tree than the router's.
   *
   * @since 0.1.0
   * @category Views
   */
  mount,
}
