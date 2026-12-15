// A destination hears the keys made old while it is decided: those it read before
// they were made old, and that the screen did not show then, load again once it shows.
import { Effect, Layer, Option, PubSub, Schema } from "effect"
import { expect, it } from "vitest"
import { Route } from "../../src"
import { matchChain, rootsOf } from "../../src/core/route/Route"
import * as Expiries from "../../src/core/router/navigation/Expiries"
import { ExpiriesHeard } from "../../src/core/router/resources/ExpiredKeys"
import type { ExpiredBefore } from "../../src/core/router/resources/ExpiredKeys"
import { Refreshing } from "../../src/core/router/resources/Refresh"
import * as Matches from "../../src/core/router/screen/Matches"
import { matchOf } from "../../src/core/router/screen/Matches"
import * as Generations from "../../src/core/router/session/Generations"

const project = Route.define({ id: "project", params: Schema.Struct({ id: Schema.String }), load: () => Effect.void })
const tree = Route.tree([{ path: "/projects/:id", route: project }])

it("loads again what was made old after it was read and not shown, once", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const { identify } = yield* Matches.make
        const chain = identify(
          Option.getOrThrow(yield* matchChain(rootsOf(tree), new URL("https://app.test/projects/7"))),
        )
        const page = chain.page
        if (page._tag !== "Decoded") throw new Error("the address decodes")
        const madeOld = yield* PubSub.unbounded<ExpiredBefore>()
        let turns = 0
        const refreshed: Array<Parameters<Refreshing["Service"]["refreshBehind"]>[0]> = []
        const lifetimes = yield* Generations.make("")
        const services = Layer.mergeAll(
          Layer.succeed(ExpiriesHeard, { listenBeforeCommit: PubSub.subscribe(madeOld), turn: () => ++turns }),
          Layer.succeed(Refreshing, {
            refreshBehind: (request) =>
              Effect.sync(() => {
                refreshed.push(request)
              }),
          }),
          Layer.succeed(Generations.Lifetimes, lifetimes),
        )
        const forBranch = yield* Expiries.make().pipe(Effect.provide(services))
        const expiries = yield* forBranch([page])
        yield* expiries.listen()
        // Read at turn 1 (old later), at turn 2 (shown when made old), and at turn 4 (after).
        yield* expiries.receive("old")
        yield* expiries.receive("shown")
        const shown = [{ match: matchOf(page), keys: new Set(["shown"]) }]
        yield* PubSub.publish(madeOld, { keys: ["old", "shown", "later"], turn: 3, shown, operation: undefined })
        turns = 3
        yield* expiries.receive("later")
        yield* expiries.catchExpired
        yield* Effect.yieldNow
        expect(refreshed.map((request) => (request._tag === "Keys" ? [...request.keys] : []))).toEqual([["old"]])
        yield* expiries.catchExpired
        yield* Effect.yieldNow
        expect(refreshed).toHaveLength(1)
      }),
    ),
  ))
