import type { OptionsOf, Primitive } from "@ui-sdk/core"
import { keep, release, unwatched } from "@ui-sdk/core/renderer"
import { Boolean as Bool, Effect, Option, SubscriptionRef } from "effect"
import { constFalse, constVoid } from "effect/Function"
import type { Scope } from "effect"

export type PrimitiveInit<Options> = Options & {
  /** Names the control's parts. The server and the browser must draw the same id,
   * so give each control on a page its own fixed id, such as "checkout-country". */
  readonly id: string
}

// While a control is drawn, each of its parts can carry the same one-shot
// handoff. It stays on the template, outside the lifetime of the DOM binding.
export const handoff = Symbol("adeptus-ui/handoff")
export const activation = Symbol("adeptus-ui/activation")

export interface PrimitiveParts<P extends Primitive> {
  readonly [handoff]: (() => void) | undefined
  readonly [activation]: Option.Option<Effect.Effect<void, never, Scope.Scope>>
  readonly primitive: P
  readonly instance: ReturnType<P>
}

export interface LocalPrimitive<P extends Primitive, T = never> extends PrimitiveParts<P> {
  /** Draw all parts with this snapshot over the creation options. Only placing
   * the parts publishes the options. Controlled changes do not emit user events. */
  render<A>(snapshot: Partial<PrimitiveOptions<P, T>>, draw: () => A): A
}

export interface PrimitiveHandle<P extends Primitive, T = never> extends LocalPrimitive<P, T> {
  readonly tick: SubscriptionRef.SubscriptionRef<number>
  readonly destroy: () => void
}

const isBrowser = () => typeof document !== "undefined"

// The SDK's generic components declare their options in terms of this["T"].
// Specialize the callback parameters with the same value type as their wrapper.
type PrimitiveOptions<P extends Primitive, T> = [T] extends [never] ? OptionsOf<P>
  : P extends { generic?: infer G extends { options: object } } ? (G & { T: T })["options"]
  : never

const renderer = <P extends Primitive, T>(
  primitive: P,
  initial: { readonly id: string },
  active: (instance: ReturnType<P>) => PrimitiveParts<P>[typeof activation],
  destroyed: () => boolean,
): LocalPrimitive<P, T> => {
  // Primitive erases the concrete instance. This exact factory constructed
  // it with its declared options and either a supplied id or a generated one.
  const instance = primitive(initial) as ReturnType<P>
  let publish: (() => void) | undefined

  const render = <A>(snapshot: Partial<PrimitiveOptions<P, T>>, draw: () => A): A => {
    const next = { ...initial, ...snapshot, id: initial.id }
    // The renderer commits whichever part is mounted first. Abandoned
    // renders and server HTML have no commit, so the previous options stand.
    const outer = publish
    let committed = false
    publish = () => Bool.match(committed || destroyed(), {
      onTrue: constVoid,
      onFalse: () => {
        committed = true
        instance.setOptions(next)
      },
    })
    try {
      // Children are evaluated before Root in TypeScript. Project the
      // snapshot around the entire draw, including parts that come and go.
      return Option.match(Option.fromUndefinedOr(instance.preview(next)), {
        onNone: draw,
        onSome: (state) => instance.view(state, draw),
      })
    } finally {
      publish = outer
    }
  }

  return { primitive, instance, render, [activation]: active(instance), get [handoff]() { return publish } }
}

/** A controlled primitive for Page.component state. An abandoned render and
 * SSR start no observers. A root ref can rebind with the same local state, so
 * its scope stops the SDK's external work reversibly instead of destroying it. */
export const localPrimitive = <P extends Primitive, T = never>(
  primitive: P,
  options: PrimitiveOptions<P, T> & { readonly id: string },
): LocalPrimitive<P, T> => unwatched(() =>
  renderer<P, T>(primitive, options, instance => Option.some(Effect.acquireRelease(
    Effect.sync(() => keep(instance)),
    () => Effect.sync(() => release(instance)),
  )), constFalse))

/** Creates a scoped primitive instance bound to an Effect `Scope`. */
export const makePrimitive = <P extends Primitive, T = never>(
  primitive: P,
  options: PrimitiveInit<PrimitiveOptions<P, T>>,
): Effect.Effect<PrimitiveHandle<P, T>, never, Scope.Scope> =>
  Effect.gen(function*() {
    const initial = { ...options, id: options.id }
    let destroyed = false
    const parts = renderer<P, T>(primitive, initial, Option.none, () => destroyed)
    const { instance } = parts
    const tick = yield* SubscriptionRef.make(0)

    // A single state change may affect several parts. Subscribing to the whole
    // instance also lets the SDK drop dynamic parts when their DOM refs detach.
    const unsubscribe = Bool.match(isBrowser(), {
      onFalse: () => constVoid,
      onTrue: () => instance.subscribe((liveOnly = false, delivered = false) =>
        Bool.match(destroyed || liveOnly || delivered, {
          onTrue: constVoid,
          onFalse: () => Effect.runSync(SubscriptionRef.update(tick, (n) => n + 1)),
        })),
    })

    const destroy = () => Bool.match(destroyed, {
      onTrue: constVoid,
      onFalse: () => {
        destroyed = true
        unsubscribe()
        instance.destroy()
      },
    })

    yield* Effect.addFinalizer(() => Effect.sync(destroy))
    return Object.assign(parts, { tick, destroy })
  })
