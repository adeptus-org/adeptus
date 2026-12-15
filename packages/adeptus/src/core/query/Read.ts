import { Boolean as Bool, Context, Effect, Fiber, Option, Ref, Schema, Scope, Tracer } from "effect"
import { constTrue } from "effect/Function"
import { cacheOwner } from "../cache/CacheKey"
import { revokes, type VersionedRead } from "../cache/CacheLookup"
import { inputsOfRead, type CacheSource, type LentLoad, type ReadOptions } from "../cache/CacheContract"
import { fromPorts, remainingAt } from "../store/Store"
import { entryKey, tagOf } from "./Key"
import { QueryAttempt, type Read } from "./ReadPolicy"
import { queryTiming, revalidating, shorterLifetime, timedLoad } from "./Timing"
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
  const timed = timedLoad(key, queryTiming(definition))
  // The reader's services, for a fetch that reads them where it is read (`define`):
  // what the types asked the read for. Without its Scope and its span: the load runs
  // in one of its own, and goes on for the other readers if this one leaves.
  const services = Context.omit(Tracer.ParentSpan)(yield* Effect.context<Exclude<R, Scope.Scope>>())
  const got = yield* options.owner((registration) =>
    store
      .read(key, {
        ...registration,
        staleMillis: definition.staleMillis,
        force: options.force,
        schema: definition.success,
        [cacheOwner]: definition.success.ast,
        freshness: timed.freshness,
        tags: () => [tagOf(definition.name), ...definition.tags(args)],
        // The fetch's own signal, aborted when the fetch ends or is interrupted. A query
        // built from others (its fetcher `get`s them) is told when they change. Each
        // attempt is timed by its own response: one the store drops and loads again
        // leaves nothing of what it said.
        load: timed.attempt((respond) =>
          Effect.flatMap(Effect.abortSignal, (own) =>
            fetcher(args, {
              signal: AbortSignal.any([own, ...Option.toArray(Option.fromNullishOr(options.signal))]),
              cache: options.cache ?? revalidating(options.force || store.knows(key)),
              respond,
            }),
          ).pipe(
            Effect.scoped,
            inFetchSpan,
            Effect.updateContext((own: Context.Context<never>) => Context.merge(services, own)),
          ),
        ),
      })
      .pipe(Effect.catch((error) => checkedFailure(definition, error))),
  )
  const observed = Option.filter(parent, () => options.accepts(got.source))
  if (Option.isSome(observed)) {
    yield* Ref.update(observed.value.reads, (seen) =>
      new Map(seen).set(key, observation(got, Option.fromUndefinedOr(seen.get(key)))),
    )
  }
  const data = yield* Schema.decodeUnknownEffect(Schema.toType(definition.success))(got.data).pipe(
    Effect.catch((issue) =>
      Effect.die(new QueryContractMismatch({ query: definition.name, channel: "success", issue: issue.message })),
    ),
  )
  return { ...got, data }
})

/** A direct fetch always runs on the caller's services. */
export const read = <Args, A, E, R>(
  definition: Definition<Args, A, E>,
  args: NoInfer<Args>,
  fetcher: Fetcher<NoInfer<Args>, NoInfer<A>, NoInfer<E>, R>,
  request: ReadRequest = { force: false },
) => readEntry(definition, args, fetcher, { ...request, owner: fromReader, accepts: constTrue })

/** A shared cache entry has a different contract than the query that read it. */
export class QueryContractMismatch
  extends /*#__PURE__*/ Schema.TaggedError<QueryContractMismatch>()("QueryContractMismatch", {
    query: Schema.String,
    channel: /*#__PURE__*/ Schema.Literals(["success", "error"]),
    issue: Schema.String,
  }) {}

/** A reader may join another producer's load. Only its own declared error can leave this boundary. */
export const checkedFailure = <E>(
  definition: { readonly name: string; readonly error: Schema.Codec<E, unknown> },
  error: unknown,
) =>
  Schema.decodeUnknownEffect(Schema.toType(definition.error))(error).pipe(
    Effect.catch((issue) =>
      Effect.die(new QueryContractMismatch({ query: definition.name, channel: "error", issue: issue.message })),
    ),
    Effect.flatMap(Effect.fail),
  )
