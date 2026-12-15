// @vitest-environment happy-dom
import { Effect, Option, Schema } from "effect"
import { describe, expect, it, vi } from "vitest"
import { type Inspector, type Journal, NavigationId, RouteId } from "@adeptus/core"
import { Store } from "@adeptus/core/advanced"
import { Inspect } from "@adeptus/core/renderer/template"
import { ChannelMessage } from "../src/ChannelProtocol"
import * as Picker from "../src/Picker"
import * as XrayOverlay from "../src/XrayOverlay"

const snapshot: Inspector.RouterInspectionSnapshot = {
  href: "/city/quito",
  screen: "Ready",
  pending: null,
  origin: null,
  optimistic: [],
  held: [],
  rules: [],
  levels: [
    { routeId: "shell", kind: "layout", key: "cities", guarded: false, scoped: false, serviceKeys: [] },
    { routeId: "city", kind: "page", key: "city:quito", guarded: true, scoped: true, serviceKeys: ["prefs"] },
  ],
  cache: [
    {
      key: "city:quito",
      stale: false,
      freshLeftMillis: 12,
      usableLeftMillis: 13,
      builtFrom: ["cities"],
      dependents: [],
      families: [],
      retained: true,
      version: "1",
    },
  ],
}
const quito = Store.DataKey.make("city:quito")
const events: ReadonlyArray<Journal.RouterEvent> = [
  {
    _tag: "LoaderEnded",
    seq: 1,
    at: 11,
    route: RouteId.make("city"),
    key: quito,
    millis: 10,
    outcome: "success",
    origin: "server",
  },
  { _tag: "NavigationEnded", seq: 2, at: 12, navigation: NavigationId.make(1), outcome: "committed" },
]

describe("DevTools browser adapters", () => {
  it("preserves the selected component and each ancestor's own identity across the pop-out channel", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const inspection = yield* Inspect.scopedInspection
          const root = document.createElement("main")
          const button = document.createElement("button")
          root.append(button)
          const fields = {
            uses: [],
            getProps: () => ({}),
            getOriginalProps: () => ({}),
            hasPropOverride: () => false,
            setProps: vi.fn(),
            resetProps: vi.fn(),
            getFollows: () => ({}),
            setFollow: () => Effect.void,
            redraw: vi.fn(),
          }
          const layout = { kind: "position", value: "0", local: false } as const
          const counter = { kind: "key", value: "quito", local: true } as const
          inspection.registerComponent(root, { ...fields, name: "Layout", identity: layout })
          inspection.registerComponent(button, { ...fields, name: "Counter", identity: counter })
          const info = Picker.resolveElement(root, button, snapshot, events, inspection)
          const message = Schema.decodeUnknownSync(ChannelMessage)({ _tag: "ElementPicked", tabId: "app", info })
          expect(message).toMatchObject({
            info: {
              component: { identity: counter },
              ancestors: [{ component: { identity: layout } }, { component: { identity: counter } }],
            },
          })
        }),
      ),
    ))

  it("resolves the selected page and its ancestors through public inspection handles", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const inspection = yield* Inspect.scopedInspection
          const root = document.createElement("main")
          const outlet = document.createElement("section")
          const heading = document.createElement("h1")
          outlet.setAttribute("data-router-outlet", "")
          heading.className = "city current"
          root.append(outlet)
          outlet.append(heading)
          inspection.registerTemplate(heading, {
            routeId: "city",
            getData: () => ({}),
            getOriginalData: () => ({}),
            hasDataOverride: () => false,
            getParams: () => ({ id: "quito" }),
            getSearch: () => ({}),
            setData: vi.fn(),
            resetData: vi.fn(),
            redraw: vi.fn(),
          })
          const info = Picker.resolveElement(
            root,
            heading,
            snapshot,
            [
              ...events,
              {
                _tag: "LoaderEnded",
                seq: 3,
                at: 13,
                route: RouteId.make("city"),
                key: Store.DataKey.make("city:lima"),
                millis: 21,
                outcome: "success",
              },
              {
                _tag: "LoaderEnded",
                seq: 4,
                at: 14,
                route: RouteId.make("other"),
                key: quito,
                millis: 32,
                outcome: "success",
              },
            ],
            inspection,
          )
          const source = {
            routeId: "city",
            levelKind: "page",
            stale: false,
            lastLoadMillis: 10,
            lastLoadOrigin: "server",
            blockedCommit: true,
          }
          expect(info).toMatchObject({ ...source, selector: "h1.city.current", ancestors: [{ kind: "page", source }] })
          expect(Picker.resolveElement(root, root, snapshot, events)).toMatchObject({ routeId: "shell" })
          expect(Picker.resolveElement(root, document.body, snapshot, events)).toBeNull()
          expect(Picker.resolveElement(root, heading, null, events)).toBeNull()
          expect(Picker.resolveElement(root, heading, { ...snapshot, levels: [] }, events)).toBeNull()
        }),
      ),
    ))

  it("inspects the click target with or without a prior hover and ignores the panel", async () => {
    const root = document.createElement("main")
    const heading = document.createElement("h1")
    const button = document.createElement("button")
    const panel = document.createElement("aside")
    panel.setAttribute("data-adeptus-devtools", "")
    root.append(heading, button)
    document.body.append(root, panel)
    const pick = vi.fn()
    const cancel = vi.fn()
    const activated = vi.fn()
    button.addEventListener("click", activated)
    const hit = vi.spyOn(document, "elementFromPoint").mockReturnValue(heading)
    try {
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const inspection = yield* Inspect.scopedInspection
            yield* Picker.start({
              inspection,
              document,
              root,
              snapshot: Effect.sync(() => snapshot),
              events: Effect.sync(() => events),
              onPick: pick,
              onCancel: cancel,
            })
            panel.click()
            expect(pick).not.toHaveBeenCalled()
            expect(cancel).not.toHaveBeenCalled()
            button.click()
            expect(pick).toHaveBeenCalledWith(expect.objectContaining({ selector: "button" }), button)
            document.dispatchEvent(new PointerEvent("pointermove"))
            expect(hit).toHaveBeenCalled()
            button.className = "updated"
            const click = new MouseEvent("click", { bubbles: true, cancelable: true })
            button.dispatchEvent(click)
            expect(click.defaultPrevented).toBe(true)
            expect(activated).not.toHaveBeenCalled()
            expect(pick).toHaveBeenLastCalledWith(expect.objectContaining({ selector: "button.updated" }), button)
            document.body.click()
            expect(pick).toHaveBeenCalledTimes(2)
            expect(cancel).toHaveBeenCalledTimes(1)
          }),
        ),
      )
    } finally {
      hit.mockRestore()
      root.remove()
      panel.remove()
    }
  })

  it("releases the picker and X-Ray overlay when the calling scope closes", async () => {
    const cursor = document.body.style.cursor
    const cancel = vi.fn()
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const inspection = yield* Inspect.scopedInspection
          yield* Picker.start({
            inspection,
            document,
            root: document.body,
            snapshot: Effect.sync(() => snapshot),
            events: Effect.sync(() => events),
            onPick: vi.fn(),
            onCancel: cancel,
          })
          yield* XrayOverlay.start({ document, inspection })
          expect(document.body.style.cursor).toBe("crosshair")
          const overlay = Option.getOrThrow(
            Option.fromNullishOr(document.querySelector("[data-adeptus-xray]")?.shadowRoot),
          )
          expect(overlay.textContent).toContain("Redraws")
          document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))
          expect(cancel).toHaveBeenCalledTimes(1)
        }),
      ),
    )
    expect(document.body.style.cursor).toBe(cursor)
    expect(document.querySelector("[data-adeptus-picker], [data-adeptus-xray]")).toBeNull()
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))
    expect(cancel).toHaveBeenCalledTimes(1)
  })
})
