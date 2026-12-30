import type { OptionsOf, Primitive } from "@ui-sdk/core"
import { keep, release, unwatched } from "@ui-sdk/core/renderer"
import { Boolean as Bool, Effect, Exit, Option, Scope, SubscriptionRef } from "effect"
import { constFalse, constVoid } from "effect/Function"
import { adapt, type EffectCallbacks, makeRunner, type Runner } from "./callbacks"
import { settle } from "./inherit"
import { makeStaleWatch } from "./stale"

/**
 * A control's options, with the `id` that names its parts.
 *
 * Its `on…` callbacks may return an Effect, which the control runs: a reported change on a
 * fiber of its own, an action as the Promise the control waits for.
 *
 * @since 0.1.0
 * @category Controls
 */
export type PrimitiveInit<Options> = EffectCallbacks<Options> & {
  /** Names the control's parts. The server and the browser must draw the same id,
   * so give each control on a page its own fixed id, such as "checkout-country". */
  readonly id: string
}

// While a control is drawn, each of its parts can carry the same one-shot
// handoff. It stays on the template, outside the lifetime of the DOM binding.
export const handoff = Symbol("adeptus-ui/handoff")
export const activation = Symbol("adeptus-ui/activation")
export const runs = Symbol("adeptus-ui/runs")
export const drawn = Symbol("adeptus-ui/drawn")
export const waits = Symbol("adeptus-ui/waits")

export interface PrimitiveParts<P extends Primitive> {
  readonly [handoff]: (() => void) | undefined
  readonly [activation]: Option.Option<Effect.Effect<void, never, Scope.Scope>>
  /** Gives the callbacks among a slot's props, as its props schema names them, the control's
   * runner. */
  readonly [runs]: <Props extends object>(schema: unknown, props: Props) => Props
  /** Tells the control that one of its parts was drawn, and how to draw again the component
   * whose state holds it, if one does. */
  readonly [drawn]: (redraw: (() => void) | undefined) => void
  /** Whether a part may wait for a prop the part around it gives: only inside `render`, which
   * draws every part still waiting once its draw returns. */
  readonly [waits]: () => boolean
  readonly primitive: P
  readonly instance: ReturnType<P>
}

/**
 * A control owned by one `Page.component`, as `localPrimitive` and every control's `local`
 * return it.
 *
 * Draw its parts inside `render`, which takes the values the component controls.
 *
 * @since 0.2.0
 * @category Controls
 */
export interface LocalPrimitive<P extends Primitive, T = never> extends PrimitiveParts<P> {
  /** Draw all parts with this snapshot over the creation options. Only placing
   * the parts publishes the options. Controlled changes do not emit user events. */
  render<A>(snapshot: Partial<PrimitiveOptions<P, T>>, draw: () => A): A
}

/**
 * A control bound to a `Scope`, as `makePrimitive` and every control's `make` return it.
 *
 * In the browser, `tick` moves on with each change of its state, for the components that
 * follow it. `destroy` stops it before its scope closes.
 *
 * @since 0.1.0
 * @category Controls
 */
export interface PrimitiveHandle<P extends Primitive, T = never> extends LocalPrimitive<P, T> {
  readonly tick: SubscriptionRef.SubscriptionRef<number>
  readonly destroy: () => void
}

/** The SDK's state keys for a control or fieldset disabled by the fieldset around it. No
 * option carries it and no callback reports it. */
const surroundings: ReadonlySet<string> = new Set(["formDisabled", "inherited"])

// These controls clear mounted after the exit animation. Submenus also clear it
// during keyboard handoff, when a redraw would interrupt focus transfer.
const redrawOnExit: ReadonlySet<string> = new Set(["dialog", "alert-dialog", "drawer", "hover-card"])

/** A drawer takes `side` from the SDK's layout once its sheet attaches or the side given to
 * `render` changes, not from `render` itself, so the parts that show it are drawn again. */
const redrawOnSide: ReadonlySet<string> = new Set(["drawer"])

const isBrowser = () => typeof document !== "undefined"

// The SDK's generic components declare their options in terms of this["T"].
// Specialize the callback parameters with the same value type as their wrapper.
type SdkOptions<P extends Primitive, T> = [T] extends [never]
  ? OptionsOf<P>
  : P extends { generic?: infer G extends { options: object } }
    ? (G & { T: T })["options"]
    : never
export type PrimitiveOptions<P extends Primitive, T> = EffectCallbacks<SdkOptions<P, T>>

const renderer = <P extends Primitive, T>(
  primitive: P,
  initial: { readonly id: string },
  active: (instance: ReturnType<P>) => PrimitiveParts<P>[typeof activation],
  destroyed: () => boolean,
  runner: () => Option.Option<Runner>,
  drew: PrimitiveParts<P>[typeof drawn],
): LocalPrimitive<P, T> => {
  const owner = `The control "${initial.id}"`
  // Primitive erases the concrete instance. This exact factory constructed
  // it with its declared options and either a supplied id or a generated one.
  const instance = primitive(adapt(primitive.options, initial, runner, owner)) as ReturnType<P>
  let publish: (() => void) | undefined
  let waiting = false

  const render = <A>(snapshot: Partial<PrimitiveOptions<P, T>>, draw: () => A): A => {
    const next = adapt(primitive.options, { ...initial, ...snapshot, id: initial.id }, runner, owner)
    // The renderer commits whichever part is mounted first. Abandoned
    // renders and server HTML have no commit, so the previous options stand.
    const outer = publish
    const outerWaiting = waiting
    waiting = false
    let committed = false
    publish = () => {
      if (!(committed || destroyed())) {
        committed = true
        instance.setOptions(next)
      }
    }
    try {
      // Children are evaluated before Root in TypeScript. Project the
      // snapshot around the entire draw, including parts that come and go.
      const drawAll = () => {
        const drawn = draw()
        return waiting ? settle(instance, drawn) : drawn
      }
      // Reading the SDK API wakes a sleeping popup and registers its open → mounted
      // derivation. Without a trigger there may be no part to commit the first open.
      if ("open" in next && next.open === true) Reflect.get(instance, "api")
      return Option.match(Option.fromUndefinedOr(instance.preview(next)), {
        onNone: drawAll,
        onSome: (state) => instance.view(state, drawAll),
      })
    } finally {
      publish = outer
      waiting = outerWaiting
    }
  }

  return {
    primitive,
    instance,
    render,
    [activation]: active(instance),
    [runs]: (schema, props) => adapt(schema, props, runner, owner),
    [drawn]: drew,
    [waits]: () => {
      if (publish !== undefined) waiting = true
      return publish !== undefined
    },
    get [handoff]() {
      return publish
    },
  }
}

/**
 * A controlled primitive for `Page.component` state.
 *
 * An abandoned render and SSR start no observers. A part's ref can rebind with the same local
 * state, so the SDK's external work starts while any of its parts is mounted and stops,
 * reversibly, once none is, instead of being destroyed. While mounted, it runs the Effects its
 * callbacks return with the services of the page that draws it, and draws its component again
 * when a surrounding fieldset changes its disabled state, a popup opens as a sheet or as a
 * popover again, a dialog or drawer finishes closing or a drawer takes a new side.
 *
 * @since 0.2.0
 * @category Controls
 */
export const localPrimitive = <P extends Primitive, T = never>(
  primitive: P,
  options: PrimitiveOptions<P, T> & { readonly id: string },
): LocalPrimitive<P, T> => {
  let mounted = 0
  let redraw: (() => void) | undefined
  let current = Option.none<{ readonly runner: Runner; readonly scope: Scope.Closeable }>()
  // The SDK settles whether a popup is a popover or a sheet as it opens, after it is drawn open.
  const presentation = (): unknown => Reflect.get(instance.get(), "presentation")
  let laidOut: unknown
  const layOut = () => {
    if (presentation() !== laidOut) redraw?.()
  }
  const mount = Effect.gen(function* () {
    mounted += 1
    if (Option.isSome(current)) return
    const scope = yield* Scope.make()
    const runner = yield* Scope.provide(makeRunner, scope)
    current = Option.some({ runner, scope })
    // Don't echo controlled changes like `open` before the component accepts them.
    const watchExit = redrawOnExit.has(primitive.name)
    const watchSide = redrawOnSide.has(primitive.name)
    const unsubscribe = instance.subscribe(
      (_liveOnly = false, _delivered = false, changed: ReadonlyArray<string> = []) => {
        const exited = watchExit && changed.includes("mounted") && Reflect.get(instance.get(), "mounted") === false
        const moved = watchSide && changed.includes("side")
        if (exited || moved || changed.some((key) => surroundings.has(key))) redraw?.()
        else layOut()
      },
    )
    yield* Scope.addFinalizer(scope, Effect.sync(unsubscribe))
    keep(instance)
    // Without a trigger, the first part mounts once the popup is already open.
    layOut()
  })
  const unmount = Effect.suspend(() => {
    mounted -= 1
    if (mounted > 0 || Option.isNone(current)) return Effect.void
    const { scope } = current.value
    current = Option.none()
    release(instance)
    return Scope.close(scope, Exit.void)
  })
  const parts: LocalPrimitive<P, T> = unwatched(() =>
    renderer<P, T>(
      primitive,
      options,
      () => Option.some(Effect.acquireRelease(mount, () => unmount)),
      constFalse,
      () => Option.map(current, ({ runner }) => runner),
      (again) => {
        redraw = again
        laidOut = presentation()
      },
    ),
  )
  const { instance } = parts
  return parts
}

/**
 * Creates a scoped primitive instance bound to an Effect `Scope`.
 *
 * Its callbacks' Effects run with the services of the fiber that creates it, and closing the
 * scope destroys it.
 *
 * @since 0.1.0
 * @category Controls
 */
export const makePrimitive = <P extends Primitive, T = never>(
  primitive: P,
  options: PrimitiveInit<SdkOptions<P, T>>,
): Effect.Effect<PrimitiveHandle<P, T>, never, Scope.Scope> =>
  Effect.gen(function* () {
    const initial = { ...options, id: options.id }
    let destroyed = false
    const runner = yield* makeRunner
    const watch = makeStaleWatch(options.id, runner)
    const parts = renderer<P, T>(
      primitive,
      initial,
      () => Option.some(watch.mounted),
      () => destroyed,
      () => Option.some(runner),
      watch.drew,
    )
    const { instance } = parts
    const tick = yield* SubscriptionRef.make(0)

    // A single state change may affect several parts. Subscribing to the whole
    // instance also lets the SDK drop dynamic parts when their DOM refs detach.
    const unsubscribe = Bool.match(isBrowser(), {
      onFalse: () => constVoid,
      onTrue: () =>
        instance.subscribe((liveOnly = false, delivered = false) => {
          if (!(destroyed || liveOnly || delivered)) {
            runner.report(SubscriptionRef.update(tick, (n) => n + 1))
            watch.changed()
          }
        }),
    })

    const destroy = () => {
      if (!destroyed) {
        destroyed = true
        unsubscribe()
        instance.destroy()
      }
    }

    yield* Effect.addFinalizer(() => Effect.sync(destroy))
    return Object.assign(parts, { tick, destroy })
  })
