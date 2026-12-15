import { Page } from "@adeptus/core/web"
import { atmosphereCanvasRef } from "../canvas/atmosphere"
import { describeWeather, formatTemp, formatWind, type CitySummary } from "../domain"
import { city, overview } from "../routes"
import { WeatherPrefs } from "../services"
import { weatherGlyph } from "./icons"
import { linkPendingRef } from "./link-pending"

const OverviewStage = Page.component(
  {
    name: "OverviewStage",
    uses: { prefs: WeatherPrefs },
    follows: ({ prefs }) => ({ unit: prefs.unit, cinema: prefs.cinema }),
  },
  (
    props: {
      readonly cities: ReadonlyArray<CitySummary>
      readonly hrefFor: (slug: string) => string
    },
    _services,
    ui,
    { unit, cinema },
  ) =>
    ui.el(
      "div",
      { class: "overview-wrap" },
      // Subtle ambient night-sky canvas behind the global radar
      ui.el("canvas", {
        class: "viewport-canvas",
        "aria-hidden": "true",
        ref: atmosphereCanvasRef({ atmosphere: "clear-night", windKmh: 10, active: cinema }),
      }),
      ui.el(
        "div",
        { class: "overview-hero" },
        ui.el("span", { class: "eyebrow" }, "GLOBAL WEATHER RADAR"),
        ui.el("h1", { class: "overview-title", tabindex: -1, "data-router-focus": "" }, "Live weather in eight cities"),
        ui.el(
          "p",
          { class: "overview-subtitle" },
          "Try snow in Reykjavík or a thunderstorm in Buenos Aires. Drag the 24-hour slider at any station to see how the day unfolds.",
        ),
      ),
      ui.el(
        "div",
        { class: "city-grid" },
        ...props.cities.map((item, idx) => {
          const desc = describeWeather(item.code, item.isDay)
          const href = props.hrefFor(item.slug)
          return ui.el(
            "a",
            {
              href,
              class: "city-card",
              "data-router-link": item.slug,
              "data-atmosphere": desc.atmosphere,
              style: `--stagger: ${idx * 40}ms`,
              ref: linkPendingRef({ href, key: item.slug }),
            },
            ui.el(
              "div",
              { class: "city-card-top" },
              ui.el(
                "div",
                {},
                ui.el("h2", { class: "city-card-name" }, item.name),
                ui.el("p", { class: "city-card-region" }, `${item.country} · ${item.region}`),
              ),
              weatherGlyph(ui, desc.atmosphere, "md"),
            ),
            ui.el(
              "div",
              { class: "city-card-temp-row" },
              ui.el("span", { class: "city-card-temp" }, formatTemp(item.tempC, unit)),
              ui.el("span", { class: "city-card-cond" }, desc.label),
            ),
            ui.el("p", { class: "city-card-tagline" }, item.tagline),
            ui.el(
              "div",
              { class: "city-card-stats" },
              ui.el("span", {}, `Wind ${formatWind(item.windKmh, unit)}`),
              ui.el("span", {}, `Humidity ${Math.round(item.humidity)}%`),
              ui.el("span", { class: "city-card-cta" }, "Open →"),
            ),
          )
        }),
      ),
    ),
)

export const overviewView = Page.template(overview, (page, ui) =>
  ui.el(
    "section",
    { class: "overview-page", "data-testid": "weather-overview" },
    OverviewStage(ui, {
      cities: page.data,
      hrefFor: (slug) => page.href(city, { slug }),
    }),
  ),
)
