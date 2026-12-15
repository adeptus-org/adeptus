import { Context, Effect, Fiber, Option, Scope } from "effect"
import type { DataKey } from "../../Ids"
import { fromPorts } from "../../store/Store"
import type { CacheRead } from "../../store/Store"
import { EngineConfig } from "../Config"
import type { Found, LoadErrorData } from "../screen/State"
import type { RefreshRead } from "./RefreshReads"
import { prepareResources, type ResourcePlan } from "./ResourcePlan"
import type { ResourceRead } from "./ResourceReads"
import { ResourceReading } from "./ResourceReads"
import { ResourceSources } from "./ResourceSources"
import * as Wiring from "../../effect/Wiring"

// A destination's resources, started as soon as its data is here: before its
// navigation commits, beside whatever else the commit waits for.

/** The loads of a navigation's resources started before it commits, by key. */
export interface Started {
  readonly prepared: Map<Found, ResourcePlan>
  /** Shared forced reads of a form's destination, including deferred resources. */
  readonly afterAction: Option.Option<RefreshRead>
  /** The document's initial readers share even a fallback that the cache cannot keep. */
  readonly initialReads: Option.Option<RefreshRead>
  readonly loads: Map<DataKey, Fiber.Fiber<CacheRead, LoadErrorData>>
  readonly revalidations: ReadonlyMap<DataKey, RefreshRead>
  readonly keys: Set<string>
  readonly received: (key: string) => Effect.Effect<void>
  /** What the history entry kept of its resources, by key: drawn, stale, until they load. */
  readonly kept: ReadonlyMap<string, unknown>
}

/** A destination's resources, started before its navigation commits. */
export interface ResourceStarts {
  /** A route's resources, started as soon as its data is here: beside whatever else
   * the commit waits for (a slow layout), not after it. Only into the store: the screen
   * it commits reads them there, joining a load under way, and one the navigation never
   * commits stays there for whoever reads it next; one that may not be kept
   * (`no-store`) is handed to that screen only. Not for what the store holds or what a
   * server's render reserved; on a server, only what it may ship. */
  readonly startResources: (at: Found, url: URL, data: unknown, into: Started) => Effect.Effect<void>
}

export const make = /*#__PURE__*/ Effect.fnUntraced(function* () {
  const store = yield* fromPorts
  const scope = yield* Scope.Scope
  const { server } = yield* EngineConfig
  const delivers = Option.isNone(server)
  const { retainedRead } = yield* ResourceReading
  const { readResource, reserved, onceHeld } = yield* ResourceSources

  const startResources = (at: Found, url: URL, data: unknown, into: Started) => {
    /** Whether the resource needs no load of its own now: it cannot be read, one is
     * under way, or (outside a form's forced reads) something answers it already. */
    const answered = (read: ResourceRead) =>
      Option.isSome(read.keyError) ||
      into.loads.has(read.key) ||
      (Option.isNone(into.afterAction) &&
        (Option.isSome(reserved(read, into.initialReads)) ||
          Option.isSome(onceHeld(read)) ||
          (delivers && Option.isSome(store.peek(read.key)))))
    const start = (name: string, read: ResourceRead) =>
      Effect.when(
        Effect.gen(function* () {
          const force =
            Option.isSome(into.afterAction) || (!delivers && Option.exists(store.peek(read.key), (held) => held.stale))
          const job = readResource(name, read, force, true)
          const load = Option.match(into.afterAction, {
            onNone: () => job,
            onSome: (shared) => shared.read(read.key, job),
          })
          const fiber = yield* Effect.forkIn(
            Effect.tap(load, () => into.received(read.key)),
            scope,
          )
          into.loads.set(read.key, fiber)
          if (Option.isSome(server)) server.value.onResourceStarted(read.key, fiber)
        }),
        Effect.succeed(!answered(read)),
      )
    const prepareEarly = prepareResources(delivers, (found, url, name, query, keys) =>
      Effect.tap(retainedRead(found, url, name, query, keys), (read) => start(name, read)),
    )
    return Effect.map(prepareEarly(at, url, data, into.keys), (plan) => {
      into.prepared.set(at, plan)
    })
  }

  return ResourceStart.of({ startResources })
})

/** A destination's resources, started before its navigation commits. */
export class ResourceStart
  extends /*#__PURE__*/ Context.Service<ResourceStart, ResourceStarts>()("adeptus/router/ResourceStart") {}

export const piece = /*#__PURE__*/ Wiring.piece(ResourceStart, make())
