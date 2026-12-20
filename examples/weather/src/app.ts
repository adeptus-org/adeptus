import { Effect, Layer } from "effect"
import { AirQualityQuery, CitiesOverview, CityWeatherQuery, ExtendedForecastQuery } from "./data"
import { Motion, Page, WebRouter } from "@adeptus/core/web"
import { city, overview, shell, WeatherRouter } from "./routes"
import { cityView } from "./views/city.view"
import { overviewView } from "./views/overview.view"
import { errorView, loadingView, notFoundView } from "./views/screens"
import { shellView } from "./views/shell.view"

const overviewMotion = {
  enter: Motion.fadeIn({ duration: 260 }),
  exit: Motion.fadeOut({ duration: 180 }),
}

const cityMotion = {
  enter: Motion.slideIn({ from: "bottom", distance: "16px", duration: 300 }),
  exit: Motion.fadeOut({ duration: 180 }),
}

export const app = WebRouter.define({
  router: WeatherRouter,
  pages: {
    "weather-shell": {
      views: { ready: shellView },
      head: Page.head(shell, () => ({ title: "Atmosphere · Adeptus + UI SDK" })),
    },
    "weather-overview": {
      views: { ready: overviewView },
      head: Page.head(overview, () => ({ title: "Global radar · Atmosphere" })),
      transitions: overviewMotion,
    },
    "weather-city": {
      views: { ready: cityView },
      head: Page.head(city, (page) => (page._tag === "Ready" ? { title: `${page.data.name} · Atmosphere` } : {})),
      transitions: cityMotion,
    },
  },
  screens: {
    error: errorView,
    loading: loadingView,
    notFound: notFoundView,
  },
})

// The memory router uses recorded answers. Any other request must stay offline.
export const replayLayer = () => {
  const offline = () => Effect.die(new Error("Weather replay attempted an unrecorded request"))
  return Layer.mergeAll(
    CitiesOverview.toLayer(offline),
    CityWeatherQuery.toLayer(offline),
    ExtendedForecastQuery.toLayer(offline),
    AirQualityQuery.toLayer(offline),
  )
}
