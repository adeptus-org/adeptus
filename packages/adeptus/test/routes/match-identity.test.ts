// Every piece of the router tells a mounted match apart the same way: two visits to
// one address are two matches, and a part of the screen belongs to the one it was
// mounted for, however it is copied.
import { Effect, Option, Schema } from "effect"
import { expect, it } from "vitest"
import { Route } from "../../src"
import { matchChain, rootsOf } from "../../src/core/route/Route"
import type { Found } from "../../src/core/router/screen/State"
import { sameAddress, sameMatch } from "../../src/core/router/screen/Matches"
import * as Generations from "../../src/core/router/session/Generations"
import * as Owners from "../../src/core/router/session/Owners"

const project = Route.define({ id: "project", params: Schema.Struct({ id: Schema.String }), load: () => Effect.void })
const tree = Route.tree([{ path: "/projects/:id", route: project }])

const visit = (path: string) =>
  Effect.map(matchChain(rootsOf(tree), new URL(path, "https://app.test")), (chain) => {
    const page = Option.getOrThrow(chain).page
    if (page._tag !== "Decoded") throw new Error(`${path} does not decode`)
    return page satisfies Found
  })

it("tells two visits to one address apart, and a copy of a part from another match", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const lifetimes = yield* Generations.make("")
        const owners = Owners.make(lifetimes.generation)
        const first = yield* visit("/projects/7")
        const again = yield* visit("/projects/7")
        expect(sameAddress(first, again)).toBe(true)
        expect(sameMatch(first, again)).toBe(false)
        const owner = owners.mountOwner(first)
        // A part drawn for the first visit, copied as the state is: still its match's.
        const part = { ...{ routeId: "project", params: first.params } }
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
        const lifetimes = yield* Generations.make("alice")
        const owners = Owners.make(lifetimes.generation)
        const found = yield* visit("/projects/7")
        owners.mountOwner(found)
        yield* lifetimes.follow("bob")
        expect(Option.isNone(owners.liveOwner(found))).toBe(true)
      }),
    ),
  ))
