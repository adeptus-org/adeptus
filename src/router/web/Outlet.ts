import { Cause, Duration, Effect, Equal, FiberHandle, FiberSet, Predicate, Scope } from "effect"
import { ViewUnavailable } from "../core/errors"
import type { RouteNotFound } from "../core/errors"
import type { ActionStatus, AnyRoute, LinkStatus, Values } from "../core/Route"
import { key as storeKey } from "../core/Store"
import type { ErrorViewProps, PageInfo, SubmitStatus, View, Views, ViewTools } from "./View"
import type { LayoutScreen, Router, RouterState } from "../core/Router"
import { unsafeCoerce } from "../core/coerce"
import { detached } from "../core/services"

/** The outlet draws any routes: it reads the state as the router's schema has it,
 * which is the value the router keeps, before the routes type it. */
const erased = <Rt extends AnyRoute>(state: RouterState<Rt>) => unsafeCoerce<typeof RouterState.Type>(state)

export interface OutletOptions {
  /** For an address no route matches (only seen on a first load). */
  readonly notFound: View<ViewTools & { readonly error: RouteNotFound }>
  /** For a route with no `error` view of its own, and for a view whose module did
   * not load (`ViewUnavailable`). */
  readonly errorView: View<ErrorViewProps<unknown>>
  /** The first screen while its data loads, and an `immediate` commit for a route
   * with no `loading` view of its own (or one whose module has not loaded yet). */
  readonly loadingView: View<ViewTools>
  /** After a new page is drawn: to set the title, for instance. */
  readonly onScreen?: (outlet: HTMLElement) => void
  /** How long a navigation waits before the element that started it says it is
   * pending, so a fast one never flashes: a Duration (`"150 millis"`), or a number of
   * milliseconds. Defaults to 100 ms. */
  readonly pendingAfter?: Duration.Input
  /** The document it draws with, handed to every view (`ViewTools.document`): a
   * server's own, one per request. Defaults to the page's. Nothing of the outlet
   * reads the global scope's DOM when it is given. */
  readonly document?: Document
  /** What views' addresses are resolved against: the request's URL on a server.
   * Defaults to the page's location. */
  readonly base?: URL
}

/** A node's kind, by `nodeType`: a test that reads no class of the global scope (the
 * DOM a server draws with is its own). */
const isElement = (node: unknown): node is Element =>
  Predicate.hasProperty(node, "nodeType") && node.nodeType === 1
const isParent = (node: Node): node is Element | DocumentFragment => node.nodeType === 1 || node.nodeType === 11

type Update = (next: { readonly data: unknown; readonly resources: unknown; readonly search: Values }) => void
type PageListener = (page: PageInfo) => void
interface Link {
  readonly href: string
  readonly key: string | undefined
  readonly listener: (state: LinkStatus) => void
  /** What it was last told: told again only when that changes. */
  last: LinkStatus | null
}

interface SourceWatch {
  readonly element: Element
  readonly listener: (state: SubmitStatus) => void
  /** What it was last told (the run it is about, by its id): told again only when that changes. */
  last: { readonly status: SubmitStatus["status"]; readonly message: string | null; readonly run: number | null } | null
}

interface ActionWatch {
  readonly href: string
  readonly intent: string
  readonly listener: (state: ActionStatus) => void
  last: ActionStatus | null
}

/** What one drawn view listens to, dropped with it. */
interface Listeners {
  updates: Array<Update>
  readonly lifetime: AbortController
  links: Set<Link>
  pages: Array<PageListener>
  actions: Array<ActionWatch>
  sources: Array<SourceWatch>
}

/** A layout in the document: where its page goes, and what it listens to. */
interface Level extends Listeners {
  readonly routeId: string
  readonly key: string
  readonly outlet: HTMLElement
  /** Drawn without its view, whose module was not there: a stand-in, to be replaced. */
  readonly standIn: boolean
  shown: LayoutScreen
}

const listeners = (): Listeners => ({ lifetime: new AbortController(), updates: [], links: new Set(), pages: [], actions: [], sources: [] })

/** A view may subscribe before throwing while it draws. Its owner exists only
 * after mounting completes, so unwind a failed mount here. */
const mountWithListeners = <A>(mount: (own: Listeners) => A): A => {
  const own = listeners()
  try {
    return mount(own)
  } catch (error) {
    own.lifetime.abort()
    throw error
  }
}

/**
 * Sends a form again as it was sent: with the same button (`form.requestSubmit(button)`),
 * or the form itself when nothing submitted it. What a failed action's retry does.
 * False when the element is no longer in a form of the document.
 */
export const resubmit = (source: Element): boolean => {
  if (source instanceof HTMLFormElement) {
    if (!source.isConnected) return false
    source.requestSubmit()
    return true
  }
  if (!(source instanceof HTMLButtonElement || source instanceof HTMLInputElement)) return false
  const form = source.form
  if (!form || !source.isConnected) return false
  form.requestSubmit(source)
  return true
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
 */
export const mount = <Rt extends AnyRoute>(
  router: Router<Rt>,
  outlet: HTMLElement,
  views: Views<NoInfer<Rt>>,
  options: OutletOptions,
): Effect.Effect<void, never, Scope.Scope> =>
  Effect.gen(function*() {
    // What a view asks for (a navigation, a change to the cache) runs in this
    // scope, and ends with it.
    const run = yield* detached(FiberSet.makeRuntime<never>())
    /** Runs what a view asks of the cache. Nobody waits for its fiber, so its failure
     * (a change that throws, say) is logged instead of lost. */
    const ask = (message: string, effect: Effect.Effect<unknown, unknown>) =>
      run(Effect.tapCause(effect, (cause) => Cause.hasInterruptsOnly(cause) ? Effect.void : Effect.logError(message, cause)))
    // The document it draws with, and what addresses are resolved against: given, or
    // the page's (read only when none is given).
    const doc = options.document ?? document
    const base = () => options.base ?? new URL(location.href)
    /** A warning for the app's developer, through the app's `Logger`. */
    const warn = (message: string) => void run(Effect.logWarning(message))
    let levels: Array<Level> = []
    let page = listeners()
    let shown = -1
    /** The route's own frame around the page's state, kept while the state changes. */
    let frame: { readonly routeId: string; readonly href: string; readonly slot: HTMLElement; readonly listeners: Listeners } | null = null

    const tell = (link: Link, state: RouterState<Rt>) => {
      const found = router.link(state, link.href, link.key)
      const next: LinkStatus = { status: found.status, message: found.error?.message ?? null }
      if (link.last !== null && Equal.equals(next, link.last)) return
      link.last = next
      link.listener(next)
    }

    const tellAction = (watch: ActionWatch, state: RouterState<Rt>) => {
      const run = state.actions[`${new URL(watch.href, base()).pathname}#${watch.intent}`]
      const next: ActionStatus = {
        status: run?.status === "pending" ? "pending" : run?.status === "error" ? "error" : "idle",
        input: run?.status === "pending" ? run.input : null,
        message: run?.error?.message ?? null,
      }
      if (watch.last !== null && Equal.equals(next, watch.last)) return
      watch.last = next
      watch.listener(next)
    }

    const tellSource = (watch: SourceWatch, state: RouterState<Rt>) => {
      const run = router.actionOf(state, watch.element)
      const status: SubmitStatus["status"] = run?.status === "pending" ? "pending" : run?.status === "error" ? "error" : "idle"
      const message = run?.error?.message ?? null
      const said = { status, message, run: run?.id ?? null }
      if (watch.last !== null && Equal.equals(said, watch.last)) return
      watch.last = said
      watch.listener({
        status,
        input: status === "pending" ? run!.input : null,
        message,
        retry: status === "error" ? () => void resubmit(watch.element) : null,
      })
    }

    const tools = (href: string, own: Listeners): ViewTools => ({
      submitState: (element, listener) => {
        const watch: SourceWatch = { element, listener, last: null }
        own.sources.push(watch)
        tellSource(watch, router.snapshot())
      },
      actionState: (intent, listener) => {
        const watch: ActionWatch = { href, intent, listener, last: null }
        own.actions.push(watch)
        tellAction(watch, router.snapshot())
      },
      url: new URL(href, base()),
      document: doc,
      signal: own.lifetime.signal,
      linkState: (to, key, listener, signal) => {
        if (signal?.aborted) return
        const link: Link = { href: to, key, listener, last: null }
        own.links.add(link)
        signal?.addEventListener("abort", () => own.links.delete(link), { once: true, signal: own.lifetime.signal })
        tell(link, router.snapshot())
      },
      navigate: (to, navigateOptions) => run(Effect.ignore(router.navigate(to, navigateOptions))),
      onPage: (listener) => {
        own.pages.push(listener)
        const screen = router.snapshot().screen
        listener({ routeId: screen.routeId, href: screen.href })
      },
      store: {
        update: (key, change) => ask("A view's change to the cache failed", router.store.update(key, change)),
        invalidate: (key) => ask("A view's invalidation failed", router.store.invalidate(key)),
      },
    })

    /** Where a route's frame puts its state: the element it marked. */
    const slotIn = (node: Node, routeId: string) => {
      const marked = isParent(node)
        ? node.querySelector<HTMLElement>("[data-router-slot]")
        : null
      if (marked) return marked
      warn(`The layout of ${routeId} has no element marked data-router-slot; its state goes at its end.`)
      const added = doc.createElement("div")
      added.dataset.routerSlot = ""
      node.appendChild(added)
      return added
    }

    /** Where a view is put: given whole, or with the outlet a layout marked. */
    const outletIn = (node: Node, routeId: string) => {
      const marked = isParent(node)
        ? node.querySelector<HTMLElement>("[data-router-outlet]")
        : null
      if (marked) return marked
      warn(`Layout ${routeId} has no element marked data-router-outlet; its pages go at its end.`)
      const added = doc.createElement("div")
      added.dataset.routerOutlet = ""
      node.appendChild(added)
      return added
    }

    const mountLayout = (layout: LayoutScreen, href: string, into: HTMLElement): Level => mountWithListeners((own) => {
      const ready = views.of(layout.routeId)?.ready.now()
      if (!ready) warn(`The view of layout ${layout.routeId} is not loaded; its pages are drawn without it.`)
      const node = ready
        ? ready({
          ...tools(href, own),
          dataKey: storeKey(layout.key),
          params: layout.params,
          search: layout.search,
          data: layout.data,
          resources: layout.resources,
          onUpdate: (listener: Update) => own.updates.push(listener),
        })
        : doc.createDocumentFragment()
      const inner = outletIn(node, layout.routeId)
      into.replaceChildren(node)
      return { ...own, routeId: layout.routeId, key: layout.key, outlet: inner, standIn: !ready, shown: layout }
    })

    const draw = (state: RouterState<Rt>) => {
      const screen = erased(state).screen
      const layouts = screen._tag === "Ready" || screen._tag === "Failed" ? screen.layouts : []

      // The layouts both screens share stay as they are; the rest are drawn anew. A
      // stand-in stays only while its view is still not there.
      const stays = (level: Level, layout: LayoutScreen) =>
        level.routeId === layout.routeId && level.key === layout.key &&
        !(level.standIn && views.of(level.routeId)?.ready.now() !== undefined)
      let kept = 0
      while (kept < levels.length && kept < layouts.length && stays(levels[kept]!, layouts[kept]!)) kept++
      if (kept < levels.length || kept < layouts.length) {
        shown = -1
        frame?.listeners.lifetime.abort()
        frame = null
      }
      for (const level of levels.splice(kept)) level.lifetime.abort()
      for (const [i, level] of levels.entries()) {
        const layout = layouts[i]!
        if (layout !== level.shown) {
          level.shown = layout
          for (const listener of level.updates) {
            listener({ data: layout.data, resources: layout.resources, search: layout.search })
          }
        }
      }
      for (const layout of layouts.slice(kept)) {
        levels.push(mountLayout(layout, screen.href, levels.at(-1)?.outlet ?? outlet))
      }
      // The innermost outlet is what moves when only the page changes.
      for (const [i, level] of levels.entries()) {
        level.outlet.style.viewTransitionName = i === levels.length - 1 ? "router-outlet" : ""
      }

      const target = levels.at(-1)?.outlet ?? outlet
      if (screen.screenId === shown) {
        if (screen._tag === "Ready") {
          for (const listener of page.updates) listener({ data: screen.data, resources: screen.resources, search: screen.search })
        }
      } else {
        shown = screen.screenId
        page.lifetime.abort()
        page = listeners()
        const drawn = views.of(screen.routeId)
        const base = tools(screen.href, page)
        // A lazy view whose module is not here (it failed to load, or a screen that
        // could not wait for it) is drawn by the app's own views instead.
        const loadingView = drawn?.loading?.now()
        const errorView = drawn?.error?.now()
        const readyView = drawn?.ready.now()
        let node: Node
        switch (screen._tag) {
          case "NotFound":
            node = options.notFound({ ...base, error: screen.error })
            break
          case "Loading":
            node = loadingView
              ? loadingView({ ...base, params: screen.params, search: screen.search })
              : options.loadingView(base)
            break
          case "Failed":
          case "Invalid":
            node = (errorView ?? options.errorView)({
              ...base,
              error: screen.error,
              retry: screen._tag === "Failed" ? () => run(router.reload) : null,
            })
            break
          case "Ready":
            node = !drawn
              ? doc.createComment(`route ${screen.routeId} has no view`)
              : readyView
              ? readyView({
                ...base,
                dataKey: storeKey(screen.key),
                params: screen.params,
                search: screen.search,
                data: screen.data,
                resources: screen.resources,
                onUpdate: (listener: Update) => page.updates.push(listener),
              })
              : options.errorView({
                ...base,
                error: new ViewUnavailable({ routeId: screen.routeId, reason: "its view is not loaded" }),
                retry: () => run(router.reload),
              })
        }
        // The route's frame, drawn with its params alone, stays while its state
        // changes on the same address; another route or address draws it anew.
        const frameView = drawn?.frame?.now()
        // Drawn with the params and query of a route's own screen; an address that is no
        // route's, or that does not decode, has no frame.
        const framing = screen._tag === "NotFound" || screen._tag === "Invalid" ? null : screen
        const framed = frameView && framing ? frameView : undefined
        if (!framed || !framing) {
          frame?.listeners.lifetime.abort()
          frame = null
          target.replaceChildren(node)
        } else {
          const same = frame !== null && frame.routeId === screen.routeId && frame.href === screen.href &&
            target.contains(frame.slot)
          if (!same) {
            frame?.listeners.lifetime.abort()
            frame = mountWithListeners((own) => {
              const made = framed({ ...tools(screen.href, own), params: framing.params, search: framing.search })
              const slot = slotIn(made, screen.routeId!)
              target.replaceChildren(made)
              return { routeId: screen.routeId!, href: screen.href, slot, listeners: own }
            })
          }
          frame!.slot.replaceChildren(node)
        }
        outlet.dataset.route = screen.routeId ?? "none"
        for (const level of levels) {
          for (const listener of level.pages) listener({ routeId: screen.routeId, href: screen.href })
        }
        options.onScreen?.(outlet)
      }
      for (const own of frame ? [...levels, frame.listeners, page] : [...levels, page]) {
        for (const link of own.links) tell(link, state)
        for (const watch of own.actions) tellAction(watch, state)
        for (const watch of own.sources) tellSource(watch, state)
      }
    }

    // The element that started the navigation under way says its phase, as
    // `data-navigation` ("pending", "committing", "failed"), for its own animation:
    // CSS reads it, and a view that needs more listens with `linkState`.
    let marked: { readonly element: Element; readonly id: number } | null = null
    // The wait before an element says "pending": a fiber of the outlet's scope, on the
    // app's clock (a `TestClock` in tests), and stopped with the outlet.
    const timer = yield* FiberHandle.make<void, never>()
    const later = yield* FiberHandle.runtime(timer)<never>()
    let waiting = false
    const stopWaiting = () => {
      if (!waiting) return
      waiting = false
      run(FiberHandle.clear(timer))
    }
    const pendingAfter = Duration.fromInputUnsafe(options.pendingAfter ?? 100)
    const unmark = () => {
      stopWaiting()
      marked?.element.removeAttribute("data-navigation")
      marked = null
    }
    const mark = (state: RouterState<Rt>) => {
      const origin = state.origin
      const element = isElement(origin?.source) ? origin.source : null
      if (!origin || !element) return unmark()
      if (marked && (marked.element !== element || marked.id !== origin.id)) unmark()
      if (!marked) marked = { element, id: origin.id }
      switch (origin.phase) {
        case "pending":
          if (element.getAttribute("data-navigation") === "pending" || waiting) return
          waiting = true
          later(Effect.andThen(
            Effect.sleep(pendingAfter),
            Effect.sync(() => {
              waiting = false
              if (marked?.id === origin.id && router.snapshot().origin?.phase === "pending") {
                element.setAttribute("data-navigation", "pending")
              }
            }),
          ))
          return
        case "committing":
          // Only where it was seen pending: a navigation that was quick never says so.
          stopWaiting()
          if (element.getAttribute("data-navigation") === "pending") element.setAttribute("data-navigation", "committing")
          return
        case "failed":
          stopWaiting()
          element.setAttribute("data-navigation", "failed")
      }
    }

    // What sent an action says how it goes, on itself: `aria-busy` while it runs, and
    // `data-router-action` ("pending", "failed") for the CSS. Gone once it is done.
    const busy = new Set<Element>()
    const markActions = (state: RouterState<Rt>) => {
      const now = new Set<Element>()
      for (const run of erased(state).runs) {
        if (!isElement(run.source) || run.status === "done") continue
        now.add(run.source)
        if (run.status === "pending") {
          run.source.setAttribute("aria-busy", "true")
          run.source.setAttribute("data-router-action", "pending")
        } else {
          run.source.removeAttribute("aria-busy")
          run.source.setAttribute("data-router-action", "failed")
        }
      }
      for (const element of busy) {
        if (now.has(element)) continue
        element.removeAttribute("aria-busy")
        element.removeAttribute("data-router-action")
      }
      busy.clear()
      for (const element of now) busy.add(element)
    }

    const follow = (state: RouterState<Rt>) => {
      draw(state)
      mark(state)
      markActions(state)
    }
    let stop: (() => void) | undefined
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        stop?.()
        page.lifetime.abort()
        frame?.listeners.lifetime.abort()
        for (const level of levels) level.lifetime.abort()
        unmark()
        markActions({ ...router.snapshot(), runs: [] })
        // Unmounted: what it drew goes with it.
        outlet.replaceChildren()
        delete outlet.dataset.route
      })
    )
    follow(router.snapshot())
    stop = router.subscribe(follow, { render: true })
  }).pipe(Effect.withSpan("Outlet.mount"))

export const Outlet = { mount }
