import * as ActionState from "../../core/router/actions/ActionState"
import { Cause, Effect, Equal, MutableRef, Option, Result, Stream, SubscriptionRef } from "effect"
import { ActionStatus, hrefIn } from "../../core/route/Route"
import type { AnyRoute, LinkStatus } from "../../core/route/Route"
import type { Router } from "../../core/router/Router"
import { actionKeyOf } from "../../core/router/reads/Addresses"
import { LinkState } from "../../core/router/screen/State"
import type { ActionRun, ActionRunStatus, RouterState } from "../../core/router/screen/State"
import { isForm, isSubmitter } from "../../renderer/Nodes"
import { Dom } from "../Dom"
import type { Content } from "../outlet/OutletPlan"
import { withLifetime } from "../../renderer/view/View"
import type { PageInfo, SubmitStatus } from "../../renderer/view/View"
import type { ViewTools } from "../DomView"

/** A view can observe any route. Read the state as the router's schema has it,
 * which is the value the router keeps, before the routes type it. */
const erased = <Rt extends AnyRoute>(state: RouterState<Rt>): typeof RouterState.Type => state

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
export interface Listeners<Rt extends AnyRoute> {
  readonly lifetime: AbortController
  readonly updates: Array<Update>
  readonly pages: Set<PageListener>
  readonly watches: Set<Watch<Rt>>
}

const listeners = <Rt extends AnyRoute>(): Listeners<Rt> => ({ lifetime: new AbortController(), updates: [], pages: new Set(), watches: new Set() })

/** The listeners of a view that is not on screen: nothing reaches them. */
export const ended = <Rt extends AnyRoute>(): Listeners<Rt> => {
  const own = listeners<Rt>()
  own.lifetime.abort()
  return own
}

/** Ends what each of these views listens to: they are on screen no longer. */
export const end = <Rt extends AnyRoute>(views: Iterable<{ readonly own: Listeners<Rt> }>): void => {
  for (const { own } of views) own.lifetime.abort()
}

/**
 * The one way a view is mounted, whether a layout's, a frame's or a page's: with
 * listeners of its own, and what its drawing threw as a value. A view may subscribe
 * before throwing while it draws; it is on screen only once mounting completes, so a
 * failed mount ends what it subscribed to here, and nothing of it is told anything
 * afterwards.
 */
export const mountWithListeners = <Rt extends AnyRoute, A>(mount: (own: Listeners<Rt>) => Result.Result<A, unknown>): Result.Result<A, unknown> => {
  const own = listeners<Rt>()
  return Result.mapError(mount(own), (error) => {
    own.lifetime.abort()
    return error
  })
}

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
export type ScreenShown = typeof RouterState.Type["screen"]

/** The page under the layouts, as a layout is told of it. */
export const pageInfo = (screen: ScreenShown): PageInfo => ({ routeId: screen.routeId, href: screen.href })

/** What each view is handed: the router's tools, with the document of `Dom`. */
/** Ends when the signal aborts: what a view's Effect is raced against. */
const gone = (signal: AbortSignal): Effect.Effect<void> =>
  Effect.callback<void>((resume) => {
    const end = () => resume(Effect.void)
    signal.addEventListener("abort", end, { once: true })
    return Effect.sync(() => signal.removeEventListener("abort", end))
  })

export const toolsFor = Effect.fnUntraced(function*<Rt extends AnyRoute>(
  router: Pick<Router<Rt>, "tree" | "retryResource" | "navigate" | "link" | "snapshot" | "store" | "services">,
  run: (job: Effect.Effect<unknown, unknown>) => unknown,
) {
  const dom = yield* Dom
  /** Runs what a view asks of the cache. Nobody waits for its fiber, so its failure
   * (a change that throws, say) is logged instead of lost. */
  const ask = (message: string, effect: Effect.Effect<unknown, unknown>) =>
    run(Effect.tapCauseIf(effect, (cause) => !Cause.hasInterruptsOnly(cause), (cause) => Effect.logError(message, cause)))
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
      services: router.services,
      submitState: (element, listener: (state: SubmitStatus) => void) => {
        follow(watching((state) => {
          const sent = Option.fromNullishOr(ActionState.of(state, element))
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
      href: hrefIn.bind(undefined, router.tree),
      onPage: (listener) => {
        if (signal.aborted) return
        const tell = (page: PageInfo) => listener(page)
        own.pages.add(tell)
        for (const shorter of shorterThanView(signal)) shorter.addEventListener("abort", () => own.pages.delete(tell), { once: true })
        listener(pageInfo(router.snapshot().screen))
      },
      retryResource: (query, args) => {
        if (!signal.aborted) ask("A view could not retry its resource", Effect.flatMap(query.keyOfEffect(args), (key) =>
          signal.aborted ? Effect.void : router.retryResource(key)))
      },
      follow: (ref, listener, options) => {
        const until = Option.fromNullishOr(options?.until)
        if (signal.aborted || Option.exists(until, (one) => one.aborted)) return
        // Told now, as every listener of a view's is: the ref's own stream starts with
        // what it holds, which is then the same as the one before, and not told twice.
        const last = MutableRef.make(SubscriptionRef.getUnsafe(ref))
        listener(MutableRef.get(last))
        const told = Stream.runForEach(SubscriptionRef.changes(ref), (value) =>
          Effect.sync(() => {
            if (Equal.equals(MutableRef.get(last), value)) return
            MutableRef.set(last, value)
            listener(value)
          }))
        const ends = Option.match(until, { onNone: () => gone(signal), onSome: (shorter) => Effect.raceFirst(gone(signal), gone(shorter)) })
        ask("A listener a view follows a service with died", Effect.raceFirst(told, ends))
      },
      run: (effect) => {
        // Ends with the view, or the element these tools were handed to: whichever goes first.
        if (!signal.aborted) ask("An Effect a view ran died", Effect.raceFirst(effect, gone(signal)))
      },
      store: {
        update: (key, change) => ask("A view's change to the cache failed", router.store.update(key, change)),
        invalidate: (key) => ask("A view's invalidation failed", router.store.invalidate(key)),
      },
    }
  }
  return tools
})
