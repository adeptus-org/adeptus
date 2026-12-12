import { Accordion, SegmentedControl, Slider, Tabs, Tooltip, type TooltipHandle } from "effect-router-ui"
import type { Child } from "effect-router/renderer/template"
import { Effect } from "effect"
import { Navigator, Page } from "effect-router/web"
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
  type HourlyPoint,
} from "../domain"
import { city, cityLayout, overview, type ForecastTab } from "../routes"
import { CityStudioUi, WeatherPrefs, type AtmosphereOverride } from "../services"
import { weatherGlyph } from "./icons"
import { linkPendingRef } from "./link-pending"

const ATMOSPHERE_OPTIONS: ReadonlyArray<{ readonly value: AtmosphereOverride; readonly label: string }> = [
  { value: "auto", label: "Auto" },
  { value: "snow", label: "Nieve" },
  { value: "rain", label: "Lluvia" },
  { value: "storm", label: "Tormenta" },
  { value: "clear-day", label: "Sol" },
  { value: "clear-night", label: "Noche" },
  { value: "fog", label: "Niebla" },
]

const atmosphereLabel = (mode: Atmosphere): string => {
  switch (mode) {
    case "snow": return "Nevada activa"
    case "rain": return "Lluvia en curso"
    case "storm": return "Tormenta eléctrica"
    case "clear-day": return "Cielo despejado"
    case "clear-night": return "Noche estrellada"
    case "fog": return "Neblina densa"
    case "cloudy": return "Cielo cubierto"
  }
}

const AtmosphereSimulatorBar = Page.component(
  {
    name: "AtmosphereSimulatorBar",
    uses: { studio: CityStudioUi },
    follows: ({ studio }) => ({ tick: studio.atmosphereControl.tick, override: studio.atmosphereOverride }),
  },
  (_props: {}, { studio }, ui) =>
    SegmentedControl.Root(
      ui,
      studio.atmosphereControl,
      { attrs: { class: "sim-control", "aria-label": "Simulador de atmósfera" } },
      SegmentedControl.Indicator(ui, studio.atmosphereControl, { attrs: { class: "sim-indicator" } }),
      ...ATMOSPHERE_OPTIONS.map((opt) =>
        SegmentedControl.Item(
          ui,
          studio.atmosphereControl,
          { slotProps: { value: opt.value }, attrs: { class: "sim-item" } },
          opt.label,
        )),
    ),
)

const AtmosphericStage = Page.component(
  {
    name: "AtmosphericStage",
    uses: { studio: CityStudioUi, prefs: WeatherPrefs },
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
              ref: linkPendingRef({ href: props.homeHref, key: "back-overview" }),
            },
            ui.el("span", { class: "back-link-dot", "aria-hidden": "true" }),
            "← Radar global",
          ),
          ui.el(
            "div",
            { class: "hero-actions" },
            ui.when(!isNow, () =>
              ui.el(
                "button",
                {
                  type: "button",
                  class: "ghost-pill",
                  on: { click: () => studio.setHour(0) },
                },
                "Volver a ahora",
              )),
            ui.el(
              "form",
              { method: "post", class: "refresh-form" },
              ui.el("input", { type: "hidden", name: "intent", value: "refresh" }),
              ui.el("button", { type: "submit", class: "ghost-pill" }, "Actualizar"),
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
              ui.el("span", { class: "time-chip" }, isNow ? `Ahora · ${props.weather.updatedAt}` : `Pronóstico · ${point.label}`),
              ui.el(
                "span",
                { class: "source-chip" },
                props.weather.source === "live" ? "En vivo" : "Demo offline",
              ),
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
            ui.el("div", { class: "hero-feels" }, `Sensación térmica ${formatTemp(point.apparentC, unit)}`),
          ),
        ),
        ui.el(
          "div",
          { class: "hero-sim-row" },
          ui.el("span", { class: "sim-caption" }, "Motor atmosférico"),
          AtmosphereSimulatorBar(ui, {}),
        ),
        ui.el(
          "div",
          { class: "hero-metrics" },
          ui.el(
            "div",
            { class: "metric-pill" },
            ui.el("span", { class: "metric-label" }, "Precipitación"),
            ui.el("strong", {}, `${Math.round(point.precipProb)}%`),
          ),
          ui.el(
            "div",
            { class: "metric-pill" },
            ui.el("span", { class: "metric-label" }, "Viento"),
            ui.el("strong", {}, formatWind(point.windKmh, unit)),
          ),
          ui.el(
            "div",
            { class: "metric-pill" },
            ui.el("span", { class: "metric-label" }, "Humedad"),
            ui.el("strong", {}, `${Math.round(point.humidity)}%`),
          ),
          ui.el(
            "div",
            { class: "metric-pill" },
            ui.el("span", { class: "metric-label" }, "Índice UV"),
            ui.el("strong", {}, String(point.uvIndex)),
          ),
        ),
      ),
    )
  },
)

const HourScrubber = Page.component(
  {
    name: "HourScrubber",
    uses: { studio: CityStudioUi, prefs: WeatherPrefs },
    follows: ({ studio, prefs }) => ({ tick: studio.scrubber.tick, hour: studio.selectedHour, unit: prefs.unit }),
  },
  (props: { readonly hourly: ReadonlyArray<HourlyPoint> }, { studio }, ui, { hour, unit }) => {
    const active = props.hourly[hour] ?? props.hourly[0]
    const temps = props.hourly.map((h) => convertTemp(h.tempC, unit))

    return ui.el(
      "section",
      { class: "scrubber-card" },
      ui.el(
        "div",
        { class: "scrubber-head" },
        ui.el(
          "div",
          {},
          ui.el("h2", { class: "scrubber-title" }, "Línea de tiempo · 24 horas"),
          ui.el("p", { class: "scrubber-sub" }, "Arrastra el deslizador o usa las flechas ← → para recorrer el día."),
        ),
        ui.el(
          "div",
          { class: "scrubber-readout" },
          ui.el("span", { class: "readout-time" }, active ? active.label : "Ahora"),
          ui.el("strong", { class: "readout-temp" }, active ? formatTemp(active.tempC, unit) : ""),
        ),
      ),
      ui.el("canvas", {
        class: "curve-canvas",
        "aria-hidden": "true",
        ref: tempCurveRef({ temps, activeIndex: hour }),
      }),
      Slider.Root(
        ui,
        studio.scrubber,
        { attrs: { class: "ui-slider" } },
        Slider.Control(
          ui,
          studio.scrubber,
          { attrs: { class: "ui-slider-control" } },
          Slider.Track(
            ui,
            studio.scrubber,
            { attrs: { class: "ui-slider-track" } },
            Slider.Indicator(ui, studio.scrubber, { attrs: { class: "ui-slider-indicator" } }),
            Slider.Thumb(ui, studio.scrubber, {
              ariaLabel: "Seleccionar hora del pronóstico",
              attrs: { class: "ui-slider-thumb" },
            }),
          ),
        ),
      ),
      ui.el(
        "div",
        { class: "scrubber-ticks" },
        ...[0, 6, 12, 18, 23].map((idx) => {
          const item = props.hourly[idx]
          return ui.el(
            "button",
            {
              type: "button",
              class: idx === hour ? "tick-btn is-active" : "tick-btn",
              on: { click: () => studio.setHour(idx) },
            },
            item ? item.label : `+${idx}h`,
          )
        }),
      ),
    )
  },
)

const HourlyTimeline = Page.component(
  {
    name: "HourlyTimeline",
    uses: { studio: CityStudioUi, prefs: WeatherPrefs },
    follows: ({ studio, prefs }) => ({ hour: studio.selectedHour, unit: prefs.unit }),
  },
  (props: { readonly hourly: ReadonlyArray<HourlyPoint> }, { studio }, ui, { hour, unit }) => {
    const temps = props.hourly.map((h) => h.tempC)
    const min = Math.min(...temps)
    const max = Math.max(...temps)
    const span = Math.max(1, max - min)

    return ui.el(
      "div",
      { class: "hourly-strip" },
      ...props.hourly.map((point) => {
        const desc = describeWeather(point.code, point.isDay)
        const pct = Math.round(((point.tempC - min) / span) * 100)
        const selected = point.hourIndex === hour
        return ui.el(
          "button",
          {
            type: "button",
            class: selected ? "hour-tile is-selected" : "hour-tile",
            on: { click: () => studio.setHour(point.hourIndex) },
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
        )
      }),
    )
  },
)

const DailyAccordion = Page.component(
  {
    name: "DailyAccordion",
    uses: { studio: CityStudioUi, prefs: WeatherPrefs },
    follows: ({ studio, prefs }) => ({ tick: studio.accordion.tick, unit: prefs.unit }),
  },
  (props: { readonly days: ReadonlyArray<DailyPoint> }, { studio }, ui, { unit }) => {
    const minAll = Math.min(...props.days.map((d) => d.minC))
    const maxAll = Math.max(...props.days.map((d) => d.maxC))
    const span = Math.max(1, maxAll - minAll)

    return Accordion.Root(
      ui,
      studio.accordion,
      { attrs: { class: "ui-accordion" } },
      ...props.days.map((day, idx) => {
        const value = `day-${idx}`
        const desc = describeWeather(day.code, true)
        const leftPct = Math.round(((day.minC - minAll) / span) * 100)
        const widthPct = Math.max(12, Math.round(((day.maxC - day.minC) / span) * 100))

        return Accordion.Item(
          ui,
          studio.accordion,
          { slotProps: { value }, attrs: { class: "acc-item" } },
          Accordion.Header(
            ui,
            studio.accordion,
            { slotProps: { value }, attrs: { class: "acc-header" } },
            Accordion.Trigger(
              ui,
              studio.accordion,
              { slotProps: { value }, attrs: { class: "acc-trigger" } },
              ui.el(
                "span",
                { class: "acc-day" },
                ui.el("strong", {}, day.dayName),
                ui.el("small", {}, day.shortDate),
              ),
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
            studio.accordion,
            { slotProps: { value }, attrs: { class: "acc-panel" } },
            ui.el(
              "div",
              { class: "acc-details" },
              ui.el("div", { class: "acc-stat" }, ui.el("span", {}, "Amanecer"), ui.el("strong", {}, day.sunrise)),
              ui.el("div", { class: "acc-stat" }, ui.el("span", {}, "Atardecer"), ui.el("strong", {}, day.sunset)),
              ui.el("div", { class: "acc-stat" }, ui.el("span", {}, "Precip."), ui.el("strong", {}, `${day.precipProb}%`)),
              ui.el("div", { class: "acc-stat" }, ui.el("span", {}, "Ráfagas"), ui.el("strong", {}, formatWind(day.windMaxKmh, unit))),
              ui.el("div", { class: "acc-stat" }, ui.el("span", {}, "UV Máx."), ui.el("strong", {}, String(day.uvMax))),
            ),
          ),
        )
      }),
    )
  },
)

const tooltipBadge = (
  ui: Page.TemplateUI,
  handle: TooltipHandle,
  label: string,
  hint: string,
) =>
  ui.el(
    "span",
    { class: "tooltip-wrap" },
    Tooltip.Trigger(ui, handle, { attrs: { class: "info-dot", "aria-label": label } }, "i"),
    Tooltip.Content(ui, handle, { attrs: { class: "ui-tooltip" } }, hint),
  )

const AirQualityPanel = Page.component(
  {
    name: "AirQualityPanel",
    uses: { studio: CityStudioUi, prefs: WeatherPrefs },
    follows: ({ studio, prefs }) => ({
      aqiTick: studio.aqiTooltip.tick,
      uvTick: studio.uvTooltip.tick,
      windTick: studio.windTooltip.tick,
      unit: prefs.unit,
    }),
  },
  (props: { readonly air: AirQuality; readonly windKmh: number }, { studio }, ui, { unit }) =>
    ui.el(
      "div",
      { class: "air-grid" },
      ui.el(
        "div",
        { class: "air-card air-card-main" },
        ui.el(
          "div",
          { class: "air-card-head" },
          ui.el("span", { class: "air-label" }, "Índice de Calidad del Aire (US AQI)"),
          tooltipBadge(
            ui,
            studio.aqiTooltip,
            "Qué es el US AQI",
            "Escala de 0 a 500 que mide partículas finas y ozono. Por debajo de 50 se considera aire excelente.",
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
          ui.el("span", { class: "air-label" }, "Radiación UV"),
          tooltipBadge(
            ui,
            studio.uvTooltip,
            "Sobre el índice UV",
            "Valores de 0–2 son bajos; 3–5 moderados; 6+ requieren protección solar y gafas.",
          ),
        ),
        ui.el("strong", { class: "air-big" }, String(props.air.uvNow)),
        ui.el("p", { class: "air-sub" }, props.air.uvNow >= 6 ? "Usa protector solar" : "Exposición moderada o baja"),
      ),
      ui.el(
        "div",
        { class: "air-card" },
        ui.el(
          "div",
          { class: "air-card-head" },
          ui.el("span", { class: "air-label" }, "Partículas y Ozono"),
          tooltipBadge(
            ui,
            studio.windTooltip,
            "Partículas en suspensión",
            "PM2.5 son partículas menores a 2.5 micrómetros; el viento actual ayuda a dispersarlas.",
          ),
        ),
        ui.el(
          "div",
          { class: "air-micro-list" },
          ui.el("div", {}, ui.el("span", {}, "PM2.5"), ui.el("strong", {}, `${props.air.pm25} µg/m³`)),
          ui.el("div", {}, ui.el("span", {}, "PM10"), ui.el("strong", {}, `${props.air.pm10} µg/m³`)),
          ui.el("div", {}, ui.el("span", {}, "Ozono"), ui.el("strong", {}, `${props.air.ozone} µg/m³`)),
          ui.el("div", {}, ui.el("span", {}, "Viento"), ui.el("strong", {}, formatWind(props.windKmh, unit))),
        ),
      ),
    ),
)

const ForecastTabsBar = Page.component(
  {
    name: "ForecastTabsBar",
    uses: { studio: CityStudioUi, nav: Navigator },
    follows: ({ studio }) => ({ tick: studio.tabs.tick }),
  },
  (
    props: {
      readonly activeTab: ForecastTab
      readonly tabHrefs: Record<ForecastTab, string>
    },
    { studio, nav },
    ui,
  ) => {
    const goTab = (tab: ForecastTab) => (props.activeTab === tab ? Effect.void : nav.go(props.tabHrefs[tab]))
    return Tabs.List(
      ui,
      studio.tabs,
      { attrs: { class: "ui-tabs-list", "aria-label": "Secciones del pronóstico" } },
      Tabs.Indicator(ui, studio.tabs, { attrs: { class: "ui-tabs-indicator" } }),
      Tabs.Tab(ui, studio.tabs, { slotProps: { value: "hourly" }, attrs: { class: "ui-tab", on: { click: () => goTab("hourly") } } }, "Por hora (24h)"),
      Tabs.Tab(ui, studio.tabs, { slotProps: { value: "daily" }, attrs: { class: "ui-tab", on: { click: () => goTab("daily") } } }, "Próximos 7 días"),
      Tabs.Tab(ui, studio.tabs, { slotProps: { value: "air" }, attrs: { class: "ui-tab", on: { click: () => goTab("air") } } }, "Atmósfera y aire"),
    )
  },
)

const ActiveTabContainer = Page.component(
  {
    name: "ActiveTabContainer",
    uses: { studio: CityStudioUi },
    follows: ({ studio }) => ({ tick: studio.tabs.tick }),
  },
  (
    props: {
      readonly weather: CityWeather
      readonly activeTab: ForecastTab
      readonly tabHrefs: Record<ForecastTab, string>
      readonly daily: Child<CityStudioUi | WeatherPrefs, never>
      readonly air: Child<CityStudioUi | WeatherPrefs, never>
    },
    { studio },
    ui,
  ) => {
    if (studio.tabs.instance.api.getValue() !== props.activeTab) {
      studio.tabs.instance.api.setValue(props.activeTab)
    }
    return Tabs.Root(
      ui,
      studio.tabs,
      { attrs: { class: "tabs-shell", "data-active-tab": props.activeTab } },
      ForecastTabsBar(ui, { activeTab: props.activeTab, tabHrefs: props.tabHrefs }),
      Tabs.Panel(
        ui,
        studio.tabs,
        { slotProps: { value: "hourly" }, attrs: { class: "ui-tab-panel" } },
        HourlyTimeline(ui, { hourly: props.weather.hourly }),
      ),
      Tabs.Panel(
        ui,
        studio.tabs,
        { slotProps: { value: "daily" }, attrs: { class: "ui-tab-panel" } },
        props.daily,
      ),
      Tabs.Panel(
        ui,
        studio.tabs,
        { slotProps: { value: "air" }, attrs: { class: "ui-tab-panel" } },
        props.air,
      ),
    )
  },
)

const skeletonPanel = (ui: Page.TemplateUI, label: string) =>
  ui.el(
    "div",
    { class: "skeleton-panel", role: "status" },
    ui.el("div", { class: "skeleton-bar" }),
    ui.el("div", { class: "skeleton-bar short" }),
    ui.el("span", { class: "skeleton-text" }, label),
  )

export const cityLayoutView = Page.template(cityLayout, (_page, ui) =>
  ui.el("div", { class: "city-layout", "data-router-outlet": "" }))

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
          loading: () => skeletonPanel(ui, "Cargando pronóstico de 7 días…"),
          ready: (extended) => DailyAccordion(ui, { days: extended.days }),
          error: () => ui.el("p", { class: "panel-error" }, "No pudimos cargar el pronóstico extendido."),
        }),
        air: ui.stream(page.resources.air, {
          loading: () => skeletonPanel(ui, "Midiendo calidad del aire y radiación UV…"),
          ready: (air) => AirQualityPanel(ui, { air, windKmh: page.data.current.windKmh }),
          error: () => ui.el("p", { class: "panel-error" }, "No pudimos leer la calidad del aire."),
        }),
      }),
    ),
  )
})
