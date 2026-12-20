import { Context, Effect, type Fiber, Option, Scope, Semaphore } from "effect"
import type { DataKey } from "../../Ids"
import { contractMismatch } from "../../cache/CacheKey"
import { sameQueryData } from "../../query/RouteQuery"
import { fromPorts } from "../../store/Store"
import type { CacheRead } from "../../store/Store"
import { EngineConfig } from "../Config"
import type { Found, LoadErrorData } from "../screen/State"
import type { RefreshRead } from "./Refreshes"
import { prepareResources, type Named, type ResourcePlan } from "./ResourcePlan"
import { ResourceReading } from "./ResourceReads"
import { ResourceSources } from "./ResourceSources"
import * as Wiring from "../../effect/Wiring"

// A destination's resources, started as soon as its data is here: before its
// navigation commits, beside whatever else the commit waits for.

interface DestinationQuery {
  readonly key: DataKey
  readonly fiber: Fiber.Fiber<CacheRead, LoadErrorData>
}

/** The loads of a navigation's resources started before it commits. */
export interface Started {
  readonly prepared: Map<Found, ResourcePlan>
  /** Shared forced reads of a form's destination, including deferred resources. */
  readonly afterAction: Option.Option<RefreshRead>
  /** The document's initial readers share even a fallback that the cache cannot keep. */
  readonly initialReads: Option.Option<RefreshRead>
  readonly revalidations: ReadonlySet<DataKey>
  readonly keys: Set<string>
  readonly received: (key: string) => Effect.Effect<void>
  /** The entry being traversed, decoded once the actual resource keys are known. */
  readonly entryState: unknown
}

/** A destination's resources, started before its navigation commits. */
export interface ResourceStarts {
  /** A route's resources, started as soon as its data is here: beside whatever else
   * the commit waits for (a slow layout), not after it. Only into the store: the screen
   * it commits reads them there, joining a load under way, and one the navigation never
   * commits stays there for whoever reads it next; one that may not be kept
   * (`no-store`) is handed to that screen only. Not for what the store holds or what a
   * server's render reserved; on a server, only what it may ship. */
  readonly startResources: (
    at: Found,
    url: URL,
    data: unknown,
    into: Started,
    destination?: DestinationQuery,
  ) => Effect.Effect<void>
}

export const make = /*#__PURE__*/ Effect.fnUntraced(function* () {
  const store = yield* fromPorts
  const scope = yield* Scope.Scope
  const { server } = yield* EngineConfig
  const delivers = Option.isNone(server)
  const { retainedRead } = yield* ResourceReading
  const { readResource, reserved, onceHeld } = yield* ResourceSources

  const prepare = prepareResources(delivers, retainedRead)

  // A document has one wire entry per key across all levels. Only protect registration.
  const registration = yield* Semaphore.make(1)
  const startResources = Effect.fnUntraced(function* (
    at: Found,
    url: URL,
    data: unknown,
    into: Started,
    destination?: DestinationQuery,
  ) {
    // Client aliases share only within this level. A document spans levels.
    const launched: Array<DestinationQuery> = []
    const start = Effect.fnUntraced(function* (target: Named): Effect.fn.Return<Named> {
      const { name, read } = target
      if (Option.isSome(read.keyError) || into.revalidations.has(read.key)) return target
      if (Option.isSome(server)) {
        const entry = server.value.resourceStarted(read.key)
        if (entry) {
          if (!sameQueryData(entry.asked.source.definition, read.asked.source.definition))
            return yield* Effect.die(contractMismatch(read.key))
          return { ...target, started: entry.fiber }
        }
      }
      const existing = destination?.key === read.key ? destination : launched.find(({ key }) => key === read.key)
      if (existing) return { ...target, started: existing.fiber }
      if (
        Option.isNone(into.afterAction) &&
        (Option.isSome(reserved(read, into.initialReads)) ||
          Option.isSome(onceHeld(read)) ||
          (delivers && Option.isSome(store.peek(read.key))))
      )
        return target
      const force =
        Option.isSome(into.afterAction) || (!delivers && Option.exists(store.peek(read.key), (held) => held.stale))
      const job = readResource(name, read, force, true)
      const load = Option.match(into.afterAction, {
        onNone: () => job,
        onSome: (shared) => shared.read(job),
      })
      // On the client join in-flight work before the screen commits.
      // The server registers its pending stream entry before the job runs.
      const started = yield* Effect.forkIn(
        Effect.tap(load, () => into.received(read.key)),
        scope,
        { startImmediately: delivers },
      )
      if (Option.isSome(server)) server.value.onResourceStarted(read.key, read.asked, started)
      launched.push({ key: read.key, fiber: started })
      return { ...target, started }
    }, registration.withPermits(1))
    into.prepared.set(at, yield* prepare(at, url, data, into.keys, start))
  })

  return ResourceStart.of({ startResources })
})

/** A destination's resources, started before its navigation commits. */
export class ResourceStart
  extends /*#__PURE__*/ Context.Service<ResourceStart, ResourceStarts>()("adeptus/router/ResourceStart") {}

export const piece = /*#__PURE__*/ Wiring.piece(ResourceStart, make())
