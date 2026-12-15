import {
  Cause,
  Context,
  Effect,
  Fiber,
  FiberSet,
  Layer,
  ManagedRuntime,
  Option,
  RcMap,
  Schema,
  ScopedRef,
  Semaphore,
} from "effect"
import { serverModule, type ServerEntry } from "../host/Dispatch"

type Dispose = NonNullable<ServerEntry["dispose"]>

/** A request asked for the entry after the host closed. */
export class EntryHostClosed extends /*#__PURE__*/ Schema.TaggedError<EntryHostClosed>()("EntryHostClosed", {}) {
  override get message() {
    return "Server entry has closed"
  }
}

interface Generations {
  /** Serves with the newest entry, holding its generation until `serve` settles. */
  readonly use: (serve: (entry: ServerEntry) => Promise<void>) => Effect.Effect<void>
  /** Waits for the requests under way. */
  readonly drain: Effect.Effect<void>
}

class EntryGenerations
  extends /*#__PURE__*/ Context.Service<EntryGenerations, Generations>()("adeptus/vite/EntryGenerations") {}

/**
 * The generations of a server entry Vite may replace between two requests. A
 * generation is told by its disposer: the services it shares stay, even when only
 * `render` was replaced. Each request holds its generation's disposer through its
 * response, disconnect included; the newest is held as well, and one no longer held
 * is disposed, once.
 */
const generations = (load: () => Promise<unknown>, report: (error: unknown) => void) =>
  Layer.effect(
    EntryGenerations,
    Effect.gen(function* () {
      // Overlapping imports share one, so a slower, older load cannot replace a newer one.
      const loaded = yield* Effect.cachedWithTTL(
        Effect.flatMap(Effect.promise(load), (module) => Effect.sync(() => serverModule(module))),
        0,
      )
      const owners = yield* RcMap.make({
        lookup: (dispose: Dispose) =>
          Effect.addFinalizer(() =>
            Effect.promise(async () => dispose()).pipe(
              Effect.catchCause((cause) => Effect.sync(() => report(Cause.squash(cause)))),
            ),
          ),
      })
      // The newest generation's hold: replacing it lets the one before go once its readers have.
      const newest = yield* ScopedRef.make(() => Option.none<Dispose>())
      const holding = (dispose: Option.Option<Dispose>) =>
        Option.match(dispose, {
          onNone: () => Effect.succeedNone,
          onSome: (owner) => Effect.as(RcMap.get(owners, owner), dispose),
        })
      const turn = yield* Semaphore.make(1)
      const requests = yield* FiberSet.make<void>()

      const serve = Effect.fnUntraced(function* (handle: (entry: ServerEntry) => Promise<void>) {
        const entry = yield* loaded
        const dispose = Option.fromUndefinedOr(entry.dispose)
        // In one turn, so that no newer generation can take over before this request holds its own.
        yield* turn.withPermit(
          Effect.gen(function* () {
            const held = yield* ScopedRef.get(newest)
            if (Option.getOrUndefined(held) !== entry.dispose) yield* ScopedRef.set(newest, holding(dispose))
            yield* holding(dispose)
          }),
        )
        yield* Effect.promise(() => handle(entry))
      }, Effect.scoped)

      return EntryGenerations.of({
        use: (handle) => Effect.flatMap(FiberSet.run(requests, serve(handle)), Fiber.join),
        // A request still loading its module can in turn replace another generation.
        drain: FiberSet.awaitEmpty(requests),
      })
    }),
  )

/** The host's edge for Vite's middleware: each request a Promise, and `close` once, after
 * the requests under way, releasing every generation. A request once it is closing is refused. */
export function entryHost(load: () => Promise<unknown>, report: (error: unknown) => void) {
  const runtime = ManagedRuntime.make(generations(load, report))
  let closing: Promise<void> | undefined
  return {
    use: (serve: (entry: ServerEntry) => Promise<void>) =>
      closing !== undefined
        ? Promise.reject(new EntryHostClosed())
        : runtime.runPromise(Effect.flatMap(Effect.service(EntryGenerations), (host) => host.use(serve))),
    close: () =>
      (closing ??= runtime
        .runPromise(Effect.flatMap(Effect.service(EntryGenerations), (host) => host.drain))
        .then(() => runtime.dispose())),
  }
}
