import { Array as Arr, Context, Effect, Equal, Option, SubscriptionRef } from "effect"
import { synchronously } from "../../core/effect/synchronous"
import type { AnyRoute, LinkStatus } from "../../core/route/Route"
import { actionRefs } from "./ActionRefs"
import type { Router } from "../../core/router/Router"
import { pageOf } from "../../core/router/screen/Parts"
import { layoutsOf } from "../../core/router/screen/State"
import type { RouterState, ScreenData } from "../../core/router/screen/State"
import { Followers } from "../../renderer/view/Followers"
import type { Told } from "../../renderer/view/Followers"
import { idleNavigation, idleRefresh, Navigator, noFailure, RouterStatus } from "../../renderer/view/NavigationServices"
import type { NavigationFailure, NavigationStatus, RefreshStatus } from "../../renderer/view/NavigationServices"
import type { LinkStateOptions, PageInfo } from "../../renderer/view/View"
import { pageInfoOf } from "../../renderer/view/View"
import { linkStatus } from "./ViewStatus"

type ObservedRouter<Rt extends AnyRoute> = Pick<
  Router<Rt>,
  "tree" | "navigate" | "back" | "forward" | "urlAt" | "block" | "link" | "snapshot"
>

/** A link's ref as handed out: what it said last, and how many follow it now. */
interface LinkEntry {
  readonly cacheKey: string
  readonly to: string
  readonly key: string | undefined
  readonly ref: SubscriptionRef.SubscriptionRef<LinkStatus>
  lastStatus: LinkStatus
  holders: number
}

/** What a link's status is read from: a state that leaves these as they were leaves
 * every link as it was. */
interface LinkInputs {
  readonly pending: unknown
  readonly linkFailure: unknown
  readonly href: string
}

/** The navigation under way in a state: the one its origin says is loading or
 * drawing, or the one still waiting for its data; none once it settled or failed. */
const navigationOf = (state: Pick<RouterState<AnyRoute>, "origin" | "pending">): NavigationStatus => {
  const origin = state.origin
  if (origin !== null && origin.phase !== "failed") {
    return { _tag: "Pending", href: origin.href, phase: origin.phase === "pending" ? "loading" : "committing" }
  }
  if (state.pending !== null) return { _tag: "Pending", href: state.pending.href, phase: "loading" }
  return idleNavigation
}

/** The last navigation that failed at its origin, until the next one has passed its guards. */
const failureOf = ({ linkFailure }: Pick<RouterState<AnyRoute>, "linkFailure">): NavigationFailure =>
  linkFailure === null ? noFailure : { _tag: "Failed", href: linkFailure.href, error: linkFailure.error }

/** The refreshes that failed behind a screen: each key once, whichever parts show it. */
const refreshOf = (screen: ScreenData): RefreshStatus => {
  const failures = [...layoutsOf(screen), ...Option.toArray(pageOf(screen))].flatMap(({ key, refreshError }) =>
    refreshError ? [{ key, error: refreshError }] : [],
  )
  return Arr.match(
    Arr.dedupeWith(failures, (one, other) => one.key === other.key),
    { onEmpty: () => idleRefresh, onNonEmpty: (failures): RefreshStatus => ({ _tag: "Failed", failures }) },
  )
}

/**
 * Builds the built-in `Navigator` and `RouterStatus` services for a mounted browser `Outlet`.
 * `sync(state)` updates only the `SubscriptionRef`s whose values actually changed.
 *
 * A link's ref is kept only while something on screen follows it (`Followers`): the
 * last follower gone, it is let go. A ref handed out and never followed is let go at
 * the next state that moves links. A follower may still come after that: the ref is
 * then kept again, and brought to the link's status first.
 */
export function makeRouterServices<Rt extends AnyRoute>(router: ObservedRouter<Rt>, base: () => URL) {
  /** The refs these services set themselves, and who hears each, told in the step that
   * sets it: what follows the router's status is drawn in the frame the screen is. */
  const own = new WeakSet<object>()
  const told = new Map<object, Set<Told>>()
  /** Those told during the router's step, settled once it is done. */
  const toSettle = new Set<() => void>()
  const tell = (ref: object) => {
    for (const listener of Array.from(told.get(ref) ?? [])) {
      listener.changed()
      toSettle.add(listener.settle)
    }
  }
  const setRef = <A>(ref: SubscriptionRef.SubscriptionRef<A>, value: A) => {
    Effect.runSync(SubscriptionRef.set(ref, value))
    tell(ref)
  }
  const ownRef = <A>(ref: SubscriptionRef.SubscriptionRef<A>) => {
    own.add(ref)
    return ref
  }

  const initial = router.snapshot()
  const pageRef = ownRef(Effect.runSync(SubscriptionRef.make<PageInfo>(pageInfoOf(initial.screen))))
  let lastPage = pageInfoOf(initial.screen)
  const navigationRef = ownRef(Effect.runSync(SubscriptionRef.make(navigationOf(initial))))
  const failureRef = ownRef(Effect.runSync(SubscriptionRef.make(failureOf(initial))))
  const refreshRef = ownRef(Effect.runSync(SubscriptionRef.make(refreshOf(initial.screen))))

  const actions = actionRefs(router.tree, router.snapshot, base, {
    made: (ref) => own.add(ref),
    set: tell,
  })
  /** The ref each link is handed out as, by its href and key. */
  const links = new Map<string, LinkEntry>()
  /** Each link ref kept up to date: those of `links`, and any followed again after it was let go. */
  const kept = new Set<LinkEntry>()
  // A ref handed out may never be followed: finding its entry from the ref must not
  // keep either alive once nobody holds the ref.
  const entries = new WeakMap<object, LinkEntry>()
  const inputsOf = (state: RouterState<Rt>): LinkInputs => ({
    pending: state.pending,
    linkFailure: state.linkFailure,
    href: state.screen.href,
  })
  let lastInputs = inputsOf(initial)

  const readLink = (state: RouterState<Rt>, to: string, key?: string): LinkStatus =>
    linkStatus(router.link(state, to, key))

  /** Says the link's status in `state`, when it is not what its ref holds. */
  const refresh = (entry: LinkEntry, state: RouterState<Rt>) => {
    const next = readLink(state, entry.to, entry.key)
    if (Equal.equals(entry.lastStatus, next)) return
    entry.lastStatus = next
    setRef(entry.ref, next)
  }

  const letGo = (entry: LinkEntry) => {
    kept.delete(entry)
    if (links.get(entry.cacheKey) === entry) links.delete(entry.cacheKey)
  }

  /** `listener` hears `ref` until `until` aborts. */
  const listen = (ref: object, listener: Told, until: AbortSignal) => {
    const listeners = told.get(ref) ?? new Set<Told>()
    told.set(ref, listeners.add(listener))
    until.addEventListener(
      "abort",
      () => {
        listeners.delete(listener)
        if (listeners.size === 0) told.delete(ref)
      },
      { once: true },
    )
  }

  const followers = Followers.of({
    hold: (ref, until, heard) => {
      if (until.aborted) return false
      const mine = own.has(ref) && heard !== undefined
      // Heard before a link is brought up to date below, so that step is told too.
      if (mine) listen(ref, heard, until)
      holdLink(ref, until)
      return mine
    },
  })

  /** A link's ref is kept while something follows it. */
  function holdLink(ref: object, until: AbortSignal) {
    const entry = entries.get(ref)
    if (entry === undefined) return
    entry.holders++
    if (!kept.has(entry)) {
      kept.add(entry)
      if (!links.has(entry.cacheKey)) links.set(entry.cacheKey, entry)
      refresh(entry, router.snapshot())
    }
    until.addEventListener(
      "abort",
      () => {
        entry.holders--
        if (entry.holders === 0) letGo(entry)
      },
      { once: true },
    )
  }

  const navigator = {
    go: (href: string, options?: Parameters<ObservedRouter<Rt>["navigate"]>[1]) =>
      Effect.ignore(router.navigate(href, options)),
    back: router.back,
    forward: router.forward,
    // Read where a view draws, synchronously: the history reads it at once.
    urlAt: (delta: number) => synchronously(router.urlAt(delta), () => Option.none()),
    block: router.block,
  }

  const status = {
    page: pageRef,
    navigation: navigationRef,
    failure: failureRef,
    refresh: refreshRef,
    action: actions.observe,
    form: actions.observeForm,
    link: (href: string, options?: LinkStateOptions): SubscriptionRef.SubscriptionRef<LinkStatus> => {
      const cacheKey = `${options?.key ?? ""}\0${href}`
      const found = links.get(cacheKey)
      if (found !== undefined) return found.ref
      const current = readLink(router.snapshot(), href, options?.key)
      const entry: LinkEntry = {
        cacheKey,
        to: href,
        key: options?.key,
        ref: ownRef(Effect.runSync(SubscriptionRef.make(current))),
        lastStatus: current,
        holders: 0,
      }
      links.set(cacheKey, entry)
      kept.add(entry)
      entries.set(entry.ref, entry)
      return entry.ref
    },
  }

  const context = Context.make(Navigator, navigator).pipe(
    Context.add(RouterStatus, status),
    Context.add(Followers, followers),
  )

  const update = (state: RouterState<Rt>) => {
    const nextPage = pageInfoOf(state.screen)
    if (!Equal.equals(lastPage, nextPage)) {
      lastPage = nextPage
      setRef(pageRef, nextPage)
    }
    const navigation = navigationOf(state)
    if (!Equal.equals(SubscriptionRef.getUnsafe(navigationRef), navigation)) setRef(navigationRef, navigation)
    const failure = failureOf(state)
    if (!Equal.equals(SubscriptionRef.getUnsafe(failureRef), failure)) setRef(failureRef, failure)
    const refreshed = refreshOf(state.screen)
    if (!Equal.equals(SubscriptionRef.getUnsafe(refreshRef), refreshed)) setRef(refreshRef, refreshed)
    actions.sync(state)
    // A link reads only the pending navigation, the last one that failed, and the
    // address it is resolved against: a state that moves none of them moves no link.
    const inputs = inputsOf(state)
    if (
      inputs.pending === lastInputs.pending &&
      inputs.linkFailure === lastInputs.linkFailure &&
      inputs.href === lastInputs.href
    )
      return
    lastInputs = inputs
    for (const entry of Array.from(kept)) {
      if (entry.holders === 0) letGo(entry)
      else refresh(entry, state)
    }
  }

  /** Brings every ref to `state`, then has what heard them drawn: the router's status
   * is drawn in the step that publishes the screen, before what moved it resolves. */
  const sync = (state: RouterState<Rt>) => {
    update(state)
    const settling = Array.from(toSettle)
    toSettle.clear()
    for (const settle of settling) settle()
  }

  return { context, sync }
}
