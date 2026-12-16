import { Effect, Option, Ref } from "effect"
import type { Context, Scope } from "effect"
import { Cache } from "../cache/CachePort"
import * as Json from "../journal/Json"
import { flatten } from "../route/Nodes"
import { PendingChanges, type Overlay } from "../router/actions/PendingChanges"
import { EngineConfig } from "../router/Config"
import { pageOf } from "../router/screen/Parts"
import { ScreenState } from "../router/screen/Screens"
import { layoutsOf, type Found, type Part, type State } from "../router/screen/State"
import { Owners } from "../router/session/Owners"
import { RouterChaos } from "./Chaos"
import { record } from "./Frames"
import { RouterInspector } from "./Inspector"
import type {
  OptimisticOverlayInfo,
  OriginInfo,
  RouteLevelInfo,
  RouterHandle,
  RouterInspectionSnapshot,
} from "./Inspector"

type Controls = Pick<RouterHandle, "back" | "forward" | "reload"> & {
  readonly navigate: (href: string) => Effect.Effect<unknown, unknown>
}
interface Inspection {
  readonly stateAt: (seq: number) => Option.Option<State>
  readonly attach: (controls: Controls) => Effect.Effect<void, never, Scope.Scope>
}

const disabled: Inspection = { stateAt: Option.none, attach: () => Effect.void }

/** The inspection a router gets: the inspector's own, when one watches with it. The
 * router keeps its public stateAt operation even without one: no observer, history
 * buffer, or handle is installed then. */
export const make = (servicesFor: (at: Found) => Context.Context<never>) =>
  Effect.flatMap(RouterInspector, (inspector) =>
    inspector.enabled && inspector.inspection !== undefined
      ? inspector.inspection(servicesFor)
      : Effect.succeed(disabled),
  )

const serviceKeysOf = (ctx: Context.Context<never>) =>
  Array.from(ctx.mapUnsafe.keys())
    .filter((key) => typeof key === "string" && !key.startsWith("effect/") && !key.startsWith("adeptus/"))
    .sort()

const describeOverlay = ([key, overlay]: readonly [string, Overlay]): OptimisticOverlayInfo => {
  const base = Option.getOrUndefined(Json.encode(Option.none(), overlay.base))
  const shown = Option.getOrUndefined(Json.encode(Option.none(), overlay.shown))
  return {
    key,
    epoch: overlay.epoch,
    depth: overlay.changes.length,
    runs: overlay.changes.map(({ id, kept }) => ({ id, kept })),
    ...(base !== undefined ? { base } : {}),
    ...(shown !== undefined ? { shown } : {}),
  }
}

const describeOrigin = (origin: NonNullable<State["origin"]>): OriginInfo => ({
  id: origin.id,
  phase: origin.phase,
  href: origin.href,
  key: origin.key,
  error: origin.error === null ? null : { _tag: origin.error._tag, message: origin.error.message },
})

/** A live snapshot reads the current screen independently of recorded history.
 * Overlay serialization and cache inspection only run on demand. */
const snapshot = /*#__PURE__*/ Effect.fnUntraced(function* (servicesFor: (at: Found) => Context.Context<never>) {
  const { now } = yield* ScreenState
  const { liveOwner } = yield* Owners
  const { routes } = yield* EngineConfig
  const { state } = yield* PendingChanges
  const cache = yield* Cache
  const chaos = yield* RouterChaos
  const level = (part: Part, kind: RouteLevelInfo["kind"]): RouteLevelInfo => {
    const owner = liveOwner(part)
    return {
      routeId: part.routeId,
      kind,
      key: part.key,
      guarded: Option.exists(owner, ({ found }) => Option.isSome(found.route.guard)),
      scoped: Option.exists(owner, ({ found }) => Option.isSome(found.route.provides)),
      serviceKeys: Option.match(owner, { onNone: () => [], onSome: ({ found }) => serviceKeysOf(servicesFor(found)) }),
    }
  }
  return Effect.gen(function* (): Effect.fn.Return<RouterInspectionSnapshot> {
    const router = now()
    const current = router.screen
    const levels = [
      ...layoutsOf(current).map((layout) => level(layout, "layout")),
      ...Option.toArray(pageOf(current)).map((page) => level(page, "page")),
    ]
    return {
      href: current.href,
      screen: current._tag,
      pending:
        router.pending === null ? null : { id: router.pending.id, href: router.pending.href, key: router.pending.key },
      origin: router.origin === null ? null : describeOrigin(router.origin),
      levels,
      routes: flatten(routes).map(({ id, path }) => ({ id, path })),
      cache: [...(yield* cache.inspect ?? Effect.succeed([]))],
      optimistic: Array.from(yield* Ref.get(state.overlays), describeOverlay),
      held: [...(yield* chaos.held)],
      rules: [...(yield* chaos.rules)],
    }
  })
})

/** What a router hands an inspector: its recorded states, and the handle a tool asks
 * it through. The implementation travels with the devtools layer
 * (`RouterInspector.inspection`), so an app built without one leaves it out.
 *
 * @since 0.2.0
 * @category Inspection
 */
export const inspection = /*#__PURE__*/ Effect.fnUntraced(function* (
  servicesFor: (at: Found) => Context.Context<never>,
) {
  const inspector = yield* RouterInspector
  const { stateAt, diffAt } = yield* record
  const inspect = yield* snapshot(servicesFor)
  const cache = yield* Cache
  const chaos = yield* RouterChaos
  return {
    stateAt,
    attach: (controls) =>
      inspector.attach({
        invalidate: (keys) => Effect.asVoid(cache.expire(keys)),
        navigate: (href) => Effect.ignore(controls.navigate(href)),
        back: controls.back,
        forward: controls.forward,
        reload: controls.reload,
        inspect,
        diffAt,
        chaos,
        simulateInvalidate: (keys) => cache.dependentsOf?.(keys) ?? Effect.succeed([...keys]),
      }),
  } satisfies Inspection
})
