import type { Article } from "./article-model"

export const services: Article = {
  slug: "services",
  title: "Services and layers",
  summary:
    "A weather app should remember your temperature unit when you switch cities. The hour you picked for Sydney should reset when you open Zürich. Where should each value live?",
  group: "Architecture",
  sections: [
    {
      id: "define-a-service",
      title: "Define a shared preference",
      body: "A service names a dependency and describes the values or operations it offers. A layer tells Effect how to create it. In the [Weather example](/docs/examples#weather), the unit selector and the forecast both ask for `WeatherPrefs`. The router supplies the same instance to both. This is dependency injection.\n\n`Context.Service` gives the preferences a key and a type. The layer creates two observable values with `SubscriptionRef.make`. Each new instance starts in Celsius with the animation enabled.",
      file: "examples/weather/src/services.ts",
      code: `export class WeatherPrefs extends Context.Service<WeatherPrefs, {
  readonly unit: SubscriptionRef.SubscriptionRef<TempUnit>
  readonly cinema: SubscriptionRef.SubscriptionRef<boolean>
}>()("weather/WeatherPrefs") {
  static readonly layer = Layer.effect(WeatherPrefs, Effect.all({
    unit: SubscriptionRef.make<TempUnit>("C"),
    cinema: SubscriptionRef.make(true),
  }))
}`,
    },
    {
      id: "choose-an-owner",
      title: "Choose which route owns the service",
      body: "Start with the smallest route that stays active for as long as you need the value. The shell layout wraps the overview and every city page. Its `provides` field gives those pages access to the same controls and preferences.",
      file: "examples/weather/src/routes.ts",
      code: `export const shell = Route.define({
  id: "weather-shell",
  query: () => Route.query(CitiesOverview, {}),
  provides: ShellControls.layer,
})`,
    },
    {
      id: "compose-layers",
      title: "Share a dependency with child pages",
      subsection: true,
      body: "The shell builds its unit selector by asking Effect for `yield* WeatherPrefs`. The following line supplies the preferences to `makeShellControls` and exposes both services to the route. That lets the forecast read the unit directly, even though the selector lives in the header.",
      file: "examples/weather/src/controls.ts · ShellControls",
      code: `static readonly layer = Layer.effect(ShellControls, makeShellControls)
  .pipe(Layer.provideMerge(WeatherPrefs.layer))`,
    },
    {
      id: "city-controls",
      title: "Give each city its own controls",
      subsection: true,
      body: "The city page uses a layer factory. It receives the decoded path parameters, including the city slug. `CityControls.layer` builds a slider and a `CityStudio` service that holds the selected hour.\n\nChanging the forecast tab updates `?tab=daily`. The route, path parameters, parent and session still match, so the page keeps its studio. Navigating from `/city/sydney` to `/city/zurich` changes the slug. Zürich gets a fresh studio, and the shell keeps its preferences.",
      file: "examples/weather/src/routes.ts · city",
      code: `provides: ({ params }) => CityControls.layer(params.slug),`,
      note: "A [route guard](/docs/routes#guard-a-route) runs before Adeptus builds or reuses that route’s layer. If you added a `guard` to the city page, it could read the shell’s `WeatherPrefs`. The city’s own `CityStudio` becomes available after the check.",
    },
    {
      id: "consume-services",
      title: "Read both services in one component",
      body: "In the city view, `uses` declares which services the hourly forecast needs. `follows` selects the values that should trigger a redraw. Move the slider and every component following `studio.selectedHour` sees the same hour.",
      file: "examples/weather/src/views/city.view.ts · HourlyTimeline",
      code: `uses: { studio: CityStudio, prefs: WeatherPrefs },
follows: ({ studio, prefs }) => ({
  hour: studio.selectedHour,
  unit: prefs.unit,
}),`,
    },
    {
      id: "check-lifetimes",
      title: "Check what survives a navigation",
      body: "Run `npm run dev:weather` from the workspace root and open `/city/sydney`. Choose °F, select Nieve and move the slider forward. Open Próximos 7 días. All three settings should stay in place.\n\nUse Estaciones to switch to Zúrich. The unit should still be °F, the atmosphere should return to Auto and the slider should return to its first position.\n\nTo apply this pattern in your own app, start with the [Quick start](/docs/quick-start) and follow [Headless UI](/docs/ui) to share a switch between a layout and its child page.",
    },
  ],
}
