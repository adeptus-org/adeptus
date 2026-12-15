import { Context, Effect, Layer, Schema, SubscriptionRef } from "effect"
import { Atmosphere, type TempUnit } from "./domain"

export class WeatherPrefs extends Context.Service<
  WeatherPrefs,
  {
    readonly unit: SubscriptionRef.SubscriptionRef<TempUnit>
    readonly cinema: SubscriptionRef.SubscriptionRef<boolean>
  }
>()("weather/WeatherPrefs") {
  static readonly layer = Layer.effect(
    WeatherPrefs,
    Effect.all({
      unit: SubscriptionRef.make<TempUnit>("C"),
      cinema: SubscriptionRef.make(true),
    }),
  )
}

export const AtmosphereOverride = Schema.Union([Schema.Literal("auto"), Atmosphere])
export type AtmosphereOverride = typeof AtmosphereOverride.Type

export class CityStudio extends Context.Service<
  CityStudio,
  {
    readonly selectedHour: SubscriptionRef.SubscriptionRef<number>
    readonly setHour: (hour: number) => Effect.Effect<void>
    readonly atmosphereOverride: SubscriptionRef.SubscriptionRef<AtmosphereOverride>
  }
>()("weather/CityStudio") {
  static readonly layer = Layer.effect(
    CityStudio,
    Effect.gen(function* () {
      const selectedHour = yield* SubscriptionRef.make(0)
      return {
        selectedHour,
        setHour: (hour: number) => SubscriptionRef.set(selectedHour, Math.max(0, Math.min(23, Math.round(hour)))),
        atmosphereOverride: yield* SubscriptionRef.make<AtmosphereOverride>("auto"),
      }
    }),
  )
}
