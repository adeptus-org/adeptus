import { Boolean as Bool } from "effect"
import { Dialog, SegmentedControl, Switch } from "@adeptus/ui"
import { Page } from "@adeptus/core/web"
import { ShellControls } from "../controls"
import { CITIES, describeWeather, formatTemp, type CitySummary } from "../domain"
import { city, overview, shell } from "../routes"
import { WeatherPrefs } from "../services"
import { weatherGlyph } from "./icons"
import { linkPendingRef } from "./link-pending"

const UnitSegmentedControl = Page.component(
  {
    name: "UnitSegmentedControl",
    uses: { prefs: WeatherPrefs, controls: ShellControls },
    follows: ({ prefs }) => ({ unit: prefs.unit }),
  },
  (_props: {}, { controls: { unitControl } }, ui, { unit }) =>
    unitControl.render({ value: unit }, () =>
      SegmentedControl.Root(
        ui,
        unitControl,
        { attrs: { class: "seg-control", "aria-label": "Temperature unit" } },
        SegmentedControl.Indicator(ui, unitControl, { attrs: { class: "seg-indicator" } }),
        SegmentedControl.Item(ui, unitControl, { slotProps: { value: "C" }, attrs: { class: "seg-item" } }, "°C"),
        SegmentedControl.Item(ui, unitControl, { slotProps: { value: "F" }, attrs: { class: "seg-item" } }, "°F"),
      ),
    ),
)

const CinemaSwitch = Page.component(
  {
    name: "CinemaSwitch",
    uses: { prefs: WeatherPrefs, controls: ShellControls },
    follows: ({ prefs }) => ({ cinema: prefs.cinema }),
  },
  (_props: {}, { controls: { cinemaSwitch } }, ui, { cinema }) =>
    ui.el(
      "div",
      { class: "switch-wrap" },
      cinemaSwitch.render({ checked: cinema }, () =>
        Switch.Root(
          ui,
          cinemaSwitch,
          { attrs: { class: "ui-switch", "aria-label": "Weather animation" } },
          Switch.Thumb(ui, cinemaSwitch, { attrs: { class: "ui-switch-thumb" } }),
        ),
      ),
      ui.el("span", { class: "switch-label" }, Bool.match(cinema, { onTrue: () => "60 fps", onFalse: () => "Still" })),
    ),
)

const CitySwitcherDialog = Page.component(
  {
    name: "CitySwitcherDialog",
    uses: { prefs: WeatherPrefs, controls: ShellControls },
    follows: ({ prefs, controls }) => ({ tick: controls.cityDialog.tick, unit: prefs.unit }),
  },
  (
    props: {
      readonly cities: ReadonlyArray<CitySummary>
      readonly cityHref: (slug: string) => string
    },
    { controls },
    ui,
    { unit },
  ) =>
    ui.el(
      "div",
      { class: "dialog-host" },
      Dialog.Trigger(
        ui,
        controls.cityDialog,
        { attrs: { class: "nav-btn" } },
        ui.el("span", { class: "nav-btn-dot", "aria-hidden": "true" }),
        "Stations",
      ),
      Dialog.Backdrop(ui, controls.cityDialog, { attrs: { class: "dialog-backdrop" } }),
      Dialog.Content(
        ui,
        controls.cityDialog,
        { attrs: { class: "dialog-content" } },
        ui.el(
          "div",
          { class: "dialog-header" },
          Dialog.Title(ui, controls.cityDialog, { attrs: { class: "dialog-title" } }, "Weather stations worldwide"),
          Dialog.Close(ui, controls.cityDialog, { attrs: { class: "dialog-close", "aria-label": "Close" } }, "×"),
        ),
        Dialog.Description(
          ui,
          controls.cityDialog,
          { attrs: { class: "dialog-desc" } },
          "Switch cities instantly with streaming SSR and real-time weather effects.",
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
                on: { click: () => controls.closeDialog() },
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
              ui.el("strong", {}, "Atmosphere"),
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
  }),
)
