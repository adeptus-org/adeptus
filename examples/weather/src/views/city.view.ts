import { Accordion, SegmentedControl, Slider, Tabs, Tooltip, type TooltipHandle } from "@adeptus/ui"
import type { Child } from "@adeptus/core/renderer/template"
import { Effect, Option } from "effect"
import { Navigator, Page } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"
import { atmosphereCanvasRef } from "../canvas/atmosphere"
import { tempCurveRef } from "../canvas/curve"
import {
  convertTemp,
  describeWeather,
  formatTemp,
  formatWind,
  type AirQuality,
  type Atmosphere,
  type CityWeather,
  type DailyPoint,
  type ForecastTab,
  type HourlyPoint,
} from "../domain"
import { city, overview } from "../routes"
import { CityControls } from "../controls"
import { CityStudio, WeatherPrefs, type AtmosphereOverride } from "../services"
import { weatherGlyph } from "./icons"

const ATMOSPHERE_OPTIONS: ReadonlyArray<{ readonly value: AtmosphereOverride; readonly label: string }> = [
  { value: "auto", label: "Auto" },
  { value: "snow", label: "Snow" },
  { value: "rain", label: "Rain" },
  { value: "storm", label: "Storm" },
  { value: "clear-day", label: "Sun" },
  { value: "clear-night", label: "Night" },
  { value: "fog", label: "Fog" },
  { value: "cloudy", label: "Clouds" },
]

const atmosphereLabel = (mode: Atmosphere): string => {
  switch (mode) {
    case "snow":
      return "Snowfall"
    case "rain":
      return "Raining"
    case "storm":
      return "Thunderstorm"
    case "clear-day":
      return "Clear skies"
    case "clear-night":
      return "Starry night"
    case "fog":
      return "Dense fog"
    case "cloudy":
      return "Overcast"
  }
}

const AtmosphereSimulatorBar = Page.component(
  {
    name: "AtmosphereSimulatorBar",
    uses: { studio: CityStudio, controls: CityControls },
    follows: ({ studio }) => ({ override: studio.atmosphereOverride }),
  },
  (_props: {}, { controls: { atmosphereControl } }, ui, { override }) =>
    atmosphereControl.render({ value: override }, () =>
      SegmentedControl.Root(
        ui,
        atmosphereControl,
        { attrs: { class: "sim-control", "aria-label": "Weather simulator" } },
        SegmentedControl.Indicator(ui, atmosphereControl, { attrs: { class: "sim-indicator" } }),
        ...ATMOSPHERE_OPTIONS.map((opt) =>
          SegmentedControl.Item(
            ui,
            atmosphereControl,
            { slotProps: { value: opt.value }, attrs: { class: "sim-item" } },
            opt.label,
          ),
        ),
      ),
    ),
)

const AtmosphericStage = Page.component(
  {
    name: "AtmosphericStage",
    state: () => ({
      now: Button.local({ id: "weather-back-to-now" }),
      refresh: Button.local({ id: "weather-refresh", type: "submit" }),
    }),
    uses: { studio: CityStudio, prefs: WeatherPrefs },
    follows: ({ studio, prefs }) => ({
      hour: studio.selectedHour,
      override: studio.atmosphereOverride,
      unit: prefs.unit,
      cinema: prefs.cinema,
    }),
  },
  (
    props: {
      readonly weather: CityWeather
      readonly homeHref: string
    },
    { studio },
    ui,
    { hour, override, unit, cinema },
  ) => {
    const point: HourlyPoint = props.weather.hourly[hour] ?? props.weather.current
    const desc = describeWeather(point.code, point.isDay)
    const activeAtmosphere: Atmosphere = override === "auto" ? desc.atmosphere : override
    const displayCondition = override === "auto" ? desc.label : atmosphereLabel(override)
    const isNow = hour === 0
    const { now, refresh } = ui.state.value

    return ui.el(
      "div",
      { class: "stage-wrapper", "data-atmosphere": activeAtmosphere },
      ui.el("canvas", {
        class: "viewport-canvas",
        "aria-hidden": "true",
        ref: atmosphereCanvasRef({
          atmosphere: activeAtmosphere,
          windKmh: point.windKmh,
          active: cinema,
        }),
      }),
      ui.el(
        "section",
        { class: "hero-stage", "data-atmosphere": activeAtmosphere },
        ui.el(
          "div",
          { class: "hero-top-row" },
          ui.el(
            "a",
            {
              href: props.homeHref,
              class: "back-link",
              "data-router-link": "back-overview",
            },
            ui.el("span", { class: "back-link-dot", "aria-hidden": "true" }),
            "← Global radar",
          ),
          ui.el(
            "div",
            { class: "hero-actions" },
            ui.when(!isNow, () =>
              now.render({}, () =>
                Button.Root(
                  ui,
                  now,
                  { attrs: { class: "ghost-pill", on: { click: () => studio.setHour(0) } } },
                  "Back to now",
                ),
              ),
            ),
            ui.el(
              "form",
              { method: "post", class: "refresh-form" },
              ui.el("input", { type: "hidden", name: "intent", value: "refresh" }),
              refresh.render({}, () => Button.Root(ui, refresh, { attrs: { class: "ghost-pill" } }, "Refresh")),
            ),
          ),
        ),
        ui.el(
          "div",
          { class: "hero-main" },
          ui.el(
            "div",
            { class: "hero-identity" },
            ui.el(
              "div",
              { class: "hero-badges" },
              ui.el(
                "span",
                { class: "time-chip" },
                isNow ? `Now · ${props.weather.updatedAt}` : `Forecast · ${point.label}`,
              ),
              ui.el("span", { class: "source-chip" }, props.weather.source === "live" ? "Live" : "Offline demo"),
            ),
            ui.el("h1", { class: "hero-city", tabindex: -1, "data-router-focus": "" }, props.weather.name),
            ui.el("p", { class: "hero-region" }, `${props.weather.country} · ${props.weather.region}`),
            ui.el("p", { class: "hero-tagline" }, props.weather.tagline),
          ),
          ui.el(
            "div",
            { class: "hero-reading" },
            ui.el(
              "div",
              { class: "hero-temp-line" },
              weatherGlyph(ui, activeAtmosphere, "lg"),
              ui.el("div", { class: "hero-temp" }, formatTemp(point.tempC, unit)),
            ),
            ui.el("div", { class: "hero-condition" }, displayCondition),
            ui.el("div", { class: "hero-feels" }, `Feels like ${formatTemp(point.apparentC, unit)}`),
          ),
        ),
        ui.el(
          "div",
          { class: "hero-sim-row" },
          ui.el("span", { class: "sim-caption" }, "Atmosphere engine"),
          AtmosphereSimulatorBar(ui, {}),
        ),
        ui.el(
          "div",
          { class: "hero-metrics" },
          ui.el(
            "div",
            { class: "metric-pill" },
            ui.el("span", { class: "metric-label" }, "Precipitation"),
            ui.el("strong", {}, `${Math.round(point.precipProb)}%`),
          ),
          ui.el(
            "div",
            { class: "metric-pill" },
            ui.el("span", { class: "metric-label" }, "Wind"),
            ui.el("strong", {}, formatWind(point.windKmh, unit)),
          ),
          ui.el(
            "div",
            { class: "metric-pill" },
            ui.el("span", { class: "metric-label" }, "Humidity"),
            ui.el("strong", {}, `${Math.round(point.humidity)}%`),
          ),
          ui.el(
            "div",
            { class: "metric-pill" },
            ui.el("span", { class: "metric-label" }, "UV index"),
            ui.el("strong", {}, String(point.uvIndex)),
          ),
        ),
      ),
    )
  },
)

/** The hours the scrubber's shortcuts jump to. */
const TICK_HOURS = [0, 6, 12, 18, 23] as const

const HourScrubber = Page.component(
  {
    name: "HourScrubber",
    state: () => ({ ticks: TICK_HOURS.map((idx) => Button.local({ id: `weather-hour-tick-${idx}` })) }),
    uses: { studio: CityStudio, controls: CityControls, prefs: WeatherPrefs },
    follows: ({ studio, prefs }) => ({ hour: studio.selectedHour, unit: prefs.unit }),
  },
  (props: { readonly hourly: ReadonlyArray<HourlyPoint> }, { studio, controls: { scrubber } }, ui, { hour, unit }) => {
    const active = props.hourly[hour] ?? props.hourly[0]
    const temps = props.hourly.map((h) => convertTemp(h.tempC, unit))
    const { ticks } = ui.state.value

    return ui.el(
      "section",
      { class: "scrubber-card" },
      ui.el(
        "div",
        { class: "scrubber-head" },
        ui.el(
          "div",
          {},
          ui.el("h2", { class: "scrubber-title" }, "24-hour timeline"),
          ui.el("p", { class: "scrubber-sub" }, "Drag the slider or use the ← and → keys to move through the day."),
        ),
        ui.el(
          "div",
          { class: "scrubber-readout" },
          ui.el("span", { class: "readout-time" }, active ? active.label : "Now"),
          ui.el("strong", { class: "readout-temp" }, active ? formatTemp(active.tempC, unit) : ""),
        ),
      ),
      ui.el("canvas", {
        class: "curve-canvas",
        "aria-hidden": "true",
        ref: tempCurveRef({ temps, activeIndex: hour }),
      }),
      scrubber.render({ value: hour }, () =>
        Slider.Root(
          ui,
          scrubber,
          { attrs: { class: "ui-slider" } },
          Slider.Control(
            ui,
            scrubber,
            { attrs: { class: "ui-slider-control" } },
            Slider.Track(
              ui,
              scrubber,
              { attrs: { class: "ui-slider-track" } },
              Slider.Indicator(ui, scrubber, { attrs: { class: "ui-slider-indicator" } }),
              Slider.Thumb(ui, scrubber, {
                ariaLabel: "Select forecast hour",
                attrs: { class: "ui-slider-thumb" },
              }),
            ),
          ),
        ),
      ),
      ui.el(
        "div",
        { class: "scrubber-ticks" },
        ...TICK_HOURS.map((idx, at) => {
          const item = props.hourly[idx]
          const tick = ticks[at]
          return tick.render({}, () =>
            Button.Root(
              ui,
              tick,
              {
                attrs: {
                  class: idx === hour ? "tick-btn is-active" : "tick-btn",
                  on: { click: () => studio.setHour(idx) },
                },
              },
              item ? item.label : `+${idx}h`,
            ),
          )
        }),
      ),
    )
  },
)

/** The hours of a day, as the hourly forecast and the scrubber count them. */
const HOURS = 24

const HourlyTimeline = Page.component(
  {
    name: "HourlyTimeline",
    state: () => ({ tiles: Array.from({ length: HOURS }, (_, hour) => Button.local({ id: `weather-hour-${hour}` })) }),
    uses: { studio: CityStudio, prefs: WeatherPrefs },
    follows: ({ studio, prefs }) => ({ hour: studio.selectedHour, unit: prefs.unit }),
  },
  (props: { readonly hourly: ReadonlyArray<HourlyPoint> }, { studio }, ui, { hour, unit }) => {
    const temps = props.hourly.map((h) => h.tempC)
    const min = Math.min(...temps)
    const max = Math.max(...temps)
    const span = Math.max(1, max - min)
    const { tiles } = ui.state.value

    return ui.el(
      "div",
      { class: "hourly-strip" },
      ...props.hourly.slice(0, HOURS).map((point, at) => {
        const desc = describeWeather(point.code, point.isDay)
        const pct = Math.round(((point.tempC - min) / span) * 100)
        const selected = point.hourIndex === hour
        const tile = tiles[at]
        return tile.render({}, () =>
          Button.Root(
            ui,
            tile,
            {
              attrs: {
                class: selected ? "hour-tile is-selected" : "hour-tile",
                on: { click: () => studio.setHour(point.hourIndex) },
              },
            },
            ui.el("span", { class: "hour-label" }, point.label),
            weatherGlyph(ui, desc.atmosphere, "sm"),
            ui.el(
              "div",
              { class: "hour-bar-track", "aria-hidden": "true" },
              ui.el("div", { class: "hour-bar-fill", style: `height: ${Math.max(18, pct)}%` }),
            ),
            ui.el("strong", { class: "hour-temp" }, formatTemp(point.tempC, unit)),
            ui.el("small", { class: "hour-rain" }, `${Math.round(point.precipProb)}%`),
          ),
        )
      }),
    )
  },
)

const DailyAccordion = Page.component(
  {
    name: "DailyAccordion",
    uses: { controls: CityControls, prefs: WeatherPrefs },
    follows: ({ controls, prefs }) => ({ tick: controls.accordion.tick, unit: prefs.unit }),
  },
  (props: { readonly days: ReadonlyArray<DailyPoint> }, { controls }, ui, { unit }) => {
    const minAll = Math.min(...props.days.map((d) => d.minC))
    const maxAll = Math.max(...props.days.map((d) => d.maxC))
    const span = Math.max(1, maxAll - minAll)

    return Accordion.Root(
      ui,
      controls.accordion,
      { attrs: { class: "ui-accordion" } },
      ...props.days.map((day, idx) => {
        const value = `day-${idx}`
        const desc = describeWeather(day.code, true)
        const leftPct = Math.round(((day.minC - minAll) / span) * 100)
        const widthPct = Math.max(12, Math.round(((day.maxC - day.minC) / span) * 100))

        return Accordion.Item(
          ui,
          controls.accordion,
          { slotProps: { value }, attrs: { class: "acc-item" } },
          Accordion.Header(
            ui,
            controls.accordion,
            { slotProps: { value }, attrs: { class: "acc-header" } },
            Accordion.Trigger(
              ui,
              controls.accordion,
              { slotProps: { value }, attrs: { class: "acc-trigger" } },
              ui.el("span", { class: "acc-day" }, ui.el("strong", {}, day.dayName), ui.el("small", {}, day.shortDate)),
              ui.el(
                "span",
                { class: "acc-cond" },
                weatherGlyph(ui, desc.atmosphere, "sm"),
                ui.el("span", {}, desc.label),
              ),
              ui.el(
                "span",
                { class: "acc-range" },
                ui.el("span", { class: "acc-min" }, formatTemp(day.minC, unit)),
                ui.el(
                  "span",
                  { class: "acc-range-bar", "aria-hidden": "true" },
                  ui.el("span", {
                    class: "acc-range-fill",
                    style: `left: ${leftPct}%; width: ${widthPct}%`,
                  }),
                ),
                ui.el("span", { class: "acc-max" }, formatTemp(day.maxC, unit)),
              ),
              ui.el("span", { class: "acc-chevron", "aria-hidden": "true" }, "⌄"),
            ),
          ),
          Accordion.Panel(
            ui,
            controls.accordion,
            { slotProps: { value }, attrs: { class: "acc-panel" } },
            ui.el(
              "div",
              { class: "acc-details" },
              ui.el("div", { class: "acc-stat" }, ui.el("span", {}, "Sunrise"), ui.el("strong", {}, day.sunrise)),
              ui.el("div", { class: "acc-stat" }, ui.el("span", {}, "Sunset"), ui.el("strong", {}, day.sunset)),
              ui.el(
                "div",
                { class: "acc-stat" },
                ui.el("span", {}, "Precip."),
                ui.el("strong", {}, `${day.precipProb}%`),
              ),
              ui.el(
                "div",
                { class: "acc-stat" },
                ui.el("span", {}, "Gusts"),
                ui.el("strong", {}, formatWind(day.windMaxKmh, unit)),
              ),
              ui.el("div", { class: "acc-stat" }, ui.el("span", {}, "Max UV"), ui.el("strong", {}, String(day.uvMax))),
            ),
          ),
        )
      }),
    )
  },
)

const tooltipBadge = (ui: Page.TemplateUI, handle: TooltipHandle, label: string, hint: string) =>
  ui.el(
    "span",
    { class: "tooltip-wrap" },
    Tooltip.Trigger(ui, handle, { attrs: { class: "info-dot", "aria-label": label } }, "i"),
    Tooltip.Content(ui, handle, { attrs: { class: "ui-tooltip" } }, hint),
  )

const AirQualityPanel = Page.component(
  {
    name: "AirQualityPanel",
    uses: { controls: CityControls, prefs: WeatherPrefs },
    follows: ({ controls, prefs }) => ({
      aqiTick: controls.aqiTooltip.tick,
      uvTick: controls.uvTooltip.tick,
      windTick: controls.windTooltip.tick,
      unit: prefs.unit,
    }),
  },
  (props: { readonly air: AirQuality; readonly windKmh: number }, { controls }, ui, { unit }) =>
    ui.el(
      "div",
      { class: "air-grid" },
      ui.el(
        "div",
        { class: "air-card air-card-main" },
        ui.el(
          "div",
          { class: "air-card-head" },
          ui.el("span", { class: "air-label" }, "Air Quality Index (US AQI)"),
          tooltipBadge(
            ui,
            controls.aqiTooltip,
            "What is the US AQI?",
            "The US AQI rates air quality on a scale of 0 to 500 using pollutants such as fine particles and ozone. Lower numbers mean cleaner air.",
          ),
        ),
        ui.el(
          "div",
          { class: "air-score-row" },
          ui.el("strong", { class: "air-score" }, String(props.air.usAqi)),
          ui.el("span", { class: "air-badge" }, props.air.category),
        ),
        ui.el(
          "div",
          { class: "aqi-bar", "aria-hidden": "true" },
          ui.el("div", {
            class: "aqi-marker",
            style: `left: ${Math.min(96, Math.max(4, Math.round((props.air.usAqi / 200) * 100)))}%`,
          }),
        ),
        ui.el("p", { class: "air-advice" }, props.air.advice),
      ),
      ui.el(
        "div",
        { class: "air-card" },
        ui.el(
          "div",
          { class: "air-card-head" },
          ui.el("span", { class: "air-label" }, "UV radiation"),
          tooltipBadge(
            ui,
            controls.uvTooltip,
            "About the UV index",
            "A UV index of 0–2 is low and 3–5 is moderate. At 6 or higher, wear sunscreen and sunglasses.",
          ),
        ),
        ui.el("strong", { class: "air-big" }, String(props.air.uvNow)),
        ui.el("p", { class: "air-sub" }, props.air.uvNow >= 6 ? "Use sunscreen" : "Low or moderate exposure"),
      ),
      ui.el(
        "div",
        { class: "air-card" },
        ui.el(
          "div",
          { class: "air-card-head" },
          ui.el("span", { class: "air-label" }, "Particles and ozone"),
          tooltipBadge(
            ui,
            controls.windTooltip,
            "Airborne particles",
            "PM2.5 particles are 2.5 micrometers or smaller. Wind helps disperse them.",
          ),
        ),
        ui.el(
          "div",
          { class: "air-micro-list" },
          ui.el("div", {}, ui.el("span", {}, "PM2.5"), ui.el("strong", {}, `${props.air.pm25} µg/m³`)),
          ui.el("div", {}, ui.el("span", {}, "PM10"), ui.el("strong", {}, `${props.air.pm10} µg/m³`)),
          ui.el("div", {}, ui.el("span", {}, "Ozone"), ui.el("strong", {}, `${props.air.ozone} µg/m³`)),
          ui.el("div", {}, ui.el("span", {}, "Wind"), ui.el("strong", {}, formatWind(props.windKmh, unit))),
        ),
      ),
    ),
)

const ForecastTabsBar = Page.component(
  { name: "ForecastTabsBar", uses: { controls: CityControls } },
  (_props: {}, { controls: { tabs } }, ui) =>
    Tabs.List(
      ui,
      tabs,
      { attrs: { class: "ui-tabs-list", "aria-label": "Forecast sections" } },
      Tabs.Indicator(ui, tabs, { attrs: { class: "ui-tabs-indicator" } }),
      Tabs.Tab(ui, tabs, { slotProps: { value: "hourly" }, attrs: { class: "ui-tab" } }, "Hourly (24h)"),
      Tabs.Tab(ui, tabs, { slotProps: { value: "daily" }, attrs: { class: "ui-tab" } }, "Next 7 days"),
      Tabs.Tab(ui, tabs, { slotProps: { value: "air" }, attrs: { class: "ui-tab" } }, "Atmosphere and air"),
    ),
)

const ActiveTabContainer = Page.component(
  {
    name: "ActiveTabContainer",
    uses: { controls: CityControls, nav: Navigator },
    follows: ({ controls }) => ({ tick: controls.tabs.tick }),
  },
  (
    props: {
      readonly weather: CityWeather
      readonly activeTab: ForecastTab
      readonly tabHrefs: Record<ForecastTab, string>
      readonly daily: Child<CityControls | WeatherPrefs, never>
      readonly air: Child<CityControls | WeatherPrefs, never>
    },
    { controls: { tabs }, nav },
    ui,
  ) =>
    tabs.render(
      {
        value: props.activeTab,
        onValueChange: (next) =>
          Option.match(Option.fromNullOr(next), {
            onNone: () => Effect.void,
            onSome: (tab) => nav.go(props.tabHrefs[tab]),
          }),
      },
      () =>
        Tabs.Root(
          ui,
          tabs,
          { attrs: { class: "tabs-shell", "data-active-tab": props.activeTab } },
          ForecastTabsBar(ui, {}),
          Tabs.Panel(
            ui,
            tabs,
            { slotProps: { value: "hourly" }, attrs: { class: "ui-tab-panel" } },
            HourlyTimeline(ui, { hourly: props.weather.hourly }),
          ),
          Tabs.Panel(ui, tabs, { slotProps: { value: "daily" }, attrs: { class: "ui-tab-panel" } }, props.daily),
          Tabs.Panel(ui, tabs, { slotProps: { value: "air" }, attrs: { class: "ui-tab-panel" } }, props.air),
        ),
    ),
)

const skeletonPanel = (ui: Page.TemplateUI, label: string) =>
  ui.el(
    "div",
    { class: "skeleton-panel", role: "status" },
    ui.el("div", { class: "skeleton-bar" }),
    ui.el("div", { class: "skeleton-bar short" }),
    ui.el("span", { class: "skeleton-text" }, label),
  )

export const cityView = Page.template(city, (page, ui) => {
  const activeTab: ForecastTab = page.search.tab ?? "hourly"
  const tabHrefs: Record<ForecastTab, string> = {
    hourly: page.href(city, page.params),
    daily: page.href(city, page.params, { search: { tab: "daily" } }),
    air: page.href(city, page.params, { search: { tab: "air" } }),
  }
  return ui.el(
    "article",
    { class: "city-page", "data-testid": "weather-city" },
    AtmosphericStage(ui, {
      weather: page.data,
      homeHref: page.href(overview),
    }),
    HourScrubber(ui, { hourly: page.data.hourly }),
    ui.el(
      "section",
      { class: "forecast-board" },
      ActiveTabContainer(ui, {
        weather: page.data,
        activeTab,
        tabHrefs,
        daily: ui.stream(page.resources.extended, {
          loading: () => skeletonPanel(ui, "Loading the 7-day forecast…"),
          ready: (extended) => DailyAccordion(ui, { days: extended.days }),
          error: () => ui.el("p", { class: "panel-error" }, "Couldn’t load the extended forecast."),
        }),
        air: ui.stream(page.resources.air, {
          loading: () => skeletonPanel(ui, "Checking air quality and UV levels…"),
          ready: (air) => AirQualityPanel(ui, { air, windKmh: page.data.current.windKmh }),
          error: () => ui.el("p", { class: "panel-error" }, "Couldn’t load air quality data."),
        }),
      }),
    ),
  )
})
