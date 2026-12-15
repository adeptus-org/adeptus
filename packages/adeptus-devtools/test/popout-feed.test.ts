import { Effect } from "effect"
import { TestClock } from "effect/testing"
import type { Inspector, Journal } from "@adeptus/core"
import { expect, it, vi } from "vitest"
import { popoutFeed } from "../src/PopoutFeed"

const sample = (at: number): Journal.RouterEvent => ({
  _tag: "RouterPhaseRecorded",
  seq: 0,
  at,
  phase: "views-queue",
  millis: 1,
})

it("coalesces channel tasks from the first arrival, isolating tab histories and cancelling on close", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const panel = { event: vi.fn(), replaceEvents: vi.fn(), snapshot: vi.fn(), setTabs: vi.fn() }
      const snapshot: Inspector.RouterInspectionSnapshot = {
        href: "/",
        screen: "Ready",
        pending: null,
        origin: null,
        levels: [],
        cache: [],
        optimistic: [],
        held: [],
        rules: [],
      }
      yield* Effect.scoped(
        Effect.gen(function* () {
          const feed = yield* popoutFeed(panel, "old")
          feed.onEvent(sample(1))
          feed.onSnapshot(snapshot)
          yield* TestClock.adjust(30)
          feed.onTabsChanged([], "next", true, 2)
          feed.onHistory([sample(2)], null)
          feed.onEvent(sample(3))
          expect(panel.replaceEvents).not.toHaveBeenCalled()
          yield* TestClock.adjust(20)
          expect(panel.event).not.toHaveBeenCalled()
          expect(panel.snapshot).not.toHaveBeenCalled()
          expect(panel.replaceEvents).toHaveBeenCalledExactlyOnceWith([sample(2), sample(3)])
          expect(panel.setTabs).toHaveBeenCalledExactlyOnceWith([], "next", true, 2)
          feed.onEvent(sample(4))
          feed.onSnapshot(snapshot)
          feed.onSnapshot({ ...snapshot, href: "/new" })
          yield* TestClock.adjust(50)
          expect(panel.snapshot).toHaveBeenCalledExactlyOnceWith({ ...snapshot, href: "/new" })
          expect(panel.event).toHaveBeenCalledExactlyOnceWith(sample(4))
          feed.onEvent(sample(5))
        }),
      )
      yield* TestClock.adjust(100)
      expect(panel.event).toHaveBeenCalledTimes(1)
    }).pipe(Effect.provide(TestClock.layer())),
  ))
