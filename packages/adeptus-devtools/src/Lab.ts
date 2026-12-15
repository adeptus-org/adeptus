import { Context, Effect, Layer, Match, SubscriptionRef } from "effect"
import type { Inspector } from "@adeptus/core"
import type { BridgeCommand } from "./BridgeProtocol"
import { DevtoolsStore } from "./Store"

/**
 * A network the lab imitates for the inspected tab's loaders: none, fast or slow 3G,
 * or offline.
 *
 * @since 0.2.0
 * @category DevTools
 */
export type NetworkProfile = "off" | "fast-3g" | "slow-3g" | "offline"

const networkRules: Record<Exclude<NetworkProfile, "off">, Pick<Inspector.ChaosRule, "delayMillis" | "fail">> = {
  "fast-3g": { delayMillis: 150 },
  "slow-3g": { delayMillis: 800 },
  offline: { fail: "Offline (DevTools network profile)" },
}

const profileId = "profile-network"

/** The network profile a router snapshot's chaos rules amount to. */
export const profileOf = (snapshot: Inspector.RouterInspectionSnapshot): NetworkProfile => {
  const rule = snapshot.rules.find(
    (r) => r.id === profileId && r.enabled !== false && r.target === "loader" && r.match === "*",
  )
  return Match.value(rule).pipe(
    Match.when(
      (rule) => rule?.fail !== undefined,
      (): NetworkProfile => "offline",
    ),
    Match.when({ delayMillis: 150 }, (): NetworkProfile => "fast-3g"),
    Match.when({ delayMillis: 800 }, (): NetworkProfile => "slow-3g"),
    Match.orElse((): NetworkProfile => "off"),
  )
}

/**
 * The lab: how the inspected tab's loaders are slowed down or cut off.
 *
 * @since 0.2.0
 * @category DevTools
 */
export interface LabShape {
  readonly networkProfile: SubscriptionRef.SubscriptionRef<NetworkProfile>
  /** Asks the tab for a profile's chaos rule. */
  readonly setNetworkProfile: (profile: NetworkProfile) => Effect.Effect<void>
  /** Takes the profile the tab's rules show, which another panel or an agent may have set. */
  readonly observe: (snapshot: Inspector.RouterInspectionSnapshot) => Effect.Effect<void>
}

const make = Effect.gen(function* () {
  const { controls } = yield* DevtoolsStore
  const networkProfile = yield* SubscriptionRef.make<NetworkProfile>("off")

  const setNetworkProfile = Effect.fnUntraced(function* (profile: NetworkProfile) {
    yield* SubscriptionRef.set(networkProfile, profile)
    controls.command(
      Match.value(profile).pipe(
        Match.when("off", (): BridgeCommand => ({ _tag: "RemoveChaosRule", id: profileId })),
        Match.orElse((active): BridgeCommand => ({
          _tag: "SetChaosRule",
          rule: { id: profileId, target: "loader", match: "*", enabled: true, ...networkRules[active] },
        })),
      ),
    )
  })

  const observe = Effect.fnUntraced(function* (snapshot: Inspector.RouterInspectionSnapshot) {
    const profile = profileOf(snapshot)
    if ((yield* SubscriptionRef.get(networkProfile)) !== profile) yield* SubscriptionRef.set(networkProfile, profile)
  })

  return Lab.of({ networkProfile, setNetworkProfile, observe })
})

/**
 * The lab of a panel as a service.
 *
 * @since 0.2.0
 * @category DevTools
 */
export class Lab extends Context.Service<Lab, LabShape>()("adeptus-devtools/Lab") {
  static readonly layer: Layer.Layer<Lab, never, DevtoolsStore> = Layer.effect(Lab, make)
}
