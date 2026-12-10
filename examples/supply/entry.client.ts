import { Effect, Layer, MutableRef } from "effect"
import { Session } from "effect-router"
import { start } from "effect-router/web"
import { app } from "./app"
import { Transport } from "./routes"
import { Panels, Preferences } from "./services"
import type { Profile } from "./data"

const events = new AbortController()
const { signal } = events
const dialog = document.querySelector<HTMLDialogElement>("#network-panel")!
const selector = dialog.querySelector<HTMLSelectElement>("select")!
const includeImages = dialog.querySelector<HTMLInputElement>("#network-images")!
const description = dialog.querySelector<HTMLElement>("#network-description")!
const feedback = document.querySelector<HTMLElement>("#navigation-feedback")!
const apiOrigin = document.querySelector<HTMLMetaElement>('meta[name="supply-api-origin"]')!.content
// The network lab is the document's own, outside the shop's screens: what it chose is
// held here, where the app is put together, and handed to the app's Transport.
const profile = MutableRef.make(document.querySelector<HTMLMetaElement>('meta[name="supply-network"]')!.content as Profile)
async function network(method: "GET" | "POST") {
  selector.disabled = includeImages.disabled = true
  try {
    const response = await fetch("/api/network", {
      method, signal, ...(method === "POST" ? { headers: { "content-type": "application/json" }, body: JSON.stringify({ profile: selector.value, images: includeImages.checked }) } : {}),
    })
    if (!response.ok) throw new Error("Could not read network settings.")
    const settings = await response.json()
    MutableRef.set(profile, settings.profile)
    selector.value = settings.profile
    includeImages.checked = settings.images
    description.textContent = settings.profile === "offline" ? "The API returns HTTP 503. The network controls stay available."
      : settings.profile === "real" ? "Requests use the actual network without an added delay."
      : settings.profile === "throttled" ? `Responses wait ${settings.latencyMs} ms and arrive in chunks.`
      : `Each API request waits ${settings.latencyMs} ms before responding.`
  } catch (error) { if (!signal.aborted) description.textContent = String(error) }
  finally { selector.disabled = includeImages.disabled = false }
}
void network("GET")
selector.addEventListener("change", () => void network("POST"), { signal })
includeImages.addEventListener("change", () => void network("POST"), { signal })
dialog.querySelector("#cold-load")!.addEventListener("click", () => location.reload(), { signal })
dialog.addEventListener("click", event => { if (event.target === dialog) dialog.close() }, { signal })

const signup = document.querySelector<HTMLDialogElement>("#signup-panel")!
const signupForm = signup.querySelector<HTMLFormElement>("#signup-form")!
signupForm.addEventListener("submit", async event => {
  event.preventDefault()
  const button = signupForm.querySelector("button")!
  const status = signup.querySelector('[role="status"]')!
  button.disabled = true
  status.textContent = "Sending…"
  try {
    const response = await fetch("/api/newsletter", { method: "POST", signal, headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: new FormData(signupForm).get("email") }) })
    const result = await response.json()
    if (!response.ok) throw new Error(result.error)
    status.textContent = "You’re on the demo list."
    signupForm.reset()
  } catch (error) { if (!signal.aborted) status.textContent = error instanceof Error ? error.message : "Could not subscribe." }
  finally { button.disabled = false }
}, { signal })

const mounted = start(app, {
  root: "#view", hydrate: true,
  provide: Layer.mergeAll(
    Layer.succeed(Transport, { origin: apiOrigin, bagOrigin: location.origin,
      publicProfile: apiOrigin !== location.origin ? () => MutableRef.get(profile) : undefined }),
    // The theme and the catalog's layout, as this browser kept them.
    Preferences.browser(() => localStorage),
    // The panels are this document's own, outside the shop's screens: opened here.
    Layer.succeed(Panels, { open: (panel) => Effect.sync(() => (panel === "network" ? dialog : signup).showModal()) }),
  ),
  session: Session.fixed(document.querySelector<HTMLMetaElement>('meta[name="supply-session"]')!.content),
  onScreen(view) {
    const heading = [...view.querySelectorAll("h1")].find(node => !node.closest("[inert], [aria-hidden=true]"))?.textContent?.trim()
    document.title = heading ? heading + " · Switchyard Supply" : "Switchyard Supply"
  },
})
mounted.then(running => {
  running.subscribe(state => {
    feedback.hidden = !state.linkFailure
    if (state.linkFailure) feedback.textContent = "Couldn’t load that page. Check Network lab and try the link again."
  })
  document.documentElement.dataset.appReady = ""
}, error => {
  feedback.hidden = false
  feedback.textContent = "Using document navigation. " + String(error.message ?? error)
})
if (import.meta.hot) import.meta.hot.dispose(() => { events.abort(); void mounted.then(app => app.dispose(), () => {}) })
