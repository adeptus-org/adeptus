import type { Article } from "./article-model"

export const services: Article = {
  slug: "services",
  title: "Services and layers",
  summary:
    "In a weather app, your Celsius/Fahrenheit choice should stick when you switch cities, while the hour you scrubbed to for Sydney should reset when you open Zürich. Route-scoped layers decide what lives and what resets.",
  group: "Architecture",
  sections: [
    {
      id: "define-a-service",
      title: "Define a shared preference",
      body: "A service gives a shared dependency a name and a type; a layer tells Effect how to construct it. In the [Weather example](/docs/examples#weather), both the header's unit toggle and the city forecast ask for `WeatherPrefs`, and the router hands both of them the same instance.\n\nHere, `Context.Service` defines the tag and `SubscriptionRef.make` creates two reactive values, starting in Celsius with background animation turned on.",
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
      body: "A good rule of thumb: attach a layer to the lowest route in the tree that stays mounted for as long as you want that state to survive. Because the weather shell wraps the overview and every city page, putting `provides: ShellControls.layer` on `shell` keeps those preferences alive across city switches.",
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
      body: "When the shell builds its own unit selector, it asks Effect for `yield* WeatherPrefs`. Using `Layer.provideMerge(WeatherPrefs.layer)` supplies those preferences to `makeShellControls` *and* exposes `WeatherPrefs` to child routes, so the forecast can read the unit directly without prop-drilling from the header.",
      file: "examples/weather/src/controls.ts · ShellControls",
      code: `static readonly layer = Layer.effect(ShellControls, makeShellControls)
  .pipe(Layer.provideMerge(WeatherPrefs.layer))`,
    },
    {
      id: "city-controls",
      title: "Give each city its own controls",
      subsection: true,
      body: "For state that belongs to a single city, pass a factory function to `provides`. It receives the decoded path parameters (here, the city slug) and builds a `CityStudio` holding the timeline slider and selected hour.\n\nSwitching forecast tabs (`?tab=daily`) keeps the same route, city slug, parent, and session, so the existing `CityStudio` stays untouched. Navigating from `/city/sydney` to `/city/zurich` changes the slug: Sydney's studio is torn down, Zürich gets a fresh one, and the shell's `WeatherPrefs` stays right where it is.",
      file: "examples/weather/src/routes.ts · city",
      code: `provides: ({ params }) => CityControls.layer(params.slug),`,
      note: "A [route guard](/docs/routes#guard-a-route) runs *before* Adeptus builds or reuses that route's layer. A guard on the city page can read the parent shell's `WeatherPrefs`, while the city's own `CityStudio` is created only after the guard passes.",
    },
    {
      id: "consume-services",
      title: "Read both services in one component",
      body: "Inside a component, `uses` lists the services it needs and `follows` picks the reactive refs that should trigger a re-render. Drag the hour slider, and every component following `studio.selectedHour` updates in lockstep.",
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
      body: "Run `npm run dev:weather` from the workspace root and visit `/city/sydney`. Switch the unit to °F, pick **Snow**, and scrub the hour slider forward. Now open **Next 7 days**. All three settings stay intact.\n\nNext, open **Stations** and jump to **Zurich**. The temperature unit is still °F, while the atmosphere and slider reset cleanly for the new city.\n\nReady to try this in your own app? Follow [Headless UI](/docs/ui) to share a live switch between a layout and its child page.",
    },
  ],
}
