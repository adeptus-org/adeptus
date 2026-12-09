import { Array as Arr, Boolean as Bool, Cause, Duration, Effect, Equal, FiberSet, MutableRef, Option, Result } from "effect"
import type { Scope } from "effect"
import type { ServerPayload } from "../core/ServerPayload"
import type { RouteId } from "../core/Ids"
import { ActionStatus } from "../core/Route"
import type { AnyRoute, LinkStatus } from "../core/Route"
import { key as storeKey } from "../core/Store"
import type { PageInfo, SubmitStatus, Views, ViewTools } from "./View"
import { withLifetime } from "./View"
import { actionKeyOf } from "../core/router/Addresses"
import { LinkState } from "../core/router/State"
import type { Router } from "../core/Router"
import type { ActionRun, ActionRunStatus, LayoutScreen, RouterState } from "../core/router/State"
import { unsafeCoerce } from "../core/coerce"
import { detached } from "../core/services"
import { viewScope } from "../renderer/Markers"
import type { ViewKind } from "../renderer/Markers"
import { ViewRenderer } from "../renderer/ViewRenderer"
import { Dom, isElement, isFocusable, isForm, isParent, isSubmitter } from "./Dom"
import * as Marks from "./Marks"
import { contentOf, FramePlan, plan, Plan, told } from "./OutletPlan"
import type { Content, Fallbacks, MountedFrame, MountedLayout, MountedPage } from "./OutletPlan"

/** The outlet draws any routes: it reads the state as the router's schema has it,
 * which is the value the router keeps, before the routes type it. */
const erased = <Rt extends AnyRoute>(state: RouterState<Rt>): typeof RouterState.Type => state

/** How the outlet draws: the app's own views for what a route does not draw itself
 * (`Fallbacks`), and what it does around a screen. */
export interface OutletOptions extends Fallbacks {
  /** The initial screen whose matching layout, frame and page may adopt the document. */
  readonly adopt?: Pick<ServerPayload, "routeId" | "href" | "render" | "screen">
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
  const last = MutableRef.make(Option.none<unknown>())
  return {
    tell: (state) => {
      const next = read(state)
      if (Option.exists(MutableRef.get(last), (key) => Equal.equals(key, next.key))) return
      MutableRef.set(last, Option.some(next.key))
      listener(next.said)
    },
  }
}

/** What one drawn view listens to, dropped with it. */
interface Listeners<Rt extends AnyRoute> {
  readonly lifetime: AbortController
  readonly updates: Array<Update>
  readonly pages: Set<PageListener>
  readonly watches: Set<Watch<Rt>>
}

const listeners = <Rt extends AnyRoute>(): Listeners<Rt> => ({ lifetime: new AbortController(), updates: [], pages: new Set(), watches: new Set() })

/** The listeners of a view that is not on screen: nothing reaches them. */
const ended = <Rt extends AnyRoute>(): Listeners<Rt> => {
  const own = listeners<Rt>()
  own.lifetime.abort()
  return own
}

/** Ends what each of these views listens to: they are on screen no longer. */
const end = <Rt extends AnyRoute>(views: Iterable<{ readonly own: Listeners<Rt> }>): void => {
  for (const { own } of views) own.lifetime.abort()
}

/**
 * The one way a view is mounted, whether a layout's, a frame's or a page's: with
 * listeners of its own, and what its drawing threw as a value. A view may subscribe
 * before throwing while it draws; it is on screen only once mounting completes, so a
 * failed mount ends what it subscribed to here, and nothing of it is told anything
 * afterwards.
 */
const mountWithListeners = <Rt extends AnyRoute, A>(mount: (own: Listeners<Rt>) => Result.Result<A, unknown>): Result.Result<A, unknown> => {
  const own = listeners<Rt>()
  return Result.mapError(mount(own), (error) => {
    own.lifetime.abort()
    return error
  })
}

/** A layout in the document: where its page goes, and what it listens to. */
interface Level<Rt extends AnyRoute> extends MountedLayout {
  readonly own: Listeners<Rt>
  readonly outlet: HTMLElement
  /** What its view shows of its route: told when it is another. */
  readonly content: Content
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
}

/**
 * What the outlet has on screen, as one value: each state of the router makes the
 * next one from it (`apply`), and nothing of it is changed in place. It is what the
 * decision reads too (`OutletPlan.Mounted`), each view with what it listens to.
 */
interface OnScreen<Rt extends AnyRoute> {
  readonly levels: ReadonlyArray<Level<Rt>>
  readonly frame: Option.Option<Frame<Rt>>
  readonly page: Option.Option<Page<Rt>>
}

const nothing = <Rt extends AnyRoute>(): OnScreen<Rt> => ({ levels: [], frame: Option.none(), page: Option.none() })

/** Every view on screen, with what it listens to. */
const viewsOn = <Rt extends AnyRoute>(on: OnScreen<Rt>) => [...on.levels, ...Option.toArray(on.frame), ...Option.toArray(on.page)]

/** Where the outlet stopped when a view threw: what is on screen by then, and what was thrown. */
interface Stopped<Rt extends AnyRoute> {
  readonly shown: OnScreen<Rt>
  readonly error: unknown
}

/** What doing a plan comes to: what is on screen after it, or where it stopped. */
type Applied<Rt extends AnyRoute> = Result.Result<OnScreen<Rt>, Stopped<Rt>>

// How a run of an action is shown ------------------------------------------------

type Run = typeof ActionRun.Type

/** What a run says to who shows it, by its status: its fields only while it runs,
 * what to tell only when it failed. One that ended well says nothing more. */
const runShown: { readonly [S in ActionRunStatus]: (run: Run) => ActionStatus } = {
  pending: (run) => ({ _tag: "Pending", input: run.input }),
  error: (run) => ({ _tag: "Failed", message: run.error?.message ?? "" }),
  done: () => idle,
}

const idle: ActionStatus = { _tag: "Idle" }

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

/** What an element is told of what it sent: the same, and, when it failed, how to
 * send it again. */
const submitStatus = (shown: ActionStatus, element: Element): SubmitStatus =>
  ActionStatus.match(shown, {
    Idle: (idle): SubmitStatus => idle,
    Pending: (pending): SubmitStatus => pending,
    Failed: (failed): SubmitStatus => ({ ...failed, retry: () => void resubmit(element) }),
  })

/** How a link is doing, as a view is told: of a failed one, what to tell. */
const linkStatus = (found: typeof LinkState.Type): LinkStatus =>
  LinkState.match(found, {
    Idle: (): LinkStatus => ({ _tag: "Idle" }),
    Loading: (): LinkStatus => ({ _tag: "Loading" }),
    Failed: ({ error }): LinkStatus => ({ _tag: "Failed", message: error.message }),
  })

/** The screen the router shows, as its schema has it. */
type ScreenShown = typeof RouterState.Type["screen"]

/** The page under the layouts, as a layout is told of it. */
const pageInfo = (screen: ScreenShown): PageInfo => ({ routeId: screen.routeId, href: screen.href })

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

/** The element marked so: the node itself, or the first inside it. */
const findMark = (node: Option.Option<Node>, mark: Mark): Option.Option<HTMLElement> =>
  Option.flatMap(node, (at) =>
    Option.orElse(
      Option.filter(Option.liftPredicate(at, isHtmlElement), (element) => element.hasAttribute(mark.attribute)),
      () => Option.flatMap(Option.liftPredicate(at, isParent), (parent) => Option.fromNullishOr(parent.querySelector<HTMLElement>(`[${mark.attribute}]`))),
    ))

/** An element of the page's markup, as the outlet places its pages in. */
const isHtmlElement = (node: Node): node is HTMLElement => isElement(node)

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
    const renderer = yield* ViewRenderer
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

    const shown = MutableRef.make(nothing<Rt>())
    /** The server's first screen, while the outlet may still adopt its HTML: only for
     * the first screen it draws, and only if that is the one the server wrote. */
    const adopting = MutableRef.make(Option.fromNullishOr(options.adopt))

    /** The server's HTML for a view, if the document has it: the container's first
     * element, written by the same render for the same view. */
    const adoptFrom = (container: Option.Option<Element>, kind: ViewKind, id: RouteId | null): Option.Option<Element> =>
      Option.flatMap(MutableRef.get(adopting), (initial) =>
        Option.flatMap(container, (within) => Option.fromNullishOr(within.firstElementChild)).pipe(
          Option.filter((root) =>
            root.getAttribute("data-router-render") === initial.render &&
            root.getAttribute("data-router-scope") === viewScope(kind, Option.fromNullishOr(id))
          ),
        ))

    // Keep an adopted node connected even when the shell indents it with whitespace.
    const place = (container: HTMLElement, node: Node) => {
      Bool.match(node.parentNode === container, {
        onFalse: () => container.replaceChildren(node),
        onTrue: () => {
          for (const sibling of Array.from(container.childNodes).filter((other) => other !== node)) sibling.remove()
        },
      })
    }

    /** Where the page goes under these layouts: the innermost one's outlet, or the outlet itself. */
    const targetOf = (levels: ReadonlyArray<Level<Rt>>): HTMLElement =>
      Option.match(Arr.last(levels), { onNone: () => outlet, onSome: (level) => level.outlet })

    // What a view is given -------------------------------------------------------

    const tools = (href: string, own: Listeners<Rt>, signal = own.lifetime.signal): ViewTools => {
      /** The signal given, if it ends before the view: an element ref's. */
      const shorterThanView = (given: AbortSignal) => [given].filter((one) => one !== own.lifetime.signal)
      /** A watch is told now and at each state after, until its signal ends (the
       * view's own, unless it is given a shorter one). One that has ended is never told. */
      const follow = (watch: Watch<Rt>, until?: AbortSignal) => {
        if (signal.aborted || until?.aborted) return
        own.watches.add(watch)
        watch.tell(router.snapshot())
        const stop = () => { own.watches.delete(watch) }
        for (const shorter of shorterThanView(signal)) shorter.addEventListener("abort", stop, { once: true })
        for (const shorter of Option.toArray(Option.fromNullishOr(until)).filter((one) => one !== signal)) {
          shorter.addEventListener("abort", stop, { once: true, signal })
        }
      }
      const url = new URL(href, dom.base())
      return {
        [withLifetime]: (until) => tools(href, own, until),
        url,
        document: dom.document,
        signal,
        submitState: (element, listener: (state: SubmitStatus) => void) => {
          follow(watching((state) => {
            const sent = Option.fromNullishOr(router.actionOf(state, element))
            const shown = actionStatus(sent)
            return {
              // The run it is about, by its id: a second one that goes the same way is said again.
              key: { shown, run: Option.getOrNull(Option.map(sent, (run) => run.id)) },
              said: submitStatus(shown, element),
            }
          }, listener))
        },
        actionState: (intent, listener) => {
          follow(watching((state) => {
            const shown = actionStatus(Option.fromNullishOr(erased(state).actions[actionKeyOf(url, intent)]))
            return { key: shown, said: shown }
          }, listener))
        },
        linkState: (to, listener, options) => {
          follow(watching((state) => {
            const shown = linkStatus(router.link(state, to, options?.key))
            return { key: shown, said: shown }
          }, listener), options?.until)
        },
        navigate: (to, navigateOptions) => run(Effect.ignore(router.navigate(to, navigateOptions))),
        // The tree's own, for any route: one it does not mount is said when it runs.
        href: unsafeCoerce<ViewTools["href"]>(router.tree.href),
        onPage: (listener) => {
          if (signal.aborted) return
          const tell = (page: PageInfo) => listener(page)
          own.pages.add(tell)
          for (const shorter of shorterThanView(signal)) shorter.addEventListener("abort", () => own.pages.delete(tell), { once: true })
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

    /** Deliver each content change once. Even a listener that throws has received
     * that snapshot. A pending link must be able to navigate away from its view. */
    const updateViews = (on: OnScreen<Rt>, planned: Plan): Applied<Rt> => {
      let failure = Option.none<unknown>()
      const notify = (own: Listeners<Rt>, next: Content) => {
        for (const listener of own.updates) {
          try {
            listener(next)
          } catch (error) {
            if (Option.isNone(failure)) failure = Option.some(error)
          }
        }
        return next
      }
      const kept = planned._tag === "Keep" ? on.levels.length : planned.kept
      const levels = on.levels.map((level, index) => {
        if (index >= kept) return level
        const next = told(level.content, planned.layouts[index]!)
        return Option.isSome(next) ? { ...level, content: notify(level.own, next.value) } : level
      })
      let page = on.page
      if (planned._tag === "Keep" && Option.isSome(planned.tell) && Option.isSome(page)) {
        const content = notify(page.value.own, planned.tell.value)
        page = Option.some({ ...page.value, content: Option.some(content) })
      }
      const shown = { ...on, levels, page }
      return Option.match(failure, {
        onNone: () => Result.succeed(shown),
        onSome: error => Result.fail({ shown, error }),
      })
    }

    const mountLayout = (layout: LayoutScreen, href: string, into: HTMLElement): Result.Result<Level<Rt>, unknown> =>
      mountWithListeners((own) =>
        Result.try(() => {
          // A layout whose module is not here is drawn as nothing around its pages: a
          // stand-in, replaced once its view is there.
          const drawn = Option.match(Option.flatMap(views.of(layout.routeId), (route) => route.ready.now()), {
            onNone: (): LayoutDrawn => {
              warn(`The view of layout ${layout.routeId} is not loaded; its pages are drawn without it.`)
              return { standIn: true, node: dom.document.createDocumentFragment() }
            },
            onSome: (view): LayoutDrawn => ({
              standIn: false,
              node: renderer.mount(view, {
                ...tools(href, own),
                dataKey: storeKey(layout.key),
                params: layout.params,
                search: layout.search,
                data: layout.data,
                resources: layout.resources,
                onUpdate: (listener) => own.updates.push(listener),
              }, adoptFrom(Option.some(into), "layout", layout.routeId)),
            }),
          })
          const inner = markedIn(drawn.node, outletMark, layout.routeId)
          place(into, drawn.node)
          return { own, routeId: layout.routeId, key: layout.key, standIn: drawn.standIn, outlet: inner, content: contentOf(layout) }
        })
      )

    /** Mounts the layouts the screen has besides those on screen, each inside the one
     * before it. Stops at the first whose view throws, with those mounted by then. */
    const mountLevels = (on: OnScreen<Rt>, layouts: ReadonlyArray<LayoutScreen>, href: string): Applied<Rt> => {
      const start: Applied<Rt> = Result.succeed(on)
      return Arr.reduce(layouts, start, (applied, layout) =>
        Result.flatMap(applied, (so) =>
          Result.mapBoth(mountLayout(layout, href, targetOf(so.levels)), {
            onSuccess: (level): OnScreen<Rt> => ({ ...so, levels: [...so.levels, level] }),
            onFailure: (error): Stopped<Rt> => ({ shown: so, error }),
          })
        ))
    }

    /** The innermost outlet is what moves when only the page changes. */
    const nameMoving = (levels: ReadonlyArray<Level<Rt>>) => {
      for (const level of levels) level.outlet.style.viewTransitionName = ""
      for (const level of Option.toArray(Arr.last(levels))) level.outlet.style.viewTransitionName = "router-outlet"
    }

    const mountFrame = (framed: typeof FramePlan.cases.Mount.Type, into: HTMLElement): Result.Result<Frame<Rt>, unknown> =>
      mountWithListeners((own) =>
        Result.try(() => {
          const made = framed.draw(tools(framed.href, own), adoptFrom(Option.some(into), "frame", framed.routeId))
          const slot = markedIn(made, slotMark, framed.routeId)
          place(into, made)
          return { own, routeId: framed.routeId, href: framed.href, slot }
        })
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
          for (const element of Option.toArray(focused)) element.focus({ preventScroll: true })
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
      const mounted = mountWithListeners<Rt, OnScreen<Rt>>((own) =>
        Result.gen(function*() {
          const node = yield* Result.try(() =>
            planned.draw({ tools: tools(screen.href, own), adopt, reload, onUpdate: (listener) => own.updates.push(listener) })
          )
          const frame = yield* FramePlan.match(planned.frame, {
            None: () => Result.succeed(on.frame),
            Keep: () => Result.succeed(on.frame),
            Mount: (framed) => Result.map(mountFrame(framed, into), Option.some),
          })
          return yield* Result.try((): OnScreen<Rt> => {
            const container = Option.match(frame, { onNone: () => into, onSome: (around) => around.slot })
            place(container, node)
            return { levels: on.levels, frame, page: Option.some({ screenId: screen.screenId, own, content: planned.content }) }
          })
        })
      )
      return Result.mapError(mounted, (error): Stopped<Rt> => ({ shown: on, error }))
    }

    /** Says a new page is on screen: to the document, to the layouts over it, to the app. */
    const announce = (next: OnScreen<Rt>, screen: ScreenShown): Applied<Rt> =>
      Result.mapBoth(
        Result.try(() => {
          outlet.dataset.route = screen.routeId ?? "none"
          for (const level of next.levels) {
            for (const listener of level.own.pages) listener(pageInfo(screen))
          }
          onScreen(outlet)
        }),
        { onSuccess: () => next, onFailure: (error): Stopped<Rt> => ({ shown: next, error }) },
      )

    /** Does what was decided: what is on screen, and the plan, to what is on screen next. */
    const apply = (on: OnScreen<Rt>, screen: ScreenShown, planned: Plan): Applied<Rt> =>
      Plan.match(planned, {
        Keep: ({ frame }) => FramePlan.match(frame, {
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
          end([...on.levels.slice(mounting.kept), ...Option.toArray(on.page), ...Option.toArray(leaving)])
          // What is on screen if nothing more gets drawn: the page of this screen, ended.
          const left: OnScreen<Rt> = {
            levels: staying,
            frame: FramePlan.match(mounting.frame, { Keep: () => on.frame, None: () => Option.none(), Mount: () => Option.none() }),
            page: Option.some({ screenId: screen.screenId, own: ended(), content: Option.none() }),
          }
          return mountLevels(left, mounting.layouts.slice(mounting.kept), screen.href).pipe(
            Result.tap((leveled) => nameMoving(leveled.levels)),
            Result.flatMap((leveled) => mountPage(leveled, screen, mounting)),
            Result.flatMap((next) => announce(next, screen)),
          )
        },
      })

    const draw = (state: RouterState<Rt>) => {
      const screen = erased(state).screen
      const on = MutableRef.get(shown)
      MutableRef.update(adopting, Option.filter((initial) =>
        screen._tag === initial.screen && screen.routeId === initial.routeId &&
        screen.href.split("#")[0] === initial.href.split("#")[0]
      ))
      const planned = plan(on, screen, views.of, options, renderer)
      const applied = Result.flatMap(updateViews(on, planned), updated => apply(updated, screen, planned))
      MutableRef.set(adopting, Option.none())
      // What is on screen is known either way, and kept before anything is thrown.
      MutableRef.set(shown, Result.match(applied, { onSuccess: (next) => next, onFailure: (stopped) => stopped.shown }))
      // The router fails the commit with what a view threw: thrown as it was.
      const next = Result.getOrThrowWith(applied, (stopped) => stopped.error)
      for (const { own } of viewsOn(next)) {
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
        end(viewsOn(MutableRef.get(shown)))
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
