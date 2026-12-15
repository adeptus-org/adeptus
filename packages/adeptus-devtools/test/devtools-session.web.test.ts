// @vitest-environment happy-dom
import { Effect, Exit, Option, Scope, Stream } from "effect"
import { constVoid } from "effect/Function"
import { expect, it, vi } from "vitest"
import { Journal, NavigationId, RouteId, RunId } from "@adeptus/core"
import { Store } from "@adeptus/core/advanced"
import { Dom } from "@adeptus/core/web"
import * as Activity from "../src/Activity"
import * as Channel from "../src/Channel"
import type * as ChannelProtocol from "../src/ChannelProtocol"
import * as Devtools from "../src/Devtools"

const navigation = NavigationId.make(1)
const events: ReadonlyArray<Journal.RouterEvent> = [
  { _tag: "NavigationStarted", seq: 1, at: 1, navigation, href: "/orders", kind: "push", by: "user" },
  {
    _tag: "LoaderEnded",
    seq: 2,
    at: 2,
    route: RouteId.make("orders"),
    key: Store.DataKey.make("orders"),
    outcome: "failure",
    millis: 1,
  },
  {
    _tag: "ActionRun",
    seq: 3,
    at: 3,
    run: RunId.make(1),
    route: "orders",
    href: "/orders",
    intent: "save",
    status: "error",
  },
  { _tag: "NavigationEnded", seq: 4, at: 4, navigation, outcome: "committed", screen: "Ready" },
]

it("counts each event and each failure from the journal as it arrives", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const counted = yield* Stream.runCollect(Activity.tally(Stream.fromIterable(events)))
      expect(counted.map(([, activity]) => activity)).toEqual([
        { events: 1, failures: 0 },
        { events: 2, failures: 1 },
        { events: 3, failures: 2 },
        { events: 4, failures: 2 },
      ])
    }),
  ))

it("advertises the tab's activity to a pop-out and hands it the panel while it is open", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const host = { BroadcastChannel: globalThis.BroadcastChannel }
        const journal = yield* Journal.RouterJournal
        for (const event of events) journal.record(event)
        const port = Option.getOrThrow(yield* Channel.openBroadcast("adeptus:session-test", host))
        let tabs: ReadonlyArray<ChannelProtocol.TabSummary> = []
        const popout = yield* Scope.make()
        yield* Channel.attachPopout(
          port,
          {
            onTabsChanged: (next) => {
              tabs = next
            },
            onHistory: constVoid,
            onEvent: constVoid,
            onSnapshot: constVoid,
            onDiff: constVoid,
            onImpacted: constVoid,
            onDockBack: constVoid,
          },
          { popoutId: "pop" },
        ).pipe(Scope.provide(popout))
        yield* Effect.promise(() =>
          vi.waitFor(() => expect(tabs).toEqual([expect.objectContaining({ eventCount: 4, failures: 2 })]), {
            interval: 10,
          }),
        )
        const shadow = () => document.querySelector("[data-adeptus-devtools]")?.shadowRoot
        // Selecting the tab claims it: the dock steps aside until the pop-out lets go.
        yield* Effect.promise(() =>
          vi.waitFor(() => expect(shadow()?.textContent).toContain("In another tab"), { interval: 10 }),
        )
        yield* Scope.close(popout, Exit.void)
        yield* Effect.promise(() =>
          vi.waitFor(() => expect(shadow()?.textContent).not.toContain("In another tab"), { interval: 10 }),
        )
      }).pipe(
        Effect.provide(Devtools.layer({ channel: "adeptus:session-test" })),
        Effect.provideService(Dom, { document: withBroadcast(document), base: () => new URL("https://test.local/") }),
      ),
    ),
  ))

/** happy-dom has no BroadcastChannel; Node's carries messages between instances in this process. */
function withBroadcast(doc: Document): Document {
  Object.defineProperty(doc.defaultView, "BroadcastChannel", { value: globalThis.BroadcastChannel, configurable: true })
  return doc
}
