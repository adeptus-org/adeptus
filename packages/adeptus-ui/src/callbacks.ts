import { Cause, Effect, FiberSet, Option, Predicate } from "effect"
import type { Scope } from "effect"

/** A callback may return an Effect, which the control runs for it. The plain
 * form stays first so a callback returning anything else still fits `void`. */
type WithEffect<F> = F extends (...args: infer A) => infer R ? F | ((...args: A) => Effect.Effect<R>) : F

/** Options whose `on…` callbacks may return an Effect instead of running one. */
export type EffectCallbacks<Options> = {
  [K in keyof Options]: K extends `on${string}` ? WithEffect<Options[K]> : Options[K]
}

/** Runs what a control's callbacks return, for as long as the control is alive. */
export interface Runner {
  /** A `"callback"` reports something: its Effect runs on its own fiber. */
  readonly report: (effect: Effect.Effect<unknown, unknown>) => void
  /** An `"action"` returns what the control waits for: its Effect becomes that Promise. */
  readonly settle: (effect: Effect.Effect<unknown, unknown>) => Promise<unknown>
}

/** A runner whose fibers are interrupted when the scope closes. It runs Effects
 * with the services of the fiber that made it. */
export const makeRunner: Effect.Effect<Runner, never, Scope.Scope> = Effect.gen(function* () {
  const fibers = yield* FiberSet.make()
  const fork = yield* FiberSet.runtime(fibers)<never>()
  const settle = yield* FiberSet.runtimePromise(fibers)<never>()
  return {
    // Nothing waits on a callback, so the log is where its failure shows.
    report: (effect) => {
      fork(
        Effect.catchCause(effect, (cause) =>
          Cause.hasInterruptsOnly(cause) ? Effect.void : Effect.logError("A UI callback's Effect failed", cause),
        ),
      )
    },
    settle,
  }
})

/** The SDK names each option's kind, as a string or as `{ kind }` for an inherited prop. */
const kindOf = (spec: unknown) =>
  Predicate.isString(spec) ? spec : Predicate.hasProperty(spec, "kind") ? spec.kind : undefined

/** The prop kinds a primitive declares for one of its slots. */
export const slotSchema = (slots: object | undefined, slot: string): unknown =>
  Predicate.hasProperty(slots, slot) && Predicate.hasProperty(slots[slot], "props") ? slots[slot].props : undefined

const runWith =
  (kind: "callback" | "action", callback: Function, runner: () => Option.Option<Runner>, owner: string) =>
  (...args: ReadonlyArray<unknown>): unknown => {
    const result: unknown = Reflect.apply(callback, undefined, args)
    if (!Effect.isEffect(result)) return result
    // EffectCallbacks types every Effect a callback may return as needing no services.
    const effect = result as Effect.Effect<unknown, unknown>
    return Option.match(runner(), {
      // The SDK calls back only while a part is mounted, and mounting starts the runner.
      onNone: () => console.warn(`${owner} returned an Effect while it is not mounted; it did not run.`),
      onSome: (run) => (kind === "callback" ? run.report(effect) : run.settle(effect)),
    })
  }

/** Gives every callback and action of `values` that the schema names to the runner. */
export const adapt = <Values extends object>(
  schema: unknown,
  values: Values,
  runner: () => Option.Option<Runner>,
  owner: string,
): Values => {
  const adapted = Object.fromEntries(
    Object.entries(values).map(([key, value]) => {
      const kind = Predicate.hasProperty(schema, key) ? kindOf(schema[key]) : undefined
      return (kind === "callback" || kind === "action") && Predicate.isFunction(value)
        ? [key, runWith(kind, value, runner, owner)]
        : [key, value]
    }),
  )
  // Only functions changed, each to one taking the same arguments.
  return adapted as Values
}
