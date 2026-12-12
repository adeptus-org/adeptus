import type { OptionsOf, Primitive } from "@ui-sdk/core"
import { Boolean as Bool, Effect, Option, SubscriptionRef } from "effect"
import { constVoid } from "effect/Function"
import type { Scope } from "effect"

export type PrimitiveInit<Options> = Options & {
  /** Stable across server and client. Supply distinct ids for distinct controls. */
  readonly id?: string
}

// While a control is drawn, each of its parts can carry the same one-shot
// handoff. It stays on the template, outside the lifetime of the DOM binding.
export const handoff = Symbol("effect-router-ui/handoff")

export interface PrimitiveHandle<P extends Primitive, T = never> {
  readonly [handoff]: (() => void) | undefined
  readonly primitive: P
  readonly instance: ReturnType<P>
  readonly tick: SubscriptionRef.SubscriptionRef<number>
  /** Draw all parts with this snapshot over the creation options. Only placing
   * the parts publishes the options. Controlled changes do not emit user events. */
  render<A>(snapshot: Partial<PrimitiveOptions<P, T>>, draw: () => A): A
  readonly destroy: () => void
}

const isBrowser = () => typeof document !== "undefined"
let primitiveCounter = 0

// The SDK's generic components declare their options in terms of this["T"].
// Specialize the callback parameters with the same value type as their wrapper.
type PrimitiveOptions<P extends Primitive, T> = [T] extends [never] ? OptionsOf<P>
  : P extends { generic?: infer G extends { options: object } } ? (G & { T: T })["options"]
  : never

/** Creates a scoped primitive instance bound to an Effect `Scope`. */
export const makePrimitive = <P extends Primitive, T = never>(
  primitive: P,
  options?: PrimitiveInit<PrimitiveOptions<P, T>>,
): Effect.Effect<PrimitiveHandle<P, T>, never, Scope.Scope> =>
  Effect.gen(function*() {
    const initial = { ...options, id: options?.id ?? `ui-${++primitiveCounter}` }
    // Primitive erases the concrete instance. This exact factory constructed
    // it with its declared options and either a supplied id or a generated one.
    const instance = primitive(initial) as ReturnType<P>
    const tick = yield* SubscriptionRef.make(0)
    let destroyed = false
    let publish: (() => void) | undefined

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

    const render = <A>(snapshot: Partial<PrimitiveOptions<P, T>>, draw: () => A): A => {
      const next = { ...initial, ...snapshot, id: initial.id }
      // The renderer commits whichever part is mounted first. Abandoned
      // renders and server HTML have no commit, so the previous options stand.
      const outer = publish
      let committed = false
      publish = () => Bool.match(committed || destroyed, {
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

    const destroy = () => Bool.match(destroyed, {
      onTrue: constVoid,
      onFalse: () => {
        destroyed = true
        unsubscribe()
        instance.destroy()
      },
    })

    yield* Effect.addFinalizer(() => Effect.sync(destroy))
    return { primitive, instance, tick, render, destroy, get [handoff]() { return publish } }
  })
