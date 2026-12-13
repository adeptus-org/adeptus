import { Effect, Layer } from "effect"
import { Session } from "@adeptus/core"
import * as Cache from "@adeptus/core/cache"
import { PublicConfig, start } from "@adeptus/core/web"
import { Transport } from "./api/client"
import { app } from "./app"
import { Preferences, SupplyConfig } from "./services"

const feedback = document.querySelector<HTMLElement>("#navigation-feedback")!
const config = Effect.runSync(PublicConfig.read(SupplyConfig))

const mounted = start(app, {
  root: "#view",
  hydrate: true,
  cache: Cache.memory,
  provide: Layer.mergeAll(
    Layer.succeed(Transport, {
      origin: config.apiOrigin,
      bagOrigin: location.origin,
      publicProfile: config.apiOrigin !== location.origin ? () => config.network : undefined,
    }),
    // The theme and the catalog's layout, as this browser kept them.
    Preferences.browser(() => localStorage),
  ),
  session: Session.fixed(config.session),
})

mounted.then(
  (running) => {
    running.subscribe((state) => {
      feedback.hidden = !state.linkFailure
      if (state.linkFailure) feedback.textContent = "Couldn’t load that page. Try the link again."
    })
    document.documentElement.dataset.appReady = ""
  },
  (error) => {
    feedback.hidden = false
    feedback.textContent = "Using document navigation. " + String(error.message ?? error)
  },
)

if (import.meta.hot)
  import.meta.hot.dispose(() => {
    void mounted.then(
      (running) => running.dispose(),
      () => {},
    )
  })
