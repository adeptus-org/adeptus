// @vitest-environment happy-dom
// The browser can find words inside a closed panel before the page runs: it takes
// `hidden="until-found"` off and scrolls there. The panel stays open once the page runs.
import { Effect } from "effect"
import * as Navigation from "@adeptus/core/navigation"
import { createServerEntry } from "@adeptus/core/server"
import { App, Page, start } from "@adeptus/core/web"
import { afterEach, describe, expect, it } from "@effect/vitest"
import { Collapsible } from "../src/index"

const template = `<!doctype html><html><head></head><body><div id="root"><!--router-view--></div><!--router-tail--></body></html>`

const Fold = Page.component(
  { state: ({ open }: { readonly open: boolean }) => ({ open, fold: Collapsible.local({ id: "fold" }) }) },
  (_, __, ui) => {
    const { open, fold } = ui.state.value
    return fold.render({ open, onOpenChange: (next) => ui.state.update((s) => ({ ...s, open: next })) }, () =>
      Collapsible.Root(
        ui,
        fold,
        {},
        Collapsible.Trigger(ui, fold, {}, "More"),
        Collapsible.Panel(ui, fold, { slotProps: { hiddenUntilFound: true } }, "Hidden words"),
      ),
    )
  },
)

const appWith = (side: () => "server" | "browser", open: { readonly server: boolean; readonly browser: boolean }) =>
  App.define({
    pages: [
      Page.define({
        path: "/",
        view: (_, ui) =>
          ui.el(
            "main",
            {},
            Fold(ui, { open: open[side()] }),
            // Only the browser folds this one: the two differ in `hidden` alone.
            ui.el("section", side() === "browser" ? { hidden: "until-found" } : {}, "Shown by the server"),
          ),
      }),
    ],
  })

/** The server's page, changed by the browser before the script runs, then taken over. */
const takenOver = Effect.fnUntraced(function* (
  before: (panel: HTMLElement) => void,
  open: { readonly server: boolean; readonly browser: boolean } = { server: false, browser: false },
) {
  let side: "server" | "browser" = "server"
  const app = appWith(() => side, open)
  const entry = createServerEntry(app)
  const html = yield* Effect.promise(() =>
    entry.render(new Request("https://app.test/"), template).then((response) => response.text()),
  )
  yield* Effect.promise(() => entry.dispose())
  document.body.innerHTML = new DOMParser().parseFromString(html, "text/html").body.innerHTML
  const panel = document.querySelector<HTMLElement>("[data-slot=collapsible-panel]")!
  before(panel)
  side = "browser"
  yield* Effect.acquireRelease(
    Effect.promise(() =>
      start(app, {
        root: document.querySelector<HTMLElement>("#root")!,
        hydrate: true,
        navigation: Navigation.layerMemory("https://app.test/"),
      }),
    ),
    (running) => Effect.promise(() => running.dispose()),
  )
  yield* Effect.sleep("30 millis")
  const now = document.querySelector<HTMLElement>("[data-slot=collapsible-panel]")!
  return {
    kept: now === panel,
    hidden: now.getAttribute("hidden"),
    folded: document.querySelector("section")!.getAttribute("hidden"),
    marks: document.querySelectorAll("[data-router-folded]").length,
    expanded: document.querySelector("button")!.getAttribute("aria-expanded"),
  }
})

describe("a closed panel that find in page can open", () => {
  afterEach(() => document.body.replaceChildren())

  it.live("stays open, and its control says so, when the browser found it before the page ran", () =>
    Effect.gen(function* () {
      const panel = yield* takenOver((panel) => {
        expect(panel.getAttribute("hidden")).toBe("until-found")
        panel.removeAttribute("hidden")
      })
      expect(panel).toEqual({ kept: true, hidden: null, folded: "until-found", marks: 0, expanded: "true" })
    }),
  )

  it.live("stays closed when nothing found it", () =>
    Effect.gen(function* () {
      expect(yield* takenOver(() => {})).toEqual({
        kept: true,
        hidden: "until-found",
        folded: "until-found",
        marks: 0,
        expanded: "false",
      })
    }),
  )

  it.live("closes when the server drew it open and the browser draws it closed", () =>
    Effect.gen(function* () {
      expect(yield* takenOver(() => {}, { server: true, browser: false })).toEqual({
        kept: true,
        hidden: "until-found",
        folded: "until-found",
        marks: 0,
        expanded: "false",
      })
    }),
  )
})
