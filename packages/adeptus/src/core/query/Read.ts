import { Boolean as Bool, Context, Effect, Fiber, Option, Ref, Scope, Tracer } from "effect"
import { checked } from "../ResultContract"
import { constTrue } from "effect/Function"
import { readPlan } from "../loads/Plan"
import { queryPlan } from "./Load"
import { revokes, type VersionedRead } from "../cache/CacheLookup"
import { inputsOfRead, type CacheSource, type LentLoad, type ReadOptions } from "../cache/CacheContract"
import { fromPorts, remainingAt } from "../store/Store"
import { ForceInput } from "../store/Batch"
import { entryKey } from "./Key"
import { QueryAttempt, type Read } from "./ReadPolicy"
import { shorterLifetime } from "./Timing"
import type { Definition, Fetcher } from "./Types"

/** A stored fetch continues its reader's trace; a direct, untraced invocation starts its own. */
export const inFetchSpan = <A, E, R>(job: Effect.Effect<A, E, R>) =>
  Effect.flatMap(
    Effect.serviceOption(Tracer.ParentSpan),
    Option.match({
      onNone: () => Effect.withSpan(job, "Query.fetch"),
      onSome: (span) => Effect.withParentSpan(job, span),
    }),
  )

export interface ReadRequest {
  readonly force: boolean
  readonly signal?: AbortSignal
  readonly cache?: RequestCache
}

/** A direct fetch borrows the caller's services. A Layer owns and drains
 * its own fetches, so a departing reader need not wait for those. */
export type ReadOwner = <A, E, R>(
  run: (registration: Pick<ReadOptions, "onLoad">) => Effect.Effect<A, E, R>,
) => Effect.Effect<A, E, R>

export const fromLayer: ReadOwner = (run) => run({})

/** A reader that lends its services to the load it starts. Interrupted, it ends that
 * load if nobody else waits for it, so `Effect.timeout` or a race around the read
 * returns as soon as the load's finalizers have run; if other readers wait for it, it
 * goes on for them, and the reader waits for it to end before its services go. */
export const fromReader: ReadOwner = (run) =>
  Effect.suspend(() => {
    // Register synchronously before interruption is possible. Only producers
    // started by this reader can outlive its services. A joiner borrows nothing.
    const borrowed = new Set<LentLoad>()
    return Effect.onInterrupt(run({ onLoad: (load) => borrowed.add(load) }), () =>
      Effect.forEach(borrowed, (load) => Effect.andThen(load.abandon, Fiber.await(load.fiber)), { discard: true }),
    )
  })

export const fresh = (source: CacheSource) => source === "network" || source === "cache"

/** Only consecutive no-store reads advance the observed revision. An intervening
 * write or expiry breaks the chain, leaving the conflict visible at commit. */
const observation = (got: VersionedRead, previous: Option.Option<Read>): Read =>
  Option.match(previous, {
    onNone: () => ({
      keep: got.storable,
      version: got.version,
      inputs: inputsOfRead(got),
      lifetime: got.lifetime,
      at: got.at,
    }),
    onSome: (prior) => ({
      keep: prior.keep && got.storable,
      version: Bool.match(!prior.keep && revokes(got, prior.version), {
        onTrue: () => got.version,
        onFalse: () => prior.version,
      }),
      inputs: [...new Set([...prior.inputs, ...inputsOfRead(got)])],
      lifetime: shorterLifetime(remainingAt(prior.lifetime, prior.at, got.at), got.lifetime),
      at: got.at,
    }),
  })

/** The reader observes only answers it will actually use. In particular,
 * get() skips a stale candidate while it awaits a replacement. */
export const readEntry = /*#__PURE__*/ Effect.fnUntraced(function* <Args, A, E, R>(
  definition: Definition<Args, A, E>,
  args: NoInfer<Args>,
  fetcher: Fetcher<NoInfer<Args>, NoInfer<A>, NoInfer<E>, R>,
  options: ReadRequest & { readonly owner: ReadOwner; readonly accepts: (source: CacheSource) => boolean },
) {
  const store = yield* fromPorts
  const key = yield* entryKey(definition, args)
  const parent = yield* Effect.serviceOption(QueryAttempt)
  const force = options.force || (yield* ForceInput)(key)
  const plan = queryPlan(
    key,
    definition,
    () => definition.tags(args),
    (fetch) => fetcher(args, { ...fetch, cache: options.cache ?? fetch.cache }),
    store.knows,
  )
  // The reader's services, for a fetch that reads them where it is read (`define`):
  // what the types asked the read for. Without its Scope and its span: the load runs
  // in one of its own, and goes on for the other readers if this one leaves.
  const services = Context.omit(Tracer.ParentSpan)(yield* Effect.context<Exclude<R, Scope.Scope>>())
  const load = Effect.flatMap(Effect.abortSignal, (own) =>
    plan.load(AbortSignal.any([own, ...Option.toArray(Option.fromNullishOr(options.signal))]), force),
  ).pipe(
    Effect.scoped,
    inFetchSpan,
    Effect.updateContext((own: Context.Context<never>) => Context.merge(services, own)),
  )
  const got = yield* options.owner((registration) => readPlan(store, plan, load, force, registration))
  const observed = Option.filter(parent, () => options.accepts(got.source))
  if (Option.isSome(observed)) {
    yield* Ref.update(observed.value.reads, (seen) =>
      new Map(seen).set(key, observation(got, Option.fromUndefinedOr(seen.get(key)))),
    )
  }
  const data = yield* checked(definition.name, "success", definition.success, got.data)
  return { ...got, data }
})

/** A direct fetch always runs on the caller's services. */
export const read = <Args, A, E, R>(
  definition: Definition<Args, A, E>,
  args: NoInfer<Args>,
  fetcher: Fetcher<NoInfer<Args>, NoInfer<A>, NoInfer<E>, R>,
  request: ReadRequest = { force: false },
) => readEntry(definition, args, fetcher, { ...request, owner: fromReader, accepts: constTrue })
