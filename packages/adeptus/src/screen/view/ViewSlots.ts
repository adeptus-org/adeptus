import { Clock, Effect, Match, MutableRef, Option, Predicate } from "effect"
import type { RouteId } from "../../core/Ids"
import { ViewUnavailable } from "../../core/errors"
import { ModuleLoadedHook } from "../../core/journal/Writer"
import { viewOf } from "../../renderer/view/View"
import type { Draw, View } from "../../renderer/view/View"
import type { Lazy, Slot, ViewInput } from "./View"

/** Whether something is a view: a function, or a value with a view's tag. */
const isViewLike = (value: unknown): value is View<never> | Draw<never> =>
  Predicate.isFunction(value) || Predicate.isTagged(value, "DomView") || Predicate.isTagged(value, "DescribedView")

const isLazy = (input: unknown): input is Lazy<unknown> => Predicate.isTagged(input, "LazyView")

const reasonOf: (error: unknown) => string = /*#__PURE__*/ Match.type<unknown>().pipe(
  /*#__PURE__*/ Match.when(/*#__PURE__*/ Match.instanceOf(Error), (error) => error.message),
  /*#__PURE__*/ Match.orElse((error) => String(error)),
)

/** A view given at once: here now, and loaded already. */
const eagerSlot = <Props>(view: View<Props>): Slot<Props> => {
  const here = Option.some(view)
  return { now: () => here, load: Effect.succeed(view) }
}

/** The slot of a view that was not given where one must be (a route with no `ready`,
 * which the types refuse): never here, and asked for, it says so. */
export const missingSlot = <Props>(routeId: RouteId, state: string): Slot<Props> => ({
  now: () => Option.none(),
  load: Effect.fail(new ViewUnavailable({ routeId, reason: `the route has no ${state} view` })),
})

/** A view whose module loads when a screen needs it: not here until it has. */
const lazySlot = <Props>(routeId: RouteId, input: Lazy<View<Props> | Draw<Props>>): Slot<Props> => {
  /** The import's own failure, kept as its cause. */
  const unavailable = (cause: unknown) => new ViewUnavailable({ routeId, reason: reasonOf(cause), cause })
  const loaded = MutableRef.make(Option.none<View<Props>>())
  /** The import under way, and how many wait for it: shared by whoever asks meanwhile. */
  const pending = MutableRef.make(
    Option.none<{ readonly promise: Promise<View<Props> | Draw<Props>>; readonly readers: number }>(),
  )
  const acquire = Effect.try({
    try: () => {
      const attempt = Option.getOrElse(MutableRef.get(pending), () => ({ promise: input.load(), readers: 0 }))
      MutableRef.set(pending, Option.some({ ...attempt, readers: attempt.readers + 1 }))
      return attempt
    },
    catch: unavailable,
  })
  const importing = Effect.acquireUseRelease(
    acquire,
    ({ promise }) =>
      Effect.gen(function* () {
        const started = yield* Clock.currentTimeMillis
        const given = yield* Effect.tryPromise({ try: () => promise, catch: unavailable }).pipe(
          Effect.filterOrFail(
            isViewLike,
            (view) => new ViewUnavailable({ routeId, reason: `the module gave ${typeof view}, not a view` }),
          ),
        )
        const view = viewOf<Props>(given)
        const firstLoad = Option.isNone(MutableRef.get(loaded))
        MutableRef.set(loaded, Option.some(view))
        if (firstLoad) {
          const now = yield* Clock.currentTimeMillis
          const recordLoaded = yield* ModuleLoadedHook
          yield* recordLoaded(routeId, Math.max(0, now - started))
        }
        return view
      }),
    () =>
      Effect.sync(() => {
        // An import itself cannot be aborted. Once nobody waits for it, no fiber
        // holds the registry or installs a view there if the import later settles.
        MutableRef.update(
          pending,
          Option.flatMap((attempt) =>
            Option.liftPredicate({ ...attempt, readers: attempt.readers - 1 }, (left) => left.readers > 0),
          ),
        )
      }),
  )
  return {
    now: () => MutableRef.get(loaded),
    load: Effect.suspend(() =>
      Option.match(MutableRef.get(loaded), { onSome: (view) => Effect.succeed(view), onNone: () => importing }),
    ).pipe(Effect.withSpan("Views.load", { attributes: { routeId } })),
  }
}

/** One view of a route as the outlet reads it: none for a state the route does not
 * draw (or for what is no view at all, which the types refuse). */
export const slotOf = <Props>(routeId: RouteId, input: ViewInput<Props> | undefined): Option.Option<Slot<Props>> =>
  Option.fromNullishOr(input).pipe(
    Option.flatMap((given): Option.Option<Slot<Props>> =>
      Option.orElse(
        Option.map(
          Option.liftPredicate(given, (value): value is Lazy<View<Props> | Draw<Props>> => isLazy(value)),
          (lazy) => lazySlot(routeId, lazy),
        ),
        () =>
          Option.map(
            Option.liftPredicate(given, (value): value is View<Props> | Draw<Props> => isViewLike(value)),
            (view) => eagerSlot(viewOf(view)),
          ),
      ),
    ),
  )
