import { Motion, Page, WebRouter } from "effect-router/web"
import { city, cityLayout, overview, shell, WeatherRouter } from "./routes"
import { cityLayoutView, cityView } from "./views/city.view"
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
      head: Page.head(shell, () => ({ title: "Atmósfera · Effect Router + UI SDK" })),
    },
    "weather-overview": {
      views: { ready: overviewView },
      head: Page.head(overview, () => ({ title: "Radar Global · Atmósfera" })),
      transitions: overviewMotion,
    },
    "weather-city-layout": {
      views: { ready: cityLayoutView },
      transitions: cityMotion,
    },
    "weather-city": {
      views: { ready: cityView },
      head: Page.head(city, (page) => ({ title: `${page.data.name} · Atmósfera` })),
      transitions: cityMotion,
    },
  },
  screens: {
    error: errorView,
    loading: loadingView,
    notFound: notFoundView,
  },
})
