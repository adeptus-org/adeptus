// @vitest-environment happy-dom
import { Duration, Effect, SubscriptionRef } from "effect"
import { TestClock } from "effect/testing"
import { NavigationId, ScreenId, type Journal } from "@adeptus/core"
import { Store } from "@adeptus/core/advanced"
import { afterEach, describe, expect, it, vi } from "vitest"
import { Overhead } from "../src/Overhead"
import * as Panel from "../src/Panel"
import { Timeline } from "../src/Timeline"
import { analyzeSession, findings } from "../src/Advisor"
import { BoundedLog } from "../src/BoundedLog"
import * as Controls from "../src/Controls"
import { buildGroups } from "../src/TimelineGroups"
import { isStep, TimelineIndex } from "../src/TimelineIndex"

const key = (n: number) => Store.DataKey.make(`query:demo/item:{"id":${n}}`)

/** One navigation of three rows: its start, a load that is sometimes slow or failing, its end. */
const navigation = (n: number): ReadonlyArray<Journal.RouterEvent> => {
  const id = NavigationId.make(n)
  const at = n * 1000
  return [
    { _tag: "NavigationStarted", seq: n * 10 + 1, at, navigation: id, href: `/item/${n}`, kind: "push", by: "user" },
    n % 3 === 0
      ? {
          _tag: "LoaderEnded",
          seq: n * 10 + 2,
          at: at + 50,
          route: "item",
          key: key(n),
          outcome: "failure",
          millis: 50,
        }
      : {
          _tag: "LoaderEnded",
          seq: n * 10 + 2,
          at: at + 300,
          route: "item",
          key: key(n),
          outcome: "success",
          millis: 100 + n * 20,
        },
    n % 4 === 0
      ? {
          _tag: "RenderPhaseRecorded",
          seq: 0,
          at: at + 310,
          phase: "dom-patch",
          plan: "update",
          label: "item",
          navigation: id,
          screenId: ScreenId.make(1),
          millis: 3,
          patches: 2,
          mutations: 0,
        }
      : {
          _tag: "NavigationEnded",
          seq: n * 10 + 3,
          at: at + 320,
          navigation: id,
          outcome: "committed",
          screen: "Ready",
        },
  ]
}

const services = (size: number) =>
  Panel.services({ document, controls: Controls.inert, mode: "docked", size, initialOpen: true, redaction: [] })

/** Logs of the recording read whole since the counter started: with 30 rows kept, those of 20
 * or more. A navigation, or the evidence of one of the advisor's checks, holds far fewer. */
const countCopies = () => {
  const items = Object.getOwnPropertyDescriptor(BoundedLog.prototype, "items")
  const read = items?.get
  if (read === undefined) throw new Error("BoundedLog.items is a getter")
  const copied = new Set<BoundedLog<unknown>>()
  vi.spyOn(BoundedLog.prototype, "items", "get").mockImplementation(function (this: BoundedLog<unknown>) {
    if (this.size >= 20) copied.add(this)
    return read.call(this)
  })
  return copied
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe("the index the views draw from", () => {
  it("matches the recording it follows, batch by batch, as old events leave it", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const timeline = yield* Timeline
          const { state } = yield* TimelineIndex
          for (let n = 1; n <= 12; n++) yield* timeline.ingestEvents(navigation(n))
          const entries = (yield* SubscriptionRef.get(timeline.entries)).items
          const events = (yield* SubscriptionRef.get(timeline.rawEvents)).items
          yield* Effect.promise(() =>
            vi.waitFor(() => expect(SubscriptionRef.getUnsafe(state).rows.items).toEqual(entries)),
          )
          const index = yield* SubscriptionRef.get(state)
          expect(index.steps.items).toEqual(entries.filter(isStep))
          expect(index.failures).toBe(entries.filter((e) => e.row.tone === "bad").length)
          expect([...index.kinds].filter(([, n]) => n > 0)).toEqual(
            [...Map.groupBy(entries, (e) => e.row.kind)].map(([kind, rows]) => [kind, rows.length]),
          )
          expect(findings(index.evidence, null)).toEqual(analyzeSession(events, null))
          // The operations that keep rows, each as a recount of the kept rows groups it.
          expect(index.groups.all().map((g) => g.items)).toEqual(buildGroups(entries).map((g) => g.items))
          expect(index.groups.count()).toBe(entries.length / 3)
        }).pipe(Effect.provide(services(18))),
      ),
    ))
})

describe("the timeline, scrubber and advisor", () => {
  it.each(["docked", "popout"] as const)("draw each batch without reading the whole recording in %s mode", (mode) =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const panel = yield* Panel.mount(
            document,
            { ...Controls.inert, command: vi.fn() },
            { open: true, mode, size: 30 },
          )
          const shadow = document.querySelector("[data-adeptus-devtools]")!.shadowRoot!
          const drawn = (n: number) =>
            vi.waitFor(() => {
              expect(shadow.querySelector(".scrub-info")?.textContent).toContain(`#${n * 10 + (n % 4 === 0 ? 2 : 3)}`)
              expect(shadow.textContent).toContain(`/item/${n}`)
            })
          for (let n = 1; n <= 12; n++) for (const event of navigation(n)) panel.event(event)
          yield* Effect.promise(() => drawn(12))
          const copied = countCopies()
          for (let n = 13; n <= 20; n++) {
            for (const event of navigation(n)) panel.event(event)
            yield* Effect.promise(() => drawn(n))
          }
          expect([...copied].map((log) => log.size)).toEqual([])
          // The advisor reads the kept loads: the slowest and the latest failure.
          expect(shadow.querySelector(".adv-pill")?.textContent).toContain("2 problems")
          // The scrubber steps through the kept rows only.
          expect(shadow.querySelectorAll(".tick-strip .tick, .nav-minimap .mini-nav").length).toBeLessThanOrEqual(30)
        }),
      ),
    ),
  )
})

describe("the panel's drawing time", () => {
  it("times a drawing from the first view drawn to the end of the task it runs in", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { reading, redrawing } = yield* Overhead
          redrawing()
          const until = performance.now() + 3
          while (performance.now() < until) redrawing()
          yield* Effect.promise(() => Promise.resolve())
          yield* TestClock.adjust(Duration.seconds(1))
          expect((yield* SubscriptionRef.get(reading)).drawMillis).toBeGreaterThanOrEqual(3)
        }).pipe(Effect.provide(services(10)), Effect.provide(TestClock.layer())),
      ),
    ))
})
