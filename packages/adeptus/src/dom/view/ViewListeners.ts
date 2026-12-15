import { Equal, MutableRef, Option, Result } from "effect"
import type { AnyRoute } from "../../core/route/Route"
import type { RouterState } from "../../core/router/screen/State"
import type { PageInfo, ViewSwap } from "../../renderer/view/View"
import type { Content } from "../outlet/OutletPlan"
import type { CacheKey } from "../../core/store/Store"

// What a drawn view listens to, and for how long.

/** A view's content as it changes in place, with the screen's address by then. */
type Update = (next: Content & { readonly url: URL; readonly dataKey: CacheKey<unknown> }) => void
type PageListener = (page: PageInfo) => void

/** Something of the router's state a view follows (a link, an action, what an element
 * sent): told now, and again only when what it says changed. */
export interface Watch<Rt extends AnyRoute> {
  readonly tell: (state: RouterState<Rt>) => boolean
}

/** What a watch reads in a state: what it says, and what tells one saying from another. */
interface Reading<Said> {
  readonly said: Said
  /** Compared with the last one: said again only when this is another. */
  readonly key: unknown
}

export const watching = <Rt extends AnyRoute, Said>(
  read: (state: RouterState<Rt>) => Reading<Said>,
  listener: (said: Said) => void,
): Watch<Rt> => {
  const last = MutableRef.make(Option.none<unknown>())
  return {
    tell: (state) => {
      const next = read(state)
      if (Option.exists(MutableRef.get(last), (key) => Equal.equals(key, next.key))) return false
      MutableRef.set(last, Option.some(next.key))
      listener(next.said)
      return true
    },
  }
}

/** What one drawn view listens to, dropped with it. */
export interface Listeners<Rt extends AnyRoute> {
  readonly lifetime: AbortController
  readonly updates: Array<Update>
  readonly pages: Set<PageListener>
  /** Told just before another page is drawn. */
  readonly leaves: Set<PageListener>
  readonly watches: Set<Watch<Rt>>
  /** How its mount draws another view in its place (`viewSwaps`): none for a view the
   * renderer can only draw anew. */
  readonly swaps: Array<ViewSwap>
  /** What waits for the view to be in the document: its element refs, which measure
   * and focus what is there. None once it is. */
  readonly placing: MutableRef.MutableRef<Option.Option<Array<() => void>>>
}

const listeners = <Rt extends AnyRoute>(): Listeners<Rt> => ({
  lifetime: new AbortController(),
  updates: [],
  pages: new Set(),
  leaves: new Set(),
  watches: new Set(),
  swaps: [],
  placing: MutableRef.make(Option.some<Array<() => void>>([])),
})

/** The view is in the document: what waited for it runs, and nothing waits again. */
export const placed = <Rt extends AnyRoute>(own: Listeners<Rt>): void => {
  const waiting = Option.getOrElse(MutableRef.getAndSet(own.placing, Option.none()), (): Array<() => void> => [])
  for (const run of waiting) run()
}

/** Runs once the view is in the document: now, when it is. */
export const oncePlaced = <Rt extends AnyRoute>(own: Listeners<Rt>, run: () => void): void =>
  Option.match(MutableRef.get(own.placing), { onNone: run, onSome: (waiting) => void waiting.push(run) })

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
export const mountWithListeners = <Rt extends AnyRoute, A>(
  mount: (own: Listeners<Rt>) => Result.Result<A, unknown>,
): Result.Result<A, unknown> => {
  const own = listeners<Rt>()
  return Result.mapError(mount(own), (error) => {
    own.lifetime.abort()
    return error
  })
}
