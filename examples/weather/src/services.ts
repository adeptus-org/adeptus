import { Context, Effect, Layer, SubscriptionRef } from "effect"
import {
  Accordion,
  Dialog,
  SegmentedControl,
  Slider,
  Switch,
  Tabs,
  Tooltip,
  type AccordionHandle,
  type DialogHandle,
  type SegmentedControlHandle,
  type SliderHandle,
  type SwitchHandle,
  type TabsHandle,
  type TooltipHandle,
} from "effect-router-ui"
import type { Atmosphere, TempUnit } from "./domain"

export interface WeatherPrefsShape {
  readonly unit: SubscriptionRef.SubscriptionRef<TempUnit>
  readonly cinema: SubscriptionRef.SubscriptionRef<boolean>
  readonly unitControl: SegmentedControlHandle
  readonly cinemaSwitch: SwitchHandle
  readonly cityDialog: DialogHandle
  readonly closeDialog: () => void
}

export class WeatherPrefs extends Context.Service<WeatherPrefs, WeatherPrefsShape>()("weather/WeatherPrefs") {
  static readonly layer = Layer.effect(
    WeatherPrefs,
    Effect.gen(function*() {
      const unit = yield* SubscriptionRef.make<TempUnit>("C")
      const cinema = yield* SubscriptionRef.make<boolean>(true)

      const unitControl = yield* SegmentedControl.make<TempUnit>({
        defaultValue: "C",
        onValueChange: (next) => {
          if (next === "C" || next === "F") {
            Effect.runSync(SubscriptionRef.set(unit, next))
          }
        },
      })

      const cinemaSwitch = yield* Switch.make({
        defaultChecked: true,
        onCheckedChange: (checked) => {
          Effect.runSync(SubscriptionRef.set(cinema, checked))
        },
      })

      const cityDialog = yield* Dialog.make({ defaultOpen: false })

      return {
        unit,
        cinema,
        unitControl,
        cinemaSwitch,
        cityDialog,
        closeDialog: () => {
          cityDialog.instance.api.setOpen(false)
        },
      }
    }),
  )
}

export type AtmosphereOverride = "auto" | Atmosphere

export interface CityStudioUiShape {
  readonly selectedHour: SubscriptionRef.SubscriptionRef<number>
  readonly setHour: (hour: number) => void
  readonly atmosphereOverride: SubscriptionRef.SubscriptionRef<AtmosphereOverride>
  readonly atmosphereControl: SegmentedControlHandle
  readonly tabs: TabsHandle
  readonly scrubber: SliderHandle
  readonly accordion: AccordionHandle
  readonly aqiTooltip: TooltipHandle
  readonly uvTooltip: TooltipHandle
  readonly windTooltip: TooltipHandle
}

export class CityStudioUi extends Context.Service<CityStudioUi, CityStudioUiShape>()("weather/CityStudioUi") {
  static readonly layer = Layer.effect(
    CityStudioUi,
    Effect.gen(function*() {
      const selectedHour = yield* SubscriptionRef.make<number>(0)
      const atmosphereOverride = yield* SubscriptionRef.make<AtmosphereOverride>("auto")

      const atmosphereControl = yield* SegmentedControl.make<AtmosphereOverride>({
        defaultValue: "auto",
        onValueChange: (next) => {
          if (
            next === "auto" ||
            next === "clear-day" ||
            next === "clear-night" ||
            next === "rain" ||
            next === "snow" ||
            next === "storm" ||
            next === "fog"
          ) {
            Effect.runSync(SubscriptionRef.set(atmosphereOverride, next))
          }
        },
      })

      const tabsHandle = yield* Tabs.make({ defaultValue: "hourly", loop: true })

      const scrubber = yield* Slider.make({
        min: 0,
        max: 23,
        step: 1,
        defaultValue: 0,
        onValueChange: (value) => {
          const hour = Array.isArray(value) ? (value[0] ?? 0) : value
          Effect.runSync(SubscriptionRef.set(selectedHour, Math.max(0, Math.min(23, Math.round(hour)))))
        },
      })

      const accordionHandle = yield* Accordion.make({ defaultValue: ["day-0"] })

      const aqiTooltip = yield* Tooltip.make({ delay: 120, closeDelay: 80 })
      const uvTooltip = yield* Tooltip.make({ delay: 120, closeDelay: 80 })
      const windTooltip = yield* Tooltip.make({ delay: 120, closeDelay: 80 })

      const setHour = (hour: number) => {
        const clamped = Math.max(0, Math.min(23, Math.round(hour)))
        scrubber.instance.api.setValue(clamped)
        Effect.runSync(SubscriptionRef.set(selectedHour, clamped))
      }

      return {
        selectedHour,
        setHour,
        atmosphereOverride,
        atmosphereControl,
        tabs: tabsHandle,
        scrubber,
        accordion: accordionHandle,
        aqiTooltip,
        uvTooltip,
        windTooltip,
      }
    }),
  )
}
