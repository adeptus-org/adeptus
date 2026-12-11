import { Effect, Layer } from "effect"
import { Session } from "effect-router"
import { PublicConfig, start } from "effect-router/web"
import { Transport } from "./api/client"
import { app } from "./app"
import { mountDocumentPanels } from "./document-panels"
import { Panels, Preferences, SupplyConfig } from "./services"

const events = new AbortController()
const feedback = document.querySelector<HTMLElement>("#navigation-feedback")!
const config = Effect.runSync(PublicConfig.read(SupplyConfig))
const panels = mountDocumentPanels(events.signal, config.network)

const mounted = start(app, {
  root: "#view",
  hydrate: true,
  provide: Layer.mergeAll(
    Layer.succeed(Transport, {
      origin: config.apiOrigin,
      bagOrigin: location.origin,
      publicProfile: config.apiOrigin !== location.origin ? panels.currentProfile : undefined,
    }),
    // The theme and the catalog's layout, as this browser kept them.
    Preferences.browser(() => localStorage),
    // The panels are this document's own, outside the shop's screens: opened here.
    Layer.succeed(Panels, { open: panels.open }),
  ),
  session: Session.fixed(config.session),
})

mounted.then(
  (running) => {
    running.subscribe((state) => {
      feedback.hidden = !state.linkFailure
      if (state.linkFailure) feedback.textContent = "Couldn’t load that page. Check Network lab and try the link again."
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
    events.abort()
    void mounted.then(
      (running) => running.dispose(),
      () => {},
    )
  })
