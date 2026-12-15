import { Array as Arr, Effect, MutableRef, Option } from "effect"
import type { RouteId } from "../../core/Ids"
import type { Target } from "../../core/Renderer"
import { flatten, rootsOf } from "../../core/route/Route"
import type { AnyRoute, IdOf, ErrorOf, MountedRoute, RouteTree } from "../../core/route/Route"
import type { ViewUnavailable } from "../../core/errors"
import type { AnyHeadSpec } from "../page/Head"
import type { PagesOf } from "../page/Page"
import { motionOf } from "../page/Motion"
import type { MotionInput } from "../page/Motion"
import { ForeignViews } from "../page/Page"
import { missingSlot, slotOf } from "./ViewSlots"
import type { ErrorViewProps, FrameProps, ReadyProps, ViewTools } from "../../renderer/view/View"
import type { DrawnRoute, DrawnSlots, ViewInput, ViewsTable } from "./View"

const drawnLookup = Symbol("Views.lookup")
/** A route's drawn slots by its id, for any route: what the renderer reads. */
type Lookup<T extends ViewTools> = (id: RouteId) => Option.Option<DrawnRoute<T>>
/** The lookup, with the tree it was made for: what binds a table to its tree. */
interface Drawn<T extends ViewTools> {
  readonly mounted: ReadonlyArray<MountedRoute>
  readonly lookup: Lookup<T>
}

type DrawnAt<R, K, T extends ViewTools> = R extends AnyRoute
  ? [IdOf<R> & K] extends [never]
    ? never
    : DrawnSlots<ReadyProps<R, T>, FrameProps<R, T>, ErrorViewProps<ErrorOf<R>, T>>
  : never

/** A literal id selects the slots of its route. A union of ids yields a union of slots. */
export interface Views<in out R extends AnyRoute, T extends ViewTools = ViewTools> {
  readonly of: <K extends IdOf<R>>(id: K) => Option.Option<DrawnAt<R, K, T>>
  readonly prepare: (target: Target) => Effect.Effect<void, ViewUnavailable>
  /** Every route's drawn slots, erased: the renderer's, through `lookupFor` only. */
  readonly [drawnLookup]: Drawn<T>
}

/** Transitions receive screen ids at runtime. They only read motion metadata. */
export const motionsAt = <R extends AnyRoute, T extends ViewTools>(
  views: Views<R, T>,
  id: RouteId,
): Option.Option<Pick<DrawnRoute<T>, "enter" | "exit">> => views[drawnLookup].lookup(id)

/** Called only at mount. The table and the router must share their mounted descriptors:
 * a table of another tree fails with `ForeignViews`. The table carries the tree it was
 * made for. */
export const lookupFor = <T extends ViewTools>(
  tree: Parameters<typeof rootsOf>[0],
  views: Pick<Views<AnyRoute, T>, typeof drawnLookup>,
): Effect.Effect<Lookup<T>, ForeignViews> => {
  const { mounted, lookup } = views[drawnLookup]
  return mounted === rootsOf(tree) ? Effect.succeed(lookup) : Effect.fail(new ForeignViews())
}

/**
 * A table whose views can be replaced while it is read: by another table of the same
 * tree, once the app's code changed in development. Whoever holds `views` (the outlet,
 * the transitions) reads the views it holds at that moment.
 */
export const swappable = <R extends AnyRoute, T extends ViewTools>(initial: Views<R, T>) => {
  const current = MutableRef.make(initial)
  const { mounted } = initial[drawnLookup]
  const views: Views<R, T> = {
    of: (id) => MutableRef.get(current).of(id),
    prepare: (target) => Effect.suspend(() => MutableRef.get(current).prepare(target)),
    [drawnLookup]: { mounted, lookup: (id) => MutableRef.get(current)[drawnLookup].lookup(id) },
  }
  /** Draws with `next` from now on: a table of another tree is refused. */
  const replace = (next: Views<R, T>): Effect.Effect<void, ForeignViews> =>
    next[drawnLookup].mounted === mounted
      ? Effect.sync(() => MutableRef.set(current, next))
      : Effect.fail(new ForeignViews())
  return { views, replace }
}

interface Slots<Ready, Frame, Failure> {
  readonly ready: ViewInput<Ready>
  readonly loading?: ViewInput<Frame> | undefined
  readonly error?: ViewInput<Failure> | undefined
  readonly frame?: ViewInput<Frame> | undefined
}
interface Transitions {
  readonly enter?: MotionInput | undefined
  readonly exit?: MotionInput | undefined
}

export const drawnSlots = <Ready, Frame, Failure>(
  id: RouteId,
  view: Slots<Ready, Frame, Failure>,
  transitions: Transitions = {},
  head?: AnyHeadSpec,
): DrawnSlots<Ready, Frame, Failure> => ({
  ready: Option.getOrElse(slotOf(id, view.ready), () => missingSlot<Ready>(id, "ready")),
  loading: slotOf(id, view.loading),
  error: slotOf(id, view.error),
  frame: slotOf(id, view.frame),
  head: Option.fromUndefinedOr(head),
  enter: motionOf(transitions.enter),
  exit: motionOf(transitions.exit),
})

type Stored = DrawnSlots<never, never, never>
const registry = <R extends AnyRoute, T extends ViewTools>(
  tree: RouteTree<R, unknown, unknown>,
  entries: ReadonlyMap<RouteId, Stored>,
): Views<R, T> => {
  const mounted = rootsOf(tree)
  // One entry per id: a tree whose routes share an id is refused where the router is
  // made (`InvalidRoutes`) and where its pages are (`InvalidPages`).
  const mountedSlots = new Map<RouteId, Stored | undefined>(
    flatten(mounted).map((route) => [route.id, entries.get(route.id)]),
  )
  // Both constructors accept a table mapped over R. A mounted id identifies one descriptor.
  // Only the public, id-specific projection escapes. The erased renderer lookup is private
  // and can only be obtained with the same mounted tree.
  const lookup = <K extends RouteId>(id: K) =>
    Option.map(Option.fromNullishOr(mountedSlots.get(id)), (slots) => slots as DrawnAt<R, K, T> & DrawnRoute<T>)
  const needed = (state: Target["state"] | "ready") => (id: RouteId) => {
    const drawn = mountedSlots.get(id)
    if (!drawn) return []
    const page = state === "ready" ? Option.some(drawn.ready) : drawn[state]
    return Arr.getSomes([page, drawn.frame]).map((slot) => slot.load)
  }
  const prepare = ({ routeIds, state }: Target) =>
    Effect.asVoid(
      Effect.all(
        [
          ...routeIds.slice(0, -1).flatMap(needed("ready")),
          ...Option.toArray(Arr.last(routeIds)).flatMap(needed(state)),
        ],
        { concurrency: "unbounded" },
      ),
    )
  const views: Views<R, T> = { of: lookup, prepare, [drawnLookup]: { mounted, lookup } }
  return views
}

/** Builds a table for one tree. Each id receives the props of its mounted route. */
export const make = <R extends AnyRoute, T extends ViewTools = ViewTools>(
  tree: RouteTree<R, unknown, unknown>,
  table: NoInfer<ViewsTable<R, T>>,
): Views<R, T> => {
  type Entry = Transitions & { readonly view: Slots<never, never, never> }
  const entries = new Map(Object.entries<Entry>(table).map(([id, entry]) => [id, drawnSlots(id, entry.view, entry)]))
  return registry<R, T>(tree, entries)
}

/** The named pages were checked for completeness, extra keys and duplicate routes by tableOf. */
export const pagesRegistry = <R extends AnyRoute, T extends ViewTools = ViewTools>(
  tree: RouteTree<R, unknown, unknown>,
  table: NoInfer<PagesOf<R, T>>,
): Views<R, T> => {
  type Page = {
    readonly views: Slots<never, never, never>
    readonly head?: AnyHeadSpec
    readonly transitions?: Transitions
  }
  const entries = new Map(
    Object.entries<Page>(table).map(([id, page]) => [id, drawnSlots(id, page.views, page.transitions, page.head)]),
  )
  return registry<R, T>(tree, entries)
}
