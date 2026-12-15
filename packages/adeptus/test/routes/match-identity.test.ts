// Every piece of the router tells a mounted match apart the same way, by the id the
// router gave it: two visits to one address are two matches, and a part of the screen
// belongs to the one it was mounted for, however it is copied. What is kept for a
// match (its owner, its level's services) is let go once nothing keeps it: no attempt
// holds it, and the screen on display does not show it.
import { Effect, Exit, Option, Schema, Scope } from "effect"
import { expect, it } from "vitest"
import { Route } from "../../src"
import type { MatchId } from "../../src/core/Ids"
import { matchChain, rootsOf } from "../../src/core/route/Route"
import type { Found } from "../../src/core/router/screen/State"
import * as Matches from "../../src/core/router/screen/Matches"
import { matchOf, sameAddress, sameMatch } from "../../src/core/router/screen/Matches"
import * as Generations from "../../src/core/router/session/Generations"
import * as MatchHolds from "../../src/core/router/session/MatchHolds"
import * as Owners from "../../src/core/router/session/Owners"

const project = Route.define({ id: "project", params: Schema.Struct({ id: Schema.String }), load: () => Effect.void })
const tree = Route.tree([{ path: "/projects/:id", route: project }])

/** A router's numbering of its matches, and a visit of an address: a match of its own. */
const numbered = Effect.map(
  Matches.make,
  ({ identify }) =>
    (path: string) =>
      Effect.map(matchChain(rootsOf(tree), new URL(path, "https://app.test")), (chain) => {
        const page = identify(Option.getOrThrow(chain)).page
        if (page._tag !== "Decoded") throw new Error(`${path} does not decode`)
        return page satisfies Found
      }),
)

/** Holds over a screen that shows the matches in `shown`, as a test moves it. */
const over = (shown: Set<MatchId>) => MatchHolds.make(() => shown)

it("tells two visits to one address apart, and a copy of a part from another match", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const visit = yield* numbered
        const lifetimes = yield* Generations.make("")
        const holds = over(new Set())
        const owners = Owners.make(lifetimes.generation, holds)
        const first = yield* visit("/projects/7")
        const again = yield* visit("/projects/7")
        expect(sameAddress(first, again)).toBe(true)
        expect(sameMatch(first, again)).toBe(false)
        expect(matchOf(again)).toBeGreaterThan(matchOf(first))
        yield* holds.hold(first, yield* Effect.scope)
        yield* holds.hold(again, yield* Effect.scope)
        const owner = owners.mountOwner(first)
        // A part drawn for the first visit, copied as the state is, and even sent and
        // cloned: still its match's, by its id.
        const part = structuredClone({ routeId: "project", matchId: first.matchId, params: first.params })
        expect(sameMatch(part, first)).toBe(true)
        expect(owners.liveOwner(part)).toEqual(Option.some(owner))
        // The second visit's, equal as it is, has no owner of the first.
        expect(Option.isNone(owners.liveOwner(again))).toBe(true)
        // A later answer for the match takes the turn of an earlier one.
        const earlier = owner.receive()
        const later = owner.receive()
        expect([earlier(), later()]).toEqual([false, true])
      }),
    ),
  ))

it("gives a match's owner up with the generation that mounted it", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const visit = yield* numbered
        const lifetimes = yield* Generations.make("alice")
        const holds = over(new Set())
        const owners = Owners.make(lifetimes.generation, holds)
        const found = yield* visit("/projects/7")
        yield* holds.hold(found, yield* Effect.scope)
        owners.mountOwner(found)
        yield* lifetimes.follow("bob")
        expect(Option.isNone(owners.liveOwner(found))).toBe(true)
      }),
    ),
  ))

it("lets a match's owner go once its attempt ends, unless the screen shows it", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const visit = yield* numbered
        const lifetimes = yield* Generations.make("")
        const shown = new Set<MatchId>()
        const holds = over(shown)
        const owners = Owners.make(lifetimes.generation, holds)
        const abandoned = yield* visit("/projects/1")
        const drawn = yield* visit("/projects/2")
        const attempts = [yield* Scope.make(), yield* Scope.make()]
        yield* holds.hold(abandoned, attempts[0])
        yield* holds.hold(drawn, attempts[1])
        owners.mountOwner(abandoned)
        owners.mountOwner(drawn)
        expect(holds.size()).toBe(2)

        // Held by its attempt, an owner stays whatever the screen shows.
        expect(Option.isSome(owners.liveOwner(abandoned))).toBe(true)
        // An attempt that draws nothing ends: what it mounted goes with it.
        yield* Scope.close(attempts[0], Exit.interrupt())
        expect(Option.isNone(owners.liveOwner(abandoned))).toBe(true)
        expect(holds.size()).toBe(1)

        // One whose screen is drawn ends: the screen keeps its match.
        shown.add(drawn.matchId)
        yield* Scope.close(attempts[1], Exit.void)
        expect(Option.isSome(owners.liveOwner(drawn))).toBe(true)

        // The screen moves on to another match: the next thing kept lets the old one go.
        shown.delete(drawn.matchId)
        const next = yield* visit("/projects/3")
        yield* holds.hold(next, yield* Effect.scope)
        owners.mountOwner(next)
        expect(Option.isNone(owners.liveOwner(drawn))).toBe(true)
        expect(holds.size()).toBe(1)
      }),
    ),
  ))

it("keeps a match two attempts hold until the last of them ends", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const visit = yield* numbered
        const holds = over(new Set())
        const levels = holds.byMatch<string>()
        const found = yield* visit("/projects/7")
        const [one, two] = [yield* Scope.make(), yield* Scope.make()]
        yield* holds.hold(found, one)
        yield* holds.hold(found, two)
        levels.set(found, "its level")
        yield* Scope.close(one, Exit.void)
        expect(levels.get(found)).toEqual(Option.some("its level"))
        yield* Scope.close(two, Exit.void)
        expect(Option.isNone(levels.get(found))).toBe(true)
        expect(holds.size()).toBe(0)
      }),
    ),
  ))
