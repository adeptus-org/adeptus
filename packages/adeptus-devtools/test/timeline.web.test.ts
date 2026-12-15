// @vitest-environment happy-dom
import { Effect } from "effect"
import { type Journal, NavigationId, ScreenId } from "@adeptus/core"
import { Store } from "@adeptus/core/advanced"
import { expect, it, vi } from "vitest"
import * as Panel from "../src/Panel"
import { Kind } from "../src/Rows"
import { KIND_META } from "../src/ui/TraceColors"
import * as Controls from "../src/Controls"

it("shows the published screen and explains which page key changed in the inspector", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const panel = yield* Panel.mount(
          document,
          {
            ...Controls.inert,
          },
          { open: true, mode: "popout" },
        )
        const shadow = document.querySelector("[data-adeptus-devtools]")!.shadowRoot!
        const navigation = NavigationId.make(2)
        panel.event({
          _tag: "NavigationStarted",
          seq: 1,
          at: 1,
          navigation,
          href: "/?sat=terra",
          kind: "push",
          by: "user",
        })
        panel.event({
          _tag: "ScreenIdentityRecorded",
          seq: 0,
          at: 4,
          navigation,
          reason: "key-changed",
          previousScreenId: ScreenId.make(2),
          screenId: ScreenId.make(3),
          previousRoute: "monitor",
          nextRoute: "monitor",
          previousKey: Store.DataKey.make("sat:aura"),
          nextKey: Store.DataKey.make("sat:terra"),
        })
        panel.event({ _tag: "NavigationEnded", seq: 2, at: 6, navigation, outcome: "committed", screen: "Ready" })
        yield* Effect.promise(() =>
          vi.waitFor(() => {
            expect(shadow.querySelector(".span-name")?.textContent).toBe("Screen #2 → #3")
            expect(shadow.querySelector(".span-meta")?.textContent).toBe("key-changed")
            expect(shadow.querySelector(".span-row .span-bar")).toBeNull()
          }),
        )
        shadow.querySelector<HTMLButtonElement>(".span-row")!.click()
        yield* Effect.promise(() =>
          vi.waitFor(() => {
            const fields = Object.fromEntries(
              Array.from(shadow.querySelectorAll(".kv-grid .kv-k"), (label) => [
                label.textContent,
                label.nextElementSibling?.textContent,
              ]),
            )
            expect(fields).toMatchObject({
              "previous screen": "2",
              "next screen": "3",
              "previous key": "sat:aura",
              "next key": "sat:terra",
              "previous route": "monitor",
              "next route": "monitor",
              reason: "key-changed",
            })
            expect(shadow.querySelector(".measurement-scope")?.textContent).toContain("Local component state")
          }),
        )
      }),
    ),
  ))

it("shows sequence gaps as warnings and filters live channels independently", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const panel = yield* Panel.mount(
          document,
          {
            ...Controls.inert,
          },
          { open: true, mode: "popout" },
        )
        const shadow = document.querySelector("[data-adeptus-devtools]")!.shadowRoot!
        const live: typeof Journal.TransportRecorded.Type = {
          _tag: "TransportRecorded",
          seq: 0,
          transport: "websocket",
          route: "control",
          scopeId: 7,
          channelId: 2,
          attempt: 2,
          at: 1,
          phase: "reconnecting",
        }
        panel.event(live)
        panel.event({ ...live, at: 5, phase: "open", elapsedMs: 4 })
        yield* Effect.promise(() =>
          vi.waitFor(() => {
            const filters = Array.from(
              shadow.querySelectorAll(".dot-btn[aria-pressed=true] .dot-lbl"),
              (button) => button.textContent,
            )
            expect(filters).toEqual(Kind.literals.map((kind) => KIND_META[kind].label))
            expect(shadow.querySelectorAll(".span-row")).toHaveLength(2)
            expect(shadow.querySelector(".grp-ms")).toBeNull()
            expect(shadow.querySelector(".nav-group")?.textContent).not.toContain("0 messages")
          }),
        )
        shadow.querySelector<HTMLButtonElement>('.span-row[data-tone="good"]')!.click()
        yield* Effect.promise(() =>
          vi.waitFor(() => {
            const keys = Array.from(shadow.querySelectorAll(".kv-grid .kv-k"), (label) => label.textContent)
            expect(keys.filter((name) => name === "route")).toHaveLength(1)
            expect(keys.filter((name) => name === "took")).toHaveLength(1)
            expect(keys).not.toContain("elapsed (ms)")
          }),
        )
        panel.event({ ...live, at: 90, phase: "activity", messages: 0, replayed: 0, elapsedMs: 85 })
        yield* Effect.promise(() =>
          vi.waitFor(() => {
            expect(shadow.querySelector(".grp-ms")?.textContent).toBe("0 messages")
            expect(shadow.querySelector(".nav-group")?.textContent).toContain("0 messages · 0 replayed")
          }),
        )
        panel.event({ ...live, at: 100, phase: "gap", firstSequence: 2, lastSequence: 4, missing: 3 })
        panel.event({ ...live, at: 1000, phase: "activity", messages: 5, replayed: 1, elapsedMs: 900 })
        yield* Effect.promise(() =>
          vi.waitFor(() => {
            expect(shadow.querySelector(".grp-verb")?.textContent).toBe("WebSocket #2")
            expect(shadow.querySelector(".grp-href")?.textContent).toBe("control · scope #7")
            expect(shadow.querySelector(".grp-ms")?.textContent).toBe("5 messages")
            expect(shadow.querySelector('.span-row[data-tone="muted"]')?.textContent).toContain(
              "gap · 3 missing · #2–#4 · attempt 2",
            )
            expect(shadow.querySelector('.span-row[data-tone="bad"]')).toBeNull()
            expect(shadow.querySelector(".nav-group")?.textContent).toContain("5 messages · 1 replayed")
          }),
        )
        panel.event({ ...live, at: 1001, phase: "closed", elapsedMs: 996 })
        panel.event({ ...live, at: 1002, attempt: 3, phase: "reconnecting" })
        panel.event({ ...live, at: 1007, attempt: 3, phase: "open", elapsedMs: 5 })
        panel.event({ ...live, at: 2007, attempt: 3, phase: "activity", messages: 1, elapsedMs: 1000 })
        const search = shadow.querySelector<HTMLInputElement>(".search-box input")!
        search.value = "attempt=2"
        search.dispatchEvent(new Event("input", { bubbles: true }))
        yield* Effect.promise(() =>
          vi.waitFor(() => {
            expect(shadow.querySelector(".grp-ms")?.textContent).toBe("6 messages · channel total")
            expect(shadow.querySelector(".nav-group")?.textContent).not.toContain("attempt 3")
            expect(shadow.querySelector(".nav-group")?.textContent).toContain("5 messages · 1 replayed")
          }),
        )
        shadow.querySelector<HTMLButtonElement>('[title="Toggle live"]')!.click()
        yield* Effect.promise(() => vi.waitFor(() => expect(shadow.querySelector(".nav-group")).toBeNull()))
      }),
    ),
  ))

it("refreshes Advisor and disconnected status without visiting the waterfall again", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const panel = yield* Panel.mount(
          document,
          {
            ...Controls.inert,
          },
          { open: true, mode: "popout" },
        )
        const shadow = document.querySelector("[data-adeptus-devtools]")!.shadowRoot!
        const navigation = NavigationId.make(1)
        panel.event({ _tag: "NavigationStarted", seq: 1, at: 1, navigation, href: "/", kind: "reload", by: "initial" })
        panel.event({ _tag: "NavigationEnded", seq: 2, at: 10, navigation, outcome: "committed" })
        shadow.querySelector<HTMLButtonElement>('[title="Toggle Advisor diagnostics"]')!.click()
        yield* Effect.promise(() =>
          vi.waitFor(() => {
            expect(shadow.querySelector(".advisor-drawer")).not.toBeNull()
            expect(shadow.querySelectorAll(".span-row")).toHaveLength(1)
          }),
        )
        // Reconciliation preserves row identity even on a full redraw. Its click
        // handler, however, is rebound whenever the waterfall is described again.
        const row = shadow.querySelector<HTMLElement>(".span-row")!
        const rebind = vi.spyOn(row, "addEventListener")
        panel.snapshot({
          href: "/",
          screen: "Ready",
          pending: null,
          origin: null,
          levels: [],
          held: [],
          rules: [],
          optimistic: [],
          cache: ["first", "second"].map((key) => ({
            key,
            stale: true,
            freshLeftMillis: 0,
            usableLeftMillis: 30000,
            builtFrom: [],
            dependents: [],
            families: [],
            retained: true,
            version: "v1",
          })),
        })
        panel.setTabs([], "app", false, 1000)
        yield* Effect.promise(() =>
          vi.waitFor(() => {
            expect(shadow.querySelector(".advisor-title")?.textContent).toContain("2 cache entries")
            expect(shadow.querySelector(".lost-meta")?.textContent).toContain("2 events kept")
          }),
        )
        panel.setTabs([], "app", true, 2000)
        yield* Effect.promise(() => vi.waitFor(() => expect(shadow.querySelector(".lost-banner")).toBeNull()))
        expect(shadow.querySelector(".span-row")).toBe(row)
        expect(rebind).not.toHaveBeenCalled()
        panel.event({
          _tag: "LoaderEnded",
          seq: 3,
          at: 310,
          route: "city",
          key: Store.DataKey.make("city"),
          outcome: "success",
          millis: 300,
        })
        yield* Effect.promise(() =>
          vi.waitFor(() => {
            expect(shadow.querySelectorAll(".span-row")).toHaveLength(2)
            expect(shadow.querySelector(".advisor-drawer")?.textContent).toContain("city")
          }),
        )
        expect(rebind).toHaveBeenCalledTimes(1)
        rebind.mockRestore()
      }),
    ),
  ))

it("shows a deliberate omission without a failure badge and separates SSR work from the client wait", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const panel = yield* Panel.mount(
          document,
          {
            ...Controls.inert,
          },
          { open: false, mode: "docked" },
        )
        const shadow = document.querySelector("[data-adeptus-devtools]")!.shadowRoot!
        const late = {
          _tag: "LateEntrySettled",
          seq: 1,
          at: 107,
          key: Store.DataKey.make("query:orbit/spectrum:{}"),
          query: "orbit/spectrum",
          millis: 7,
        } as const
        panel.event({ ...late, outcome: "omitted", reason: "no-store", serverMillis: 260 })
        yield* Effect.promise(() =>
          vi.waitFor(() => {
            expect(shadow.querySelector(".launcher .count")?.textContent).toBe("1")
            expect(shadow.querySelector(".launcher .pill-bad")).toBeNull()
          }),
        )
        shadow.querySelector<HTMLButtonElement>(".launcher")!.click()
        yield* Effect.promise(() =>
          vi.waitFor(() => {
            expect(shadow.querySelector(".span-meta")?.textContent).toContain("omitted · no-store · SSR 260ms")
            expect(shadow.querySelector(".span-time")?.textContent).toBe("7ms")
          }),
        )
        shadow.querySelector<HTMLButtonElement>(".span-row")!.click()
        yield* Effect.promise(() =>
          vi.waitFor(() => {
            const detail = shadow.querySelector(".kv-grid")?.textContent
            expect(detail).toContain("client wait7ms")
            expect(detail).toContain("SSR read260ms")
            expect(detail).toContain("reasonno-store")
            expect(shadow.querySelector(".measurement-scope")?.textContent).toContain("withheld a no-store response")
          }),
        )
        shadow.querySelector<HTMLButtonElement>('[title="Close drawer"]')!.click()
        panel.event({ ...late, seq: 2, at: 108, outcome: "released" })
        panel.event({ ...late, seq: 3, at: 109, outcome: "omitted", reason: "encode" })
        yield* Effect.promise(() =>
          vi.waitFor(() => expect(shadow.querySelector(".launcher .pill-bad")?.textContent).toBe("2")),
        )
      }),
    ),
  ))

it("shows every unattributed interval and the distinct steps of initial adoption", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const panel = yield* Panel.mount(
          document,
          {
            ...Controls.inert,
          },
          { open: true, mode: "popout" },
        )
        const navigation = NavigationId.make(1)
        const href = "/city/lima"
        panel.event({ _tag: "NavigationStarted", seq: 1, at: 100, navigation, href, kind: "reload", by: "initial" })
        panel.event({
          _tag: "RouterPhaseRecorded",
          seq: 0,
          at: 104,
          navigation,
          phase: "views-queue",
          label: "page",
          fiberId: 12,
          millis: 2,
        })
        panel.event({
          _tag: "RouterPhaseRecorded",
          seq: 0,
          at: 109,
          navigation,
          phase: "views-prepare",
          label: "page",
          fiberId: 12,
          millis: 5,
        })
        panel.event({ _tag: "RouterPhaseRecorded", seq: 0, at: 119, navigation, phase: "screen-publish", millis: 4 })
        panel.event({ _tag: "NavigationEnded", seq: 2, at: 120, navigation, outcome: "committed" })
        panel.event({
          _tag: "HydrationDecided",
          seq: 0,
          at: 122,
          render: "doc",
          href,
          adopted: true,
          reason: "adopted",
          entries: 1,
          pending: 0,
        })
        panel.event({
          _tag: "RenderPhaseRecorded",
          seq: 0,
          at: 130,
          phase: "dom-patch",
          label: "weather-city",
          plan: "adopt",
          screenId: ScreenId.make(1),
          navigation,
          millis: 5,
          patches: 100,
          mutations: 0,
          listenerChanges: 4,
          refChanges: 2,
          cause: "initial",
        })
        panel.event({
          _tag: "ResourceReadRecorded",
          seq: 0,
          at: 1100,
          navigation,
          route: "weather-city",
          query: "weather/air",
          source: "network",
          resource: "air",
          fetchStatus: 200,
          millis: 10,
          outcome: "success",
          forced: true,
          storable: false,
          fiberId: 16,
        })
        const shadow = document.querySelector("[data-adeptus-devtools]")!.shadowRoot!
        yield* Effect.promise(() =>
          vi.waitFor(() => {
            expect(shadow.querySelector(".grp-ms")?.textContent).toBe("20ms")
            expect(shadow.querySelector(".milestone.commit")?.textContent).toContain("Logical commit +20ms")
            expect(shadow.querySelector(".milestone.hydration")?.textContent).toContain("+22ms")
            expect(shadow.querySelector(".milestone.adoption")?.textContent).toContain("+30ms")
            expect(shadow.querySelector(".after-commit")?.textContent).toContain("15ms")
            expect(shadow.querySelector(".gap-total")?.textContent).toContain("14ms")
            expect(shadow.querySelectorAll(".gap-segment")).toHaveLength(3)
            expect(shadow.querySelector(".gap-list")?.textContent).toContain("+19ms–25ms")
            expect(shadow.querySelector(".tail-count")?.textContent).toContain("4 listener changes · 2 ref changes")
            expect(shadow.querySelector<HTMLElement>(".span-bar")?.style.width).toBe("0.2%")
            expect(shadow.querySelector(".nav-group")?.textContent).toContain("Wait for view fiber")
            expect(shadow.querySelector(".nav-group")?.textContent).toContain("Prepare views")
            expect(shadow.querySelector(".nav-group")?.textContent).toContain("Publish screen")
          }),
        )
        const resource = Array.from(shadow.querySelectorAll<HTMLElement>(".span-row")).find(
          (row) => row.querySelector(".span-name")?.textContent === "air",
        )
        expect(resource?.textContent).toContain("query producer")
        expect(resource?.textContent).toContain("Fetch 200")
        expect(resource?.textContent).toContain("no-store")
        resource?.click()
        yield* Effect.promise(() =>
          vi.waitFor(() => {
            expect(shadow.querySelector(".kv-grid")?.textContent).toContain("weather/air")
            expect(shadow.querySelector(".measurement-scope")?.textContent).toContain("resource read")
          }),
        )
        shadow.querySelector<HTMLButtonElement>('[title="Toggle router"]')!.click()
        yield* Effect.promise(() =>
          vi.waitFor(() => {
            expect(shadow.querySelector(".nav-group")?.textContent).not.toContain("Prepare views")
            expect(shadow.querySelectorAll(".gap-segment")).toHaveLength(3)
          }),
        )
      }),
    ),
  ))

it("keeps measured delay, render counters and navigation headers visible together", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const panel = yield* Panel.mount(
          document,
          {
            ...Controls.inert,
          },
          { open: true, mode: "popout" },
        )
        const navigation = NavigationId.make(2)
        panel.event({
          _tag: "NavigationStarted",
          seq: 1,
          at: 100,
          navigation,
          href: "/city/lima",
          kind: "push",
          by: "user",
        })
        panel.event({
          _tag: "LoaderEnded",
          seq: 2,
          at: 340,
          route: "weather-city",
          key: Store.DataKey.make("city"),
          outcome: "success",
          millis: 240,
          simulatedMillis: 180,
          simulatedWaits: [{ ruleId: "city-latency", kind: "delay", millis: 180 }],
        })
        panel.event({
          _tag: "RenderPhaseRecorded",
          seq: 0,
          at: 365,
          phase: "dom-patch",
          label: "weather-city",
          plan: "mount",
          screenId: ScreenId.make(2),
          navigation,
          millis: 15,
          patches: 251,
          mutations: 12,
        })
        panel.event({
          _tag: "RenderPhaseRecorded",
          seq: 3,
          at: 370,
          phase: "view-transition",
          label: "outlet",
          millis: 30,
        })
        panel.event({ _tag: "NavigationEnded", seq: 4, at: 371, navigation, outcome: "committed" })
        panel.snapshot({
          href: "/city/lima",
          screen: "Ready",
          pending: null,
          origin: null,
          levels: [],
          cache: [],
          held: [],
          rules: [],
          optimistic: [],
        })
        const shadow = document.querySelector("[data-adeptus-devtools]")!.shadowRoot!
        yield* Effect.promise(() =>
          vi.waitFor(() => {
            expect(shadow.querySelector<HTMLElement>(".span-bar-sim")?.style.width).toBe("75%")
            expect(shadow.querySelector<HTMLElement>(".span-bar-sim")?.title).toContain("city-latency · delay · 180ms")
            expect(shadow.querySelector(".tail-head")?.textContent).toContain("30ms")
            expect(shadow.querySelector(".tail-count")?.textContent).toBe(
              "1 draw · 251 elements visited · 12 mutation records",
            )
          }),
        )
        shadow.querySelector<HTMLButtonElement>('[title="Toggle nav"]')!.click()
        yield* Effect.promise(() =>
          vi.waitFor(() => {
            expect(shadow.querySelector('[title="Toggle nav"]')?.classList.contains("on")).toBe(false)
            expect(shadow.querySelector(".grp-href")?.textContent).toBe("/city/lima")
            expect(shadow.querySelector(".grp-pill")?.textContent).toContain("committed")
            expect(shadow.querySelector(".grp-ms")?.textContent).toBe("271ms")
          }),
        )
      }),
    ),
  ))

it("folds adjacent DOM work, reveals search hits and preserves the unfiltered selection", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const panel = yield* Panel.mount(
          document,
          {
            ...Controls.inert,
          },
          { open: true, mode: "popout" },
        )
        const navigation = NavigationId.make(2)
        panel.event({
          _tag: "NavigationStarted",
          seq: 1,
          at: 20,
          navigation,
          kind: "reload",
          by: "initial",
          href: "/city/zurich",
        })
        const data = {
          _tag: "RenderPhaseRecorded",
          seq: 0,
          phase: "dom-patch",
          plan: "update",
          navigation,
          screenId: ScreenId.make(1),
          millis: 2,
          mutations: 0,
        } as const
        panel.event({ ...data, label: "city", at: 22, patches: 439 })
        panel.event({ ...data, label: "air", at: 30, patches: 291 })
        const shadow = document.querySelector("[data-adeptus-devtools]")!.shadowRoot!
        const button = (selector: string) => shadow.querySelector<HTMLButtonElement>(selector)!
        const search = (q: string) => {
          const input = shadow.querySelector<HTMLInputElement>(".search-box input")!
          input.value = q
          input.dispatchEvent(new Event("input", { bubbles: true }))
        }
        const wait = (check: () => void) => Effect.promise(() => vi.waitFor(check))
        yield* wait(() => expect(shadow.querySelectorAll(".span-row")).toHaveLength(2))
        expect(shadow.querySelector(".span-row .span-chip")).toBeNull()
        expect(shadow.querySelector(".branch-name")?.textContent).toBe("DOM updates")
        expect(shadow.querySelector(".branch-row .span-time")?.textContent).toBe("+10ms")
        const marks = Array.from(shadow.querySelectorAll<HTMLElement>(".branch-mark"), (e) => [
          e.style.left,
          e.style.width,
        ])
        expect(marks).toEqual([
          ["0%", "20%"],
          ["80%", "20%"],
        ])
        button(".span-row:last-of-type").click()
        yield* wait(() => expect(shadow.querySelector(".draw-value")?.textContent).toBe("291"))
        button(".branch-row").click()
        yield* wait(() => expect(button(".branch-row").getAttribute("aria-expanded")).toBe("false"))
        expect(shadow.querySelector(".span-row")).toBeNull()
        search("air")
        yield* wait(() => expect(shadow.querySelector(".span-row.selected .span-name")?.textContent).toBe("air"))
        expect(shadow.querySelectorAll(".span-row")).toHaveLength(1)
        search("")
        yield* wait(() => expect(shadow.querySelector(".span-row")).toBeNull())
        button(".fold-all").click()
        yield* wait(() => expect(shadow.querySelectorAll(".span-row")).toHaveLength(2))
        expect(shadow.querySelector(".span-row.selected .span-name")?.textContent).toBe("air")
        button(".fold-all").click()
        yield* wait(() => expect(shadow.querySelector(".span-row")).toBeNull())
        expect(shadow.querySelector(".draw-value")?.textContent).toBe("291")
      }),
    ),
  ))

it("shows the response delivered by Fetch separately from the matched origin and representation", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const panel = yield* Panel.mount(
          document,
          {
            ...Controls.inert,
          },
          { open: true, mode: "popout" },
        )
        const shadow = document.querySelector("[data-adeptus-devtools]")!.shadowRoot!
        const read: typeof Journal.HttpReadRecorded.Type = {
          _tag: "HttpReadRecorded",
          at: 1,
          seq: 0,
          route: "lab",
          cacheLayer: "browser",
          fetchStatus: 200,
          originStatus: 304,
          representation: "reused",
        }
        panel.event(read)
        panel.event({ ...read, at: 4000, originStatus: null, representation: "unobserved" })
        yield* Effect.promise(() =>
          vi.waitFor(() => {
            const rows = shadow.querySelectorAll(".span-row")
            expect(rows).toHaveLength(2)
            expect(rows[0].textContent).toContain("Fetch 200")
            expect(rows[0].textContent).toContain("Origin 304")
            expect(rows[1].textContent).toContain("Origin unobserved")
            expect(shadow.querySelector(".grp-ms")).toBeNull()
          }),
        )
        shadow.querySelector<HTMLButtonElement>(".span-row")!.click()
        yield* Effect.promise(() =>
          vi.waitFor(() => {
            const fields = Object.fromEntries(
              Array.from(shadow.querySelectorAll(".kv-grid .kv-k"), (label) => [
                label.textContent,
                label.nextElementSibling?.textContent,
              ]),
            )
            expect(fields).toMatchObject({
              "HTTP cache": "browser",
              "Fetch status": "200",
              "origin status": "304",
              representation: "reused",
            })
            expect(shadow.querySelector(".measurement-scope")?.textContent).toContain("independently observed")
          }),
        )
      }),
    ),
  ))

it("shows a state diff that arrives after the event was selected", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        // The pop-out's diffs come from the tab later: none yet, then one.
        const arrived: Array<{ readonly path: string; readonly before: string; readonly after: string }> = []
        const panel = yield* Panel.mount(
          document,
          {
            ...Controls.inert,
            diffAt: () => [...arrived],
          },
          { open: true, mode: "popout" },
        )
        const shadow = document.querySelector("[data-adeptus-devtools]")!.shadowRoot!
        const navigation = NavigationId.make(4)
        panel.event({ _tag: "NavigationStarted", seq: 1, at: 1, navigation, href: "/late", kind: "push", by: "user" })
        panel.event({ _tag: "NavigationEnded", seq: 2, at: 6, navigation, outcome: "committed", screen: "Ready" })
        yield* Effect.promise(() => vi.waitFor(() => expect(shadow.querySelector(".span-row")).not.toBeNull()))
        shadow.querySelector<HTMLButtonElement>(".span-row")!.click()
        yield* Effect.promise(() => vi.waitFor(() => expect(shadow.querySelector(".kv-grid")).not.toBeNull()))
        expect(shadow.textContent).not.toContain("STATE AT")
        arrived.push({ path: "screen.href", before: "/", after: "/late" })
        panel.refreshDiff()
        yield* Effect.promise(() => vi.waitFor(() => expect(shadow.textContent).toContain("STATE AT #")))
      }),
    ),
  ))

it("draws only the latest operations of a long session until earlier ones are asked for", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const panel = yield* Panel.mount(document, Controls.inert, { open: true, mode: "popout" })
        const shadow = document.querySelector("[data-adeptus-devtools]")!.shadowRoot!
        for (let n = 1; n <= 60; n++) {
          const navigation = NavigationId.make(n)
          panel.event({
            _tag: "NavigationStarted",
            seq: n * 2 - 1,
            at: n * 10,
            navigation,
            href: `/page/${n}`,
            kind: "push",
            by: "user",
          })
          panel.event({
            _tag: "NavigationEnded",
            seq: n * 2,
            at: n * 10 + 5,
            navigation,
            outcome: "committed",
            screen: "Ready",
          })
        }
        const groups = () => shadow.querySelectorAll(".nav-group")
        yield* Effect.promise(() => vi.waitFor(() => expect(groups()).toHaveLength(50)))
        expect(groups()[0]?.textContent).toContain("/page/11")
        const earlier = shadow.querySelector<HTMLButtonElement>(".show-earlier")!
        expect(earlier.textContent).toContain("Show 10 earlier operations")
        earlier.click()
        yield* Effect.promise(() => vi.waitFor(() => expect(groups()).toHaveLength(60)))
        expect(shadow.querySelector(".show-earlier")).toBeNull()
      }),
    ),
  ))
