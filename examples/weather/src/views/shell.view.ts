import { Dialog, SegmentedControl, Switch } from "effect-router-ui"
import { Page } from "effect-router/web"
import { CITIES, describeWeather, formatTemp, type CitySummary } from "../domain"
import { city, overview, shell } from "../routes"
import { WeatherPrefs } from "../services"
import { weatherGlyph } from "./icons"
import { linkPendingRef } from "./link-pending"

const UnitSegmentedControl = Page.component(
  {
    name: "UnitSegmentedControl",
    uses: { prefs: WeatherPrefs },
    follows: ({ prefs }) => ({ tick: prefs.unitControl.tick, unit: prefs.unit }),
  },
  (_props: {}, { prefs }, ui) =>
    SegmentedControl.Root(
      ui,
      prefs.unitControl,
      { attrs: { class: "seg-control", "aria-label": "Unidad de temperatura" } },
      SegmentedControl.Indicator(ui, prefs.unitControl, { attrs: { class: "seg-indicator" } }),
      SegmentedControl.Item(ui, prefs.unitControl, { slotProps: { value: "C" }, attrs: { class: "seg-item" } }, "°C"),
      SegmentedControl.Item(ui, prefs.unitControl, { slotProps: { value: "F" }, attrs: { class: "seg-item" } }, "°F"),
    ),
)

const CinemaSwitch = Page.component(
  {
    name: "CinemaSwitch",
    uses: { prefs: WeatherPrefs },
    follows: ({ prefs }) => ({ tick: prefs.cinemaSwitch.tick, cinema: prefs.cinema }),
  },
  (_props: {}, { prefs }, ui, { cinema }) =>
    ui.el(
      "div",
      { class: "switch-wrap" },
      Switch.Root(
        ui,
        prefs.cinemaSwitch,
        { attrs: { class: "ui-switch", "aria-label": "Física atmosférica" } },
        Switch.Thumb(ui, prefs.cinemaSwitch, { attrs: { class: "ui-switch-thumb" } }),
      ),
      ui.el("span", { class: "switch-label" }, cinema ? "Física 60fps" : "Estático"),
    ),
)

const CitySwitcherDialog = Page.component(
  {
    name: "CitySwitcherDialog",
    uses: { prefs: WeatherPrefs },
    follows: ({ prefs }) => ({ tick: prefs.cityDialog.tick, unit: prefs.unit }),
  },
  (
    props: {
      readonly cities: ReadonlyArray<CitySummary>
      readonly cityHref: (slug: string) => string
    },
    { prefs },
    ui,
    { unit },
  ) =>
    ui.el(
      "div",
      { class: "dialog-host" },
      Dialog.Trigger(
        ui,
        prefs.cityDialog,
        { attrs: { class: "nav-btn" } },
        ui.el("span", { class: "nav-btn-dot", "aria-hidden": "true" }),
        "Estaciones",
      ),
      Dialog.Backdrop(ui, prefs.cityDialog, { attrs: { class: "dialog-backdrop" } }),
      Dialog.Content(
        ui,
        prefs.cityDialog,
        { attrs: { class: "dialog-content" } },
        ui.el(
          "div",
          { class: "dialog-header" },
          Dialog.Title(ui, prefs.cityDialog, { attrs: { class: "dialog-title" } }, "Estaciones globales"),
          Dialog.Close(ui, prefs.cityDialog, { attrs: { class: "dialog-close", "aria-label": "Cerrar" } }, "×"),
        ),
        Dialog.Description(
          ui,
          prefs.cityDialog,
          { attrs: { class: "dialog-desc" } },
          "Navegación instantánea, streaming SSR y motor atmosférico en vivo.",
        ),
        ui.el(
          "div",
          { class: "dialog-city-grid" },
          ...CITIES.map((item) => {
            const live = props.cities.find((c) => c.slug === item.slug)
            const desc = describeWeather(live?.code ?? item.fallbackCode, live?.isDay ?? item.fallbackIsDay)
            const href = props.cityHref(item.slug)
            return ui.el(
              "a",
              {
                href,
                class: "dialog-city-item",
                "data-router-link": `dialog-${item.slug}`,
                ref: linkPendingRef({ href, key: `dialog-${item.slug}` }),
                on: { click: () => prefs.closeDialog() },
              },
              weatherGlyph(ui, desc.atmosphere, "sm"),
              ui.el(
                "span",
                { class: "dialog-city-meta" },
                ui.el("strong", {}, item.name),
                ui.el("small", {}, `${item.country} · ${desc.label}`),
              ),
              ui.el("span", { class: "dialog-city-temp" }, formatTemp(live?.tempC ?? item.fallbackTemp, unit)),
            )
          }),
        ),
      ),
    ),
)

const CinemaShell = Page.component(
  {
    name: "CinemaShell",
    uses: { prefs: WeatherPrefs },
    follows: ({ prefs }) => ({ cinema: prefs.cinema }),
  },
  (
    props: {
      readonly cities: ReadonlyArray<CitySummary>
      readonly homeHref: string
      readonly cityHref: (slug: string) => string
    },
    _services,
    ui,
    { cinema },
  ) =>
    ui.el(
      "div",
      { class: "app-shell", "data-cinema": cinema ? "on" : "off" },
      ui.el(
        "header",
        { class: "topbar" },
        ui.el(
          "div",
          { class: "topbar-inner" },
          ui.el(
            "a",
            {
              href: props.homeHref,
              class: "brand",
              "data-router-link": "brand-overview",
              ref: linkPendingRef({ href: props.homeHref, key: "brand-overview" }),
            },
            ui.el("span", { class: "brand-mark", "aria-hidden": "true" }),
            ui.el(
              "span",
              { class: "brand-text" },
              ui.el("strong", {}, "Atmósfera"),
              ui.el("small", {}, "SSR · Headless UI"),
            ),
          ),
          ui.el(
            "div",
            { class: "topbar-controls" },
            CinemaSwitch(ui, {}),
            UnitSegmentedControl(ui, {}),
            CitySwitcherDialog(ui, { cities: props.cities, cityHref: props.cityHref }),
          ),
        ),
      ),
      ui.el("main", { class: "main-stage", "data-router-outlet": "" }),
      ui.el(
        "footer",
        { class: "site-footer" },
        ui.el("span", {}, "Open-Meteo · Headless UI Layer"),
        ui.el("span", { class: "footer-badges" }, "SSR · Streaming · Scope · SubscriptionRef · Canvas 60fps"),
      ),
    ),
)

export const shellView = Page.template(shell, (page, ui) =>
  CinemaShell(ui, {
    cities: page.data,
    homeHref: page.href(overview),
    cityHref: (slug) => page.href(city, { slug }),
  }))
