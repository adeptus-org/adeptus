// @vitest-environment happy-dom
import { Effect, SubscriptionRef } from "effect"
import { RunId } from "@adeptus/core"
import { expect, it, vi } from "vitest"
import * as Bridge from "../src/Bridge"
import * as Panel from "../src/Panel"
import { Timeline } from "../src/Timeline"
import { matchesEntry } from "../src/Measurements"
import { collapseSpans } from "../src/Trace"
import * as Commands from "../src/Commands"
import * as Controls from "../src/Controls"

const pending = {
  _tag: "ActionRun",
  seq: 1,
  at: 1,
  operationId: "submit-7",
  run: RunId.make(7),
  intent: "save",
  route: "edit",
  href: "/edit",
  status: "pending",
} as const
const server = {
  totalMs: 20,
  phases: [
    { phase: "validation", startMs: 1, durationMs: 2 },
    { phase: "handler", startMs: 4, durationMs: 14 },
    { phase: "database", startMs: 6, durationMs: 5 },
    { phase: "release", startMs: 19, durationMs: 0 },
  ],
} as const
const done = { ...pending, seq: 2, at: 51, status: "done", server } as const
const controls = () => ({ ...Controls.inert, command: vi.fn() })

it("removes form values before retention and transport while leaving the original replay untouched", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const raw = { ...pending, fields: { password: "secret" } }
      const safe = { ...pending, fieldsRedacted: true }
      const timeline = yield* Timeline
      for (const ingest of [timeline.ingestEvents, timeline.replaceEvents]) {
        yield* ingest([raw, done])
        expect((yield* SubscriptionRef.get(timeline.rawEvents)).items).toEqual([safe, done])
        const entries = (yield* SubscriptionRef.get(timeline.entries)).items
        expect(entries.map((e) => e.raw)).toEqual([safe, done])
        expect(entries.filter((e) => matchesEntry(e, "phase=database")).map((e) => e.raw)).toEqual([done])
      }
      const send = vi.fn()
      const bridge = Bridge.attach({ send, on: vi.fn(), off: vi.fn() }, vi.fn(), Commands.noTools)
      bridge.sendEvent(raw)
      bridge.dispose()
      expect(send).toHaveBeenCalledWith(expect.any(String), safe)
      expect(raw.fields.password).toBe("secret")
    }).pipe(
      Effect.provide(
        Panel.services({
          document,
          controls: controls(),
          mode: "popout",
          size: 10,
          initialOpen: true,
          redaction: [],
        }),
      ),
    ),
  ))

it("uses the client clock for the action and still reports server timing when the start has expired", () => {
  expect(collapseSpans([pending, done]).spans).toMatchObject([{ durationMs: 50, shape: "bar", raw: [pending, done] }])
  expect(collapseSpans([done]).spans).toMatchObject([
    { durationMs: 0, shape: "diamond", chips: [{ text: "Server 20ms" }, { text: "run 7" }] },
  ])
})

it.each([
  { mode: "popout", selector: ".detail-col" },
  { mode: "docked", selector: ".ev-detail" },
] as const)("shows server phases on independent tracks in the action chain in $mode", ({ mode, selector }) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const panel = yield* Panel.mount(document, controls(), { open: true, mode })
        const shadow = document.querySelector("[data-adeptus-devtools]")!.shadowRoot!
        panel.event(pending)
        panel.event(done)
        const row = () => shadow.querySelector<HTMLElement>(".span-row")
        yield* Effect.promise(() => vi.waitFor(() => expect(row()?.textContent).toContain("Server 20ms")))
        row()!.click()
        yield* Effect.promise(() =>
          vi.waitFor(() => expect(shadow.querySelector(`${selector} .server-phases`)).not.toBeNull()),
        )

        const detail = shadow.querySelector(selector)!
        expect(detail.querySelector(".kv-grid")?.textContent).toContain("client total50ms")
        expect(detail.querySelector(".server-heading .server-time")?.textContent).toBe("20ms")
        expect(detail.querySelector(".causal-steps")?.textContent).toContain("ActionRun · done · Server 20ms")
        expect(Array.from(detail.querySelectorAll(".server-name"), (el) => el.textContent)).toEqual([
          "Input validation",
          "Action handler",
          "Database",
          "Resource release",
        ])
        const track = (phase: string) => detail.querySelector<HTMLElement>(`[data-phase="${phase}"] .server-mark`)!
        expect(track("handler").style.left).toBe("20%")
        expect(track("handler").style.width).toBe("70%")
        expect(track("database").style.left).toBe("30%")
        expect(track("database").style.width).toBe("25%")
        expect(track("release").style.width).toBe("0%")
      }),
    ),
  ),
)
