import { Array as Arr, Effect, Option } from "effect"
import type { ServerPayload } from "../../core/ServerPayload"
import * as Store from "../../core/store/Store"
import { unlessInterrupted } from "../Request"
import * as Scripts from "./DocumentScripts"
import { prepareLate, type Pending } from "./LateRead"
import { disclosedKeys } from "./PayloadDependencies"
import type { RouteRegion } from "./RenderScreen"

/** Bind a render's regions to their own readers. A failed region can be
 * redrawn by the browser without losing the answer or its sibling patches. */
export const lateChunks = (
  payload: Pick<ServerPayload, "render" | "identity" | "entries" | "pending">,
  pending: ReadonlyArray<Pending>,
  regions: ReadonlyArray<RouteRegion>,
  store: Store.StoreShape,
  nonce?: string,
) => {
  const scripts = Scripts.late(payload.render, payload.identity, nonce)
  const disclosed = disclosedKeys(payload)
  const targets = ({ bindings }: Pending) =>
    Arr.getSomes(
      regions.map((region) =>
        Option.map(
          Arr.findFirst(bindings, (binding) => binding.routeId === region.routeId && binding.name === region.name),
          ({ query }) => ({ query, region }),
        ),
      ),
    )
  const prepare = Effect.fnUntraced(
    function* (one: Pending) {
      const { serverMillis, result } = yield* prepareLate(one, disclosed)
      const patches = yield* Option.match(result.state, {
        onNone: () => Effect.succeed(""),
        onSome: (state) =>
          Effect.forEach(targets(one), ({ query, region }) =>
            Effect.gen(function* () {
              const value = yield* state(region.routeId, query)
              const html = yield* region.html(value)
              return scripts.patch(region.id, value._tag, html)
            }).pipe(
              Effect.catchCause(
                unlessInterrupted((cause) =>
                  Effect.as(Effect.logWarning("A streamed region could not be drawn; the client draws it.", cause), ""),
                ),
              ),
            ),
          ).pipe(Effect.map((parts) => parts.join(""))),
      })
      return (now: number) => patches + scripts.take(result.entry(now), serverMillis)
    },
    Store.provide(store),
    Effect.tapCause(unlessInterrupted((cause) => Effect.logWarning("A streamed query could not be shipped.", cause))),
  )
  return pending.map((one) => prepare(one))
}
