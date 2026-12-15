// @vitest-environment happy-dom
import { Effect } from "effect"
import { NavigationId, ScreenId } from "@adeptus/core"
import { expect, it, vi } from "vitest"
import * as Panel from "../src/Panel"
import * as Controls from "../src/Controls"

it.each([
  { mode: "popout", selector: ".detail-col .draw-detail" },
  { mode: "docked", selector: ".ev-detail.draw-detail" },
] as const)("shows the DOM pass, its context and a collapsible payload in $mode", ({ mode, selector }) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const panel = yield* Panel.mount(
          document,
          {
            ...Controls.inert,
          },
          { open: true, mode },
        )
        const shadow = document.querySelector("[data-adeptus-devtools]")!.shadowRoot!
        const navigation = NavigationId.make(3)
        panel.event({
          _tag: "NavigationStarted",
          seq: 1,
          at: 0,
          navigation,
          href: "/city",
          kind: "reload",
          by: "initial",
        })
        const draw = {
          _tag: "RenderPhaseRecorded",
          seq: 0,
          at: 12,
          phase: "dom-patch",
          label: "weather-city",
          plan: "adopt",
          cause: "initial screen Ready",
          millis: 0.3,
          navigation,
          screenId: ScreenId.make(8),
          patches: 106,
          mutations: 0,
          listenerChanges: 5,
        } as const
        panel.event(draw)
        panel.event({ _tag: "NavigationEnded", at: 20, seq: 2, outcome: "committed", navigation })

        const row = () =>
          Array.from(shadow.querySelectorAll<HTMLElement>(".span-row")).find(
            (row) => row.querySelector(".span-name")?.textContent === draw.label,
          )
        yield* Effect.promise(() => vi.waitFor(() => expect(row()).toBeDefined()))
        row()!.click()
        yield* Effect.promise(() => vi.waitFor(() => expect(shadow.querySelector(selector)).not.toBeNull()))

        const detail = shadow.querySelector(selector)!
        expect(detail.querySelector(".draw-eyebrow")?.textContent).toContain("DOM PATCH")
        expect(detail.querySelector(".draw-plan")?.textContent).toBe("adopt")
        expect(detail.querySelector(".draw-route")?.textContent).toBe("weather-city")
        expect(detail.querySelector(".draw-duration")?.textContent).toBe("0.3ms")
        expect(detail.querySelector(".draw-cause")?.textContent).toBe("initial screen Ready")
        expect(Array.from(detail.querySelectorAll(".draw-label"), (el) => el.textContent)).toEqual([
          "Elements visited",
          "Mutation records",
          "Listener changes",
          "Ref changes",
        ])
        expect(Array.from(detail.querySelectorAll(".draw-value"), (el) => el.textContent)).toEqual([
          "106",
          "0",
          "5",
          "—",
        ])
        expect(Array.from(detail.querySelectorAll(".kv-k"), (el) => el.textContent)).toEqual([
          "origin",
          "navigation",
          "screen",
        ])
        expect(Array.from(detail.querySelectorAll(".kv-v"), (el) => el.textContent)).toEqual(["client", "3", "8"])
        expect(detail.querySelector(".measurement-scope")?.textContent).toContain("browser paint")

        const payload = detail.querySelector<HTMLDetailsElement>("details.jv-box")!
        expect(payload.open).toBe(false)
        const copy = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined)
        try {
          payload.querySelector<HTMLButtonElement>(".jv-btn")!.click()
          expect(copy).toHaveBeenCalledWith(JSON.stringify(draw, null, 2))
        } finally {
          copy.mockRestore()
        }
        payload.querySelector<HTMLElement>("summary")!.click()
        expect(payload.open).toBe(true)
        expect(payload.querySelector(".jv-body")?.textContent).toContain("RenderPhaseRecorded")
      }),
    ),
  ),
)
