import { Context, Effect, FiberSet, Layer, Option, SubscriptionRef } from "effect"
import { Accordion, Dialog, SegmentedControl, Slider, Switch, Tabs, Tooltip } from "@adeptus/ui"
import type { CitySlug, ForecastTab, TempUnit } from "./domain"
import { CityStudio, WeatherPrefs, type AtmosphereOverride } from "./services"

// The shell owns preferences. Each city owns its studio across tab changes.
// Both share the same refs as their controls.
const select = <A extends string>(ref: SubscriptionRef.SubscriptionRef<A>) => (next: A | null) =>
  Option.match(Option.fromNullOr(next), {
    onNone: () => undefined,
    onSome: value => Effect.runSync(SubscriptionRef.set(ref, value)),
  })

const makeShellControls = Effect.gen(function*() {
  const prefs = yield* WeatherPrefs
  const unitControl = yield* SegmentedControl.make<TempUnit>({
    id: "weather-unit",
    value: yield* SubscriptionRef.get(prefs.unit),
    onValueChange: select(prefs.unit),
  })
  const cinemaSwitch = yield* Switch.make({
    id: "weather-cinema",
    checked: yield* SubscriptionRef.get(prefs.cinema),
    onCheckedChange: checked => Effect.runSync(SubscriptionRef.set(prefs.cinema, checked)),
  })
  const cityDialog = yield* Dialog.make({ id: "weather-cities", defaultOpen: false })
  return {
    unitControl,
    cinemaSwitch,
    cityDialog,
    closeDialog: () => { cityDialog.instance.api.setOpen(false) },
  }
})

export class ShellControls extends Context.Service<ShellControls, Effect.Success<typeof makeShellControls>>()("weather/ShellControls") {
  static readonly layer = Layer.effect(ShellControls, makeShellControls).pipe(Layer.provideMerge(WeatherPrefs.layer))
}

const makeCityControls = Effect.fnUntraced(function*(slug: CitySlug) {
  const studio = yield* CityStudio
  const atmosphereControl = yield* SegmentedControl.make<AtmosphereOverride>({
    id: `weather-${slug}-atmosphere`,
    value: yield* SubscriptionRef.get(studio.atmosphereOverride),
    onValueChange: select(studio.atmosphereOverride),
  })
  const scrubber = yield* Slider.make<number>({
    id: `weather-${slug}-hour`,
    min: 0,
    max: 23,
    step: 1,
    value: yield* SubscriptionRef.get(studio.selectedHour),
    onValueChange: hour => Effect.runSync(studio.setHour(hour)),
  })

  // Tab activation may come from a keyboard event. Keep the resulting navigation
  // in this page's scope just like a click on a route link.
  const runNavigation = yield* FiberSet.makeRuntime<never, void, never>()
  return {
    atmosphereControl,
    scrubber,
    runNavigation,
    tabs: yield* Tabs.make<ForecastTab>({ id: `weather-${slug}-forecast`, value: "hourly", loop: true }),
    accordion: yield* Accordion.make({ id: `weather-${slug}-days`, defaultValue: ["day-0"] }),
    aqiTooltip: yield* Tooltip.make({ id: `weather-${slug}-aqi`, delay: 120 }),
    uvTooltip: yield* Tooltip.make({ id: `weather-${slug}-uv`, delay: 120 }),
    windTooltip: yield* Tooltip.make({ id: `weather-${slug}-wind`, delay: 120 }),
  }
})

export class CityControls extends Context.Service<CityControls, Effect.Success<ReturnType<typeof makeCityControls>>>()("weather/CityControls") {
  static layer(slug: CitySlug) {
    return Layer.effect(CityControls, makeCityControls(slug)).pipe(Layer.provideMerge(CityStudio.layer))
  }
}
