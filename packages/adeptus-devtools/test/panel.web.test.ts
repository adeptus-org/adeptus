// @vitest-environment happy-dom
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { NavigationId, type Inspector } from "@adeptus/core"
import { Store } from "@adeptus/core/advanced"
import * as Panel from "../src/Panel"
import * as Controls from "../src/Controls"

const sampleSnapshot: Inspector.RouterInspectionSnapshot = {
  href: "/projects/42/edit",
  screen: "Ready",
  pending: null,
  origin: null,
  levels: [
    {
      routeId: "project",
      kind: "layout",
      key: 'query:demo/ProjectById:{"id":"42"}',
      guarded: true,
      scoped: true,
      serviceKeys: ["app/Auth"],
    },
    {
      routeId: "project.edit",
      kind: "page",
      key: 'query:demo/ProjectEdit:{"id":"42"}',
      guarded: false,
      scoped: false,
      serviceKeys: [],
    },
  ],
  routes: [
    { id: "project", path: "/projects/:id" },
    { id: "project.edit", path: "/projects/:id/edit" },
  ],
  cache: [
    {
      key: 'query:demo/ProjectById:{"id":"42"}',
      stale: false,
      freshLeftMillis: 17000,
      usableLeftMillis: 30000,
      builtFrom: ["session"],
      dependents: ["projects"],
      families: ["project"],
      retained: true,
      version: "v1",
    },
  ],
  optimistic: [],
  held: [],
  rules: [],
}

describe("@adeptus/devtools (@adeptus/ui powered)", () => {
  it("mounts declarative Tabs, SegmentedControl, Trace v2, and Element X-Ray inside Shadow DOM", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const panel = yield* Panel.mount(
            document,
            {
              ...Controls.inert,
            },
            { open: true, mode: "popout" },
          )

          panel.event({
            _tag: "NavigationStarted",
            seq: 1,
            at: 100,
            navigation: NavigationId.make(1),
            href: "/projects/42/edit",
            kind: "push",
            by: "initial",
            origin: "server",
          })
          panel.event({
            _tag: "LoaderEnded",
            seq: 2,
            at: 185,
            route: "project",
            key: Store.DataKey.make('query:demo/ProjectById:{"id":"42"}'),
            outcome: "success",
            millis: 85,
            origin: "server",
          })
          panel.event({
            _tag: "NavigationEnded",
            seq: 3,
            at: 190,
            navigation: NavigationId.make(1),
            outcome: "committed",
            screen: "Ready",
            origin: "server",
          })
          panel.snapshot(sampleSnapshot)

          yield* Effect.promise(() => new Promise((r) => setTimeout(r, 30)))

          const host = document.querySelector("[data-adeptus-devtools]")!
          const shadow = host.shadowRoot!
          // Verify adeptus-ui Tabs, SegmentedControl, Toolbar, Slider, Resizable, and native SVG namespace icons
          expect(shadow.querySelectorAll("[role='tab']").length).toBeGreaterThanOrEqual(5)
          expect(shadow.querySelectorAll("[role='radiogroup']").length).toBeGreaterThanOrEqual(2)
          expect(shadow.querySelectorAll("[role='toolbar']").length).toBeGreaterThanOrEqual(2)
          expect(shadow.querySelector(".nav-minimap")).not.toBeNull()
          const svg = shadow.querySelector("svg")
          expect(svg).not.toBeNull()
          expect(svg?.namespaceURI).toBe("http://www.w3.org/2000/svg")
          expect(shadow.textContent).toContain("INITIAL")
          expect(shadow.textContent).toContain("SSR")
          expect(shadow.textContent).toContain("Spans")
          expect(shadow.textContent).toContain("Fit navigation")

          // Verify Element X-Ray right pane with ancestor tree + conditional Render State + hidden badge
          panel.setPicked({
            selector: "div.detail-hero",
            tagName: "div",
            routeId: "project.edit",
            levelKind: "page",
            key: 'query:demo/ProjectById:{"id":"42"}',
            guarded: false,
            serviceKeys: ["app/Auth"],
            stale: true,
            builtFrom: [],
            dependents: [],
            screen: { handleId: "scr-1", routeId: "project.edit", realScreen: "Ready", override: "live" },
            ancestors: [
              {
                id: "tpl-1",
                kind: "layout",
                label: "project",
                ownsScreen: false,
                regions: [],
              },
              {
                id: "tpl-2",
                kind: "page",
                label: "project.edit",
                ownsScreen: true,
                template: {
                  handleId: "tpl-2",
                  routeId: "project.edit",
                  data: { title: "Atlas", active: true },
                  originalData: { title: "Atlas", active: true },
                  hasDataOverride: false,
                  params: { id: "42" },
                  search: {},
                },
                regions: [
                  {
                    handleId: "reg-1",
                    regionId: "r0-notes",
                    name: "notes",
                    realState: "Ready",
                    override: "live",
                    hidden: true,
                  },
                ],
              },
            ],
          })

          yield* Effect.promise(() => new Promise((r) => setTimeout(r, 30)))
          expect(shadow.textContent).toContain("div.detail-hero")
          expect(shadow.textContent).toContain("Render state")
          expect(shadow.textContent).toContain("notes")
          expect(shadow.textContent).toContain("hidden")
          expect(shadow.textContent).toContain("Data · project.edit")
          expect(shadow.querySelector("[role='switch']")).not.toBeNull()

          // Verify Effect Cause explorer renders typed Fail vs Die cleanly in Event pane
          panel.setPicked(null)
          panel.event({
            _tag: "LoaderEnded",
            seq: 3,
            at: 1120,
            route: "project.edit",
            key: Store.DataKey.make('query:demo/Project:{"id":"42"}'),
            outcome: "failure",
            millis: 120,
            cause: [{ kind: "fail", tag: "ProjectNotFound", message: "Project 42 does not exist" }],
          })
          yield* Effect.promise(() => new Promise((r) => setTimeout(r, 30)))
          expect(shadow.textContent).toContain("EFFECT CAUSE")
          expect(shadow.textContent).toContain("Typed Fail (E)")
          expect(shadow.textContent).toContain("ProjectNotFound")
        }),
      ),
    )
  })
})
