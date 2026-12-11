import { Effect, MutableRef } from "effect"
import type { Profile } from "./domain/data"
import type { Panel } from "./services"

/**
 * Wires the two document-level `<dialog>` elements (`#network-panel` and `#signup-panel`)
 * that live outside the router's `#view` mount so they remain reachable even when a screen fails.
 */
export function mountDocumentPanels(signal: AbortSignal, initialProfile: Profile) {
  const dialog = document.querySelector<HTMLDialogElement>("#network-panel")!
  const selector = dialog.querySelector<HTMLSelectElement>("select")!
  const includeImages = dialog.querySelector<HTMLInputElement>("#network-images")!
  const description = dialog.querySelector<HTMLElement>("#network-description")!
  const profile = MutableRef.make(initialProfile)

  async function syncNetwork(method: "GET" | "POST") {
    selector.disabled = includeImages.disabled = true
    try {
      const response = await fetch("/api/network", {
        method,
        signal,
        ...(method === "POST"
          ? {
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ profile: selector.value, images: includeImages.checked }),
            }
          : {}),
      })
      if (!response.ok) throw new Error("Could not read network settings.")
      const settings = await response.json()
      MutableRef.set(profile, settings.profile)
      selector.value = settings.profile
      includeImages.checked = settings.images
      description.textContent =
        settings.profile === "offline"
          ? "The API returns HTTP 503. The network controls stay available."
          : settings.profile === "real"
            ? "Requests use the actual network without an added delay."
            : settings.profile === "throttled"
              ? `Responses wait ${settings.latencyMs} ms and arrive in chunks.`
              : `Each API request waits ${settings.latencyMs} ms before responding.`
    } catch (error) {
      if (!signal.aborted) description.textContent = String(error)
    } finally {
      selector.disabled = includeImages.disabled = false
    }
  }

  void syncNetwork("GET")
  selector.addEventListener("change", () => void syncNetwork("POST"), { signal })
  includeImages.addEventListener("change", () => void syncNetwork("POST"), { signal })
  dialog.querySelector("#cold-load")!.addEventListener("click", () => location.reload(), { signal })
  dialog.addEventListener(
    "click",
    (event) => {
      if (event.target === dialog) dialog.close()
    },
    { signal },
  )

  const signup = document.querySelector<HTMLDialogElement>("#signup-panel")!
  const signupForm = signup.querySelector<HTMLFormElement>("#signup-form")!
  signupForm.addEventListener(
    "submit",
    async (event) => {
      event.preventDefault()
      const button = signupForm.querySelector("button")!
      const status = signup.querySelector('[role="status"]')!
      button.disabled = true
      status.textContent = "Sending…"
      try {
        const response = await fetch("/api/newsletter", {
          method: "POST",
          signal,
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email: new FormData(signupForm).get("email") }),
        })
        const result = await response.json()
        if (!response.ok) throw new Error(result.error)
        status.textContent = "You’re on the demo list."
        signupForm.reset()
      } catch (error) {
        if (!signal.aborted) status.textContent = error instanceof Error ? error.message : "Could not subscribe."
      } finally {
        button.disabled = false
      }
    },
    { signal },
  )

  return {
    currentProfile: () => MutableRef.get(profile),
    open: (panel: Panel) => Effect.sync(() => (panel === "network" ? dialog : signup).showModal()),
  }
}
