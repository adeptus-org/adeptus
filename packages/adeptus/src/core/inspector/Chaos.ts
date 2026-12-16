import { Clock, Context, Deferred, Effect, Layer, Ref, Schema } from "effect"
import { elapsedMillis } from "../effect/Elapsed"
import type { SimulatedWait } from "../journal/Event"

/** What a chaos rule intercepts: a route's loader or an action's run.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const ChaosTarget = /*#__PURE__*/ Schema.Literals(["loader", "action"])
export type ChaosTarget = typeof ChaosTarget.Type

/**
 * A rule that perturbs matching loaders or actions in development or tests: delays them
 * by `delayMillis`, freezes them in flight (`hold`) until released, or forces a failure
 * (`fail`). `match` matches a route id, cache key, or action intent (or `"*"` for all).
 *
 * @since 0.1.0
 * @category Inspection
 */
export const ChaosRule = /*#__PURE__*/ Schema.Struct({
  id: Schema.String,
  target: ChaosTarget,
  match: Schema.String,
  enabled: /*#__PURE__*/ Schema.optionalKey(Schema.Boolean),
  delayMillis: /*#__PURE__*/ Schema.optionalKey(Schema.Number),
  hold: /*#__PURE__*/ Schema.optionalKey(Schema.Boolean),
  fail: /*#__PURE__*/ Schema.optionalKey(Schema.String),
})
export type ChaosRule = typeof ChaosRule.Type

/** An in-flight loader or action currently frozen by a `hold` chaos rule.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const HeldCall = /*#__PURE__*/ Schema.Struct({
  id: Schema.String,
  target: ChaosTarget,
  route: Schema.String,
  key: Schema.String,
  startedAt: Schema.Number,
})
export type HeldCall = typeof HeldCall.Type

/** Synthetic failure injected by a `fail` chaos rule.
 *
 * @since 0.1.0
 * @category Inspection
 */
export class ChaosError
  extends /*#__PURE__*/ Schema.TaggedError<ChaosError>()("ChaosError", {
    target: ChaosTarget,
    match: Schema.String,
    message: Schema.String,
  })
{
  override get message(): string {
    return this._tag + `: ${this.target} "${this.match}" failed by chaos rule: ${super.message || ""}`
  }
}

/** What drives the chaos rules of the routers made under it: add, remove and clear
 * rules, list and release the calls a `hold` froze, and wrap a loader or an action's
 * run in the rules that match it (`intercept`).
 *
 * @since 0.1.0
 * @category Inspection
 */
export interface ChaosController {
  readonly enabled: boolean
  readonly rules: Effect.Effect<ReadonlyArray<ChaosRule>>
  readonly setRule: (rule: ChaosRule) => Effect.Effect<void>
  readonly removeRule: (id: string) => Effect.Effect<void>
  readonly clearRules: Effect.Effect<void>
  readonly held: Effect.Effect<ReadonlyArray<HeldCall>>
  readonly release: (id: string) => Effect.Effect<boolean>
  readonly releaseAll: Effect.Effect<number>
  readonly intercept: (
    target: ChaosTarget,
    route: string,
    key: string,
    onWait?: (wait: SimulatedWait) => void,
  ) => <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E | ChaosError, R>
}

/** The controller with no rules, which keeps none: every call goes through untouched.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const noop: ChaosController = {
  enabled: false,
  rules: /*#__PURE__*/ Effect.succeed([]),
  setRule: () => Effect.void,
  removeRule: () => Effect.void,
  clearRules: Effect.void,
  held: /*#__PURE__*/ Effect.succeed([]),
  release: () => Effect.succeed(false),
  releaseAll: /*#__PURE__*/ Effect.succeed(0),
  intercept: () => (effect) => effect,
}

/** The chaos controller the routers made under it read: `noop` unless a Layer provides
 * another (`chaosLayer`).
 *
 * @since 0.1.0
 * @category Inspection
 */
export const RouterChaos = /*#__PURE__*/ Context.Reference<ChaosController>("adeptus/RouterChaos", {
  defaultValue: () => noop,
})

const matches = (pattern: string, route: string, key: string): boolean => {
  if (pattern === "*" || pattern === "") return true
  if (pattern.endsWith("*")) {
    const prefix = pattern.slice(0, -1)
    return route.startsWith(prefix) || key.startsWith(prefix)
  }
  return route === pattern || key === pattern || key.includes(pattern)
}

interface HeldEntry {
  readonly call: HeldCall
  readonly gate: Deferred.Deferred<void>
}

/** A controller whose rules start empty and are kept in memory.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const make: Effect.Effect<ChaosController> = /*#__PURE__*/ Effect.gen(function* () {
  const rulesRef = yield* Ref.make<ReadonlyArray<ChaosRule>>([])
  const heldRef = yield* Ref.make<ReadonlyMap<string, HeldEntry>>(new Map())
  const seqRef = yield* Ref.make(0)

  const setRule = (rule: ChaosRule) =>
    Ref.update(rulesRef, (all) => [...all.filter((existing) => existing.id !== rule.id), rule])

  const removeRule = (id: string) => Ref.update(rulesRef, (all) => all.filter((existing) => existing.id !== id))

  const clearRules = Ref.set(rulesRef, [])

  const held = Effect.map(Ref.get(heldRef), (map) => Array.from(map.values(), (entry) => entry.call))

  const release = Effect.fnUntraced(function* (id: string) {
    const map = yield* Ref.get(heldRef)
    const entry = map.get(id)
    if (entry === undefined) return false
    yield* Ref.update(heldRef, (current) => {
      const next = new Map(current)
      next.delete(id)
      return next
    })
    yield* Deferred.succeed(entry.gate, undefined)
    return true
  })

  const releaseAll = Effect.gen(function* () {
    const entries = yield* Ref.getAndSet(heldRef, new Map<string, HeldEntry>())
    for (const entry of entries.values()) {
      yield* Deferred.succeed(entry.gate, undefined)
    }
    return entries.size
  })

  const intercept =
    (target: ChaosTarget, route: string, key: string, onWait?: (wait: SimulatedWait) => void) =>
    <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E | ChaosError, R> =>
      Effect.gen(function* () {
        const rules = yield* Ref.get(rulesRef)
        const matching = rules.filter(
          (rule) => rule.enabled !== false && rule.target === target && matches(rule.match, route, key),
        )
        if (matching.length === 0) return yield* effect

        // A rule may change or disappear while the loader runs. Measure each
        // wait in this call, including a hold released early or interrupted.
        const wait = (ruleId: string, kind: SimulatedWait["kind"], pause: Effect.Effect<void>) =>
          onWait === undefined
            ? pause
            : Effect.flatMap(Clock.monotonicTimeNanos, (start) =>
                Effect.ensuring(
                  pause,
                  Effect.map(Clock.monotonicTimeNanos, (end) =>
                    onWait({ ruleId, kind, millis: elapsedMillis(start, end) }),
                  ),
                ),
              )
        for (const rule of matching) {
          if (rule.delayMillis !== undefined && rule.delayMillis > 0) {
            yield* wait(rule.id, "delay", Effect.sleep(rule.delayMillis))
          }
          if (rule.hold === true) {
            const id = `held-${yield* Ref.updateAndGet(seqRef, (n) => n + 1)}`
            const startedAt = yield* Clock.currentTimeMillis
            const gate = yield* Deferred.make<void>()
            const entry: HeldEntry = { call: { id, target, route, key, startedAt }, gate }
            yield* Ref.update(heldRef, (current) => new Map(current).set(id, entry))
            yield* wait(rule.id, "hold", Deferred.await(gate)).pipe(
              Effect.ensuring(
                Ref.update(heldRef, (current) => {
                  if (!current.has(id)) return current
                  const next = new Map(current)
                  next.delete(id)
                  return next
                }),
              ),
            )
          }
          if (rule.fail !== undefined && rule.fail.length > 0) {
            return yield* new ChaosError({ target, match: rule.match, message: rule.fail })
          }
        }
        return yield* effect
      })

  return {
    enabled: true,
    rules: Ref.get(rulesRef),
    setRule,
    removeRule,
    clearRules,
    held,
    release,
    releaseAll,
    intercept,
  }
})

/** A controller of its own (`make`) for every router made under the Layer.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const layer: Layer.Layer<never> = /*#__PURE__*/ Layer.effect(RouterChaos, make)
