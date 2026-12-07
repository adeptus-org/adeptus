import { Array as Arr, Cause, Duration, Effect, Equal, FiberSet, Option, Result } from "effect"
import type { Scope } from "effect"
import type { RouteId } from "../core/Ids"
import type { ActionStatus, AnyRoute, LinkStatus } from "../core/Route"
import { key as storeKey } from "../core/Store"
import type { PageInfo, SubmitStatus, Views, ViewTools } from "./View"
import { actionKeyOf } from "../core/Router"
import type { ActionRun, ActionRunStatus, LayoutScreen, Router, RouterState } from "../core/Router"
import { detached } from "../core/services"
import { Dom, isForm, isParent, isSubmitter } from "./Dom"
import * as Marks from "./Marks"
import { contentOf, FramePlan, plan, Plan, told } from "./OutletPlan"
import type { Content, Fallbacks, Mounted, MountedFrame, MountedLayout, MountedPage } from "./OutletPlan"

/** The outlet draws any routes: it reads the state as the router's schema has it,
 * which is the value the router keeps, before the routes type it. */
const erased = <Rt extends AnyRoute>(state: RouterState<Rt>): typeof RouterState.Type => state

/** How the outlet draws: the app's own views for what a route does not draw itself
 * (`Fallbacks`), and what it does around a screen. */
export interface OutletOptions extends Fallbacks {
  /** After a new page is drawn: to set the title, for instance. */
  readonly onScreen?: ((outlet: HTMLElement) => void) | undefined
  /** How long a navigation waits before the element that started it says it is
   * pending, so a fast one never flashes: a Duration (`"150 millis"`), or a number of
   * milliseconds. Defaults to 100 ms. */
  readonly pendingAfter?: Duration.Input | undefined
}

// What a view listens to ---------------------------------------------------------

type Update = (next: Content) => void
type PageListener = (page: PageInfo) => void

/** Something of the router's state a view follows (a link, an action, what an element
 * sent): told now, and again only when what it says changed. */
interface Watch<Rt extends AnyRoute> {
  readonly tell: (state: RouterState<Rt>) => void
}

/** What a watch reads in a state: what it says, and what tells one saying from another. */
interface Reading<Said> {
  readonly said: Said
  /** Compared with the last one: said again only when this is another. */
  readonly key: unknown
}

const watching = <Rt extends AnyRoute, Said>(
  read: (state: RouterState<Rt>) => Reading<Said>,
  listener: (said: Said) => void,
): Watch<Rt> => {
  let last = Option.none<unknown>()
  return {
    tell: (state) => {
      const next = read(state)
      if (Option.exists(last, (key) => Equal.equals(key, next.key))) return
      last = Option.some(next.key)
      listener(next.said)
    },
  }
}

/** What one drawn view listens to, dropped with it. */
interface Listeners<Rt extends AnyRoute> {
  readonly lifetime: AbortController
  readonly updates: Array<Update>
  readonly pages: Array<PageListener>
  readonly watches: Set<Watch<Rt>>
}

const listeners = <Rt extends AnyRoute>(): Listeners<Rt> => ({ lifetime: new AbortController(), updates: [], pages: [], watches: new Set() })

/** The listeners of a view that is not on screen: nothing reaches them. */
const ended = <Rt extends AnyRoute>(): Listeners<Rt> => {
  const own = listeners<Rt>()
  own.lifetime.abort()
  return own
}

/**
 * The one way a view is mounted, whether a layout's, a frame's or a page's. A view
 * may subscribe before throwing while it draws; it is on screen only once mounting
 * completes, so a failed mount ends what it subscribed to here, and nothing of it
 * is told anything afterwards.
 */
const mountWithListeners = <Rt extends AnyRoute, A>(mount: (own: Listeners<Rt>) => A): A => {
  const own = listeners<Rt>()
  return Result.match(Result.try(() => mount(own)), {
    onSuccess: (mounted) => mounted,
    // Thrown again as it was: the router fails the commit with what its drawer threw.
    onFailure: (error) => {
      own.lifetime.abort()
      throw error
    },
  })
}

/** A layout in the document: where its page goes, and what it listens to. */
interface Level<Rt extends AnyRoute> extends MountedLayout {
  readonly own: Listeners<Rt>
  readonly outlet: HTMLElement
  /** What its view shows of its route: told when it is another. */
  content: Content
}

/** A layout as it was drawn: by its view, or as nothing around its pages. */
interface LayoutDrawn {
  readonly standIn: boolean
  readonly node: Node
}

/** The route's own frame around the page's state, kept while the state changes. */
interface Frame<Rt extends AnyRoute> extends MountedFrame {
  readonly own: Listeners<Rt>
  readonly slot: HTMLElement
}

/** The page in the document. */
interface Page<Rt extends AnyRoute> extends MountedPage {
  readonly own: Listeners<Rt>
  /** What its view shows of its route: told when it is another. */
  content: Option.Option<Content>
}

// How a run of an action is shown ------------------------------------------------

type Run = typeof ActionRun.Type

const messageOf = (run: Run): string | null => run.error?.message ?? null

/** What a run says to who shows it, by its status: its fields only while it runs. */
const runShown: { readonly [S in ActionRunStatus]: (run: Run) => ActionStatus } = {
  pending: (run) => ({ status: "pending", input: run.input, message: messageOf(run) }),
  error: (run) => ({ status: "error", input: null, message: messageOf(run) }),
  done: (run) => ({ status: "idle", input: null, message: messageOf(run) }),
}

const idle: ActionStatus = { status: "idle", input: null, message: null }

const actionStatus = (run: Option.Option<Run>): ActionStatus =>
  Option.match(run, { onNone: () => idle, onSome: (found) => runShown[found.status](found) })

/**
 * Sends a form again as it was sent: with the same button (`form.requestSubmit(button)`),
 * or the form itself when nothing submitted it. What a failed action's retry does.
 * False when the element is no longer in a form of the document.
 */
export const resubmit = (source: Element): boolean =>
  Option.liftPredicate(source, (element) => element.isConnected).pipe(
    Option.flatMap(sending),
    Option.match({
      onNone: () => false,
      onSome: (send) => {
        send()
        return true
      },
    }),
  )

/** How an element sends its form again: a form sends itself, what submits one sends
 * its form with itself as the submitter, anything else sends nothing. */
const sending = (source: Element): Option.Option<() => void> =>
  Option.firstSomeOf([
    Option.map(Option.liftPredicate(source, isForm), (form) => () => form.requestSubmit()),
    Option.liftPredicate(source, isSubmitter).pipe(
      Option.flatMap((submitter) => Option.map(Option.fromNullishOr(submitter.form), (form) => () => form.requestSubmit(submitter))),
    ),
  ])

/** What trying again does for what an element sent, by how it went: only a failed one can. */
const retryOf: { readonly [S in ActionStatus["status"]]: (element: Element) => (() => void) | null } = {
  idle: () => null,
  pending: () => null,
  error: (element) => () => void resubmit(element),
}

/** The page under the layouts, as a layout is told of it. */
const pageInfo = (screen: typeof RouterState.Type["screen"]): PageInfo => ({ routeId: screen.routeId, href: screen.href })

// Where a view's children go -----------------------------------------------------

/** An element a view marks for what the outlet puts inside it. */
interface Mark {
  readonly attribute: string
  readonly missing: (routeId: RouteId) => string
}

/** Where a route's frame puts its state. */
const slotMark: Mark = {
  attribute: "data-router-slot",
  missing: (routeId) => `The layout of ${routeId} has no element marked data-router-slot; its state goes at its end.`,
}

/** Where a layout puts its pages. */
const outletMark: Mark = {
  attribute: "data-router-outlet",
  missing: (routeId) => `Layout ${routeId} has no element marked data-router-outlet; its pages go at its end.`,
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
export const mount = Effect.fn("Outlet.mount")(function*<Rt extends AnyRoute>(
  router: Router<Rt>,
  outlet: HTMLElement,
  views: Views<NoInfer<Rt>>,
  options: OutletOptions,
): Effect.fn.Return<void, never, Scope.Scope | Dom> {
    const dom = yield* Dom
    // What the app left unsaid, said once: nothing to do after a screen, 100 ms.
    const onScreen = options.onScreen ?? (() => undefined)
    const pendingAfter = Duration.fromInputUnsafe(options.pendingAfter ?? 100)
    // What a view asks for (a navigation, a change to the cache) runs in this
    // scope, and ends with it.
    const run = yield* detached(FiberSet.makeRuntime<never>())
    /** Runs what a view asks of the cache. Nobody waits for its fiber, so its failure
     * (a change that throws, say) is logged instead of lost. */
    const ask = (message: string, effect: Effect.Effect<unknown, unknown>) =>
      run(Effect.tapCauseIf(effect, (cause) => !Cause.hasInterruptsOnly(cause), (cause) => Effect.logError(message, cause)))
    /** A warning for the app's developer, through the app's `Logger`. */
    const warn = (message: string) => void run(Effect.logWarning(message))
    const reload = () => void run(router.reload)

    // What is on screen ----------------------------------------------------------

    let levels: Array<Level<Rt>> = []
    let frame = Option.none<Frame<Rt>>()
    let page = Option.none<Page<Rt>>()

    /** Where the page goes: the innermost layout's outlet, or the outlet itself. */
    const target = () => Option.match(Arr.last(levels), { onNone: () => outlet, onSome: (level) => level.outlet })

    /** What is on screen, as the decision reads it. */
    const mounted = (): Mounted => ({ levels, page, frame })
    /** Every view on screen, with what it listens to. */
    const drawn = () => [...levels, ...Option.toArray(frame), ...Option.toArray(page)]

    const dropFrame = () => {
      Option.map(frame, ({ own }) => own.lifetime.abort())
      frame = Option.none()
    }

    // What a view is given -------------------------------------------------------

    const tools = (href: string, own: Listeners<Rt>): ViewTools => {
      const follow = (watch: Watch<Rt>) => {
        own.watches.add(watch)
        watch.tell(router.snapshot())
        return watch
      }
      const url = new URL(href, dom.base())
      return {
        url,
        document: dom.document,
        signal: own.lifetime.signal,
        submitState: (element, listener: (state: SubmitStatus) => void) => {
          follow(watching((state) => {
            const sent = Option.fromNullishOr(router.actionOf(state, element))
            const shown = actionStatus(sent)
            return {
              // The run it is about, by its id: a second one that goes the same way is said again.
              key: { status: shown.status, message: shown.message, run: Option.getOrNull(Option.map(sent, (run) => run.id)) },
              said: { ...shown, retry: retryOf[shown.status](element) },
            }
          }, listener))
        },
        actionState: (intent, listener) => {
          follow(watching((state) => {
            const shown = actionStatus(Option.fromNullishOr(erased(state).actions[actionKeyOf(url, intent)]))
            return { key: shown, said: shown }
          }, listener))
        },
        linkState: (to, key, listener, signal) => {
          if (signal?.aborted) return
          const watch = follow(watching((state) => {
            const found = router.link(state, to, key)
            const shown: LinkStatus = { status: found.status, message: found.error?.message ?? null }
            return { key: shown, said: shown }
          }, listener))
          signal?.addEventListener("abort", () => own.watches.delete(watch), { once: true, signal: own.lifetime.signal })
        },
        navigate: (to, navigateOptions) => run(Effect.ignore(router.navigate(to, navigateOptions))),
        onPage: (listener) => {
          own.pages.push(listener)
          listener(pageInfo(router.snapshot().screen))
        },
        store: {
          update: (key, change) => ask("A view's change to the cache failed", router.store.update(key, change)),
          invalidate: (key) => ask("A view's invalidation failed", router.store.invalidate(key)),
        },
      }
    }

    /** The element a view marked for what goes inside it: one is added at its end,
     * with a warning, when it marked none. */
    const markedIn = (node: Node, mark: Mark, routeId: RouteId): HTMLElement =>
      Option.liftPredicate(node, isParent).pipe(
        Option.flatMapNullishOr((parent) => parent.querySelector<HTMLElement>(`[${mark.attribute}]`)),
        Option.getOrElse(() => {
          warn(mark.missing(routeId))
          const added = dom.document.createElement("div")
          added.setAttribute(mark.attribute, "")
          node.appendChild(added)
          return added
        }),
      )

    // Doing what was decided -----------------------------------------------------

    /** Tells a view on screen its content, if it is another, and remembers it. */
    const update = (own: Listeners<Rt>, shown: Content, next: Content): Content =>
      Option.match(told(shown, next), {
        onNone: () => shown,
        onSome: (content) => {
          for (const listener of own.updates) listener(content)
          return content
        },
      })

    const mountLayout = (layout: LayoutScreen, href: string, into: HTMLElement): Level<Rt> =>
      mountWithListeners((own) => {
        // A layout whose module is not here is drawn as nothing around its pages: a
        // stand-in, replaced once its view is there.
        const drawn = Option.match(Option.flatMap(views.of(layout.routeId), (route) => route.ready.now()), {
          onNone: (): LayoutDrawn => {
            warn(`The view of layout ${layout.routeId} is not loaded; its pages are drawn without it.`)
            return { standIn: true, node: dom.document.createDocumentFragment() }
          },
          onSome: (view): LayoutDrawn => ({
            standIn: false,
            node: view({
              ...tools(href, own),
              dataKey: storeKey(layout.key),
              params: layout.params,
              search: layout.search,
              data: layout.data,
              resources: layout.resources,
              onUpdate: (listener) => own.updates.push(listener),
            }),
          }),
        })
        const inner = markedIn(drawn.node, outletMark, layout.routeId)
        into.replaceChildren(drawn.node)
        return { own, routeId: layout.routeId, key: layout.key, standIn: drawn.standIn, outlet: inner, content: contentOf(layout) }
      })

    /** The layouts the plan keeps are told what changed in them; the rest go, and
     * the screen's are mounted in their place. */
    const applyLayouts = (layouts: ReadonlyArray<LayoutScreen>, kept: number, href: string) => {
      for (const level of levels.splice(kept)) level.own.lifetime.abort()
      for (const [level, layout] of Arr.zip(levels, layouts)) level.content = update(level.own, level.content, contentOf(layout))
      for (const layout of layouts.slice(kept)) levels.push(mountLayout(layout, href, target()))
      // The innermost outlet is what moves when only the page changes.
      for (const level of levels) level.outlet.style.viewTransitionName = ""
      Option.map(Arr.last(levels), (level) => (level.outlet.style.viewTransitionName = "router-outlet"))
    }

    const mountFrame = (framed: typeof FramePlan.cases.Mount.Type): Frame<Rt> =>
      mountWithListeners((own) => {
        const made = framed.draw(tools(framed.href, own))
        const slot = markedIn(made, slotMark, framed.routeId)
        target().replaceChildren(made)
        return { own, routeId: framed.routeId, href: framed.href, slot }
      })

    const apply = (screen: typeof RouterState.Type["screen"]) =>
      Plan.match({
        Keep: ({ layouts, tell }) => {
          applyLayouts(layouts, layouts.length, screen.href)
          Option.map(Option.all({ shown: page, content: tell }), ({ content, shown }) => {
            for (const listener of shown.own.updates) listener(content)
            shown.content = Option.some(content)
          })
        },
        Mount: ({ content, draw, frame: framing, kept, layouts }) => {
          // The frame goes unless it is the one the page is drawn in: before the
          // layouts, which may draw over it.
          FramePlan.match(framing, { Keep: () => undefined, None: dropFrame, Mount: dropFrame })
          applyLayouts(layouts, kept, screen.href)
          // The page on screen ends here, drawn or not: the screen is another's.
          Option.map(page, ({ own }) => own.lifetime.abort())
          page = Option.some({ screenId: screen.screenId, own: ended(), content: Option.none() })
          // Drawn and put in the document in one mount: if the page's view or its
          // frame's throws, what the page subscribed to ends with it.
          const own = mountWithListeners<Rt, Listeners<Rt>>((own) => {
            const node = draw({ tools: tools(screen.href, own), reload, onUpdate: (listener) => own.updates.push(listener) })
            // The route's frame, drawn with its params alone, stays while its state
            // changes on the same address; another route or address draws it anew.
            FramePlan.match(framing, {
              None: () => target().replaceChildren(node),
              Keep: () => Option.map(frame, ({ slot }) => slot.replaceChildren(node)),
              Mount: (framed) => {
                const made = mountFrame(framed)
                frame = Option.some(made)
                made.slot.replaceChildren(node)
              },
            })
            return own
          })
          page = Option.some({ screenId: screen.screenId, own, content })
          outlet.dataset.route = screen.routeId ?? "none"
          for (const level of levels) {
            for (const listener of level.own.pages) listener(pageInfo(screen))
          }
          onScreen(outlet)
        },
      })

    const draw = (state: RouterState<Rt>) => {
      const screen = erased(state).screen
      apply(screen)(plan(mounted(), screen, views.of, options))
      for (const { own } of drawn()) {
        for (const watch of own.watches) watch.tell(state)
      }
    }

    const marks = yield* Marks.make(router, { pendingAfter, run })
    const follow = (state: RouterState<Rt>) => {
      draw(state)
      marks.follow(state)
    }
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        for (const { own } of drawn()) own.lifetime.abort()
        marks.clear()
        // Unmounted: what it drew goes with it.
        outlet.replaceChildren()
        delete outlet.dataset.route
      })
    )
    follow(router.snapshot())
    // Followed until the scope ends, and no longer by the time the document is emptied.
    yield* Effect.acquireRelease(
      Effect.sync(() => router.subscribe(follow, { render: true })),
      (stop) => Effect.sync(stop),
    )
})

export const Outlet = { mount }
