// Drive the client through its normal hydration, navigation and history paths.
// A single deferred no-store answer may serve several bindings on one screen.
import {
  Cause,
  Deferred,
  Effect,
  Layer,
  Match,
  Option,
  Queue,
  Schema,
  SchemaGetter,
  Scope,
  Stream,
  SubscriptionRef,
} from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Query, Route, Router, Session } from "../../src"
import { Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import type { LateEntry } from "../../src/internal"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

const environment = Layer.merge(headless, layerMemory)
const run = <E>(test: Effect.Effect<void, E, Scope.Scope | Layer.Success<typeof environment>>) =>
  test.pipe(Effect.scoped, Effect.provide(environment))

const away = Route.define({ id: "away", load: () => Effect.succeed("away") })

const open = Effect.fnUntraced(function* (
  options: {
    readonly policy?: "default" | "client"
    readonly buffered?: boolean
    readonly pauseDecode?: boolean
    readonly previous?: boolean
  } = {},
) {
  const decoding = yield* Deferred.make<void>()
  const resume = yield* Deferred.make<void>()
  const drained = yield* Deferred.make<void>()
  // In the buffered case, hold the route loader until its final frame has
  // passed through hydration, before the page can start either binding.
  const title = Query.define("late/title", {
    success: Schema.String,
    fetch: () => Effect.as(Effect.when(Deferred.await(drained), Effect.succeed(options.buffered === true)), "book"),
  })
  const calls = { fetch: 0, decode: 0 }
  const cover = Query.define("late/cover", {
    success: Schema.String.pipe(
      Schema.decodeTo(Schema.String, {
        decode: SchemaGetter.transformEffect((value) =>
          Effect.gen(function* () {
            calls.decode++
            yield* Deferred.succeed(decoding, undefined)
            yield* Effect.when(Deferred.await(resume), Effect.succeed(options.pauseDecode === true))
            return value
          }),
        ),
        encode: SchemaGetter.transform((value) => value),
      }),
    ),
    freshness: "http",
    fetch: (_, context) =>
      Effect.sync(() => {
        calls.fetch++
        context.respond(new Headers({ "cache-control": "private, no-store" }))
        return "client"
      }),
  })
  const bind = (title: string) =>
    Match.value({ title, policy: options.policy }).pipe(
      Match.whenOr({ title: "local" }, { policy: "client" }, () => Route.query(cover, {}, { delivery: "client" })),
      Match.when({ policy: "default" }, () => Route.query(cover, {})),
      Match.orElse(() => Route.query(cover, {}, { delivery: "hydrate-no-store" })),
    )
  const page = Route.define({
    id: "page",
    query: () => Route.query(title, {}),
    persist: true,
    resources: ({ data }) => ({ large: bind(data), thumb: bind(data) }),
  })
  const key = yield* cover.keyOfEffect({})
  const query = cover.definition.name
  const render = "book",
    identity = ""
  const frame: LateEntry = {
    render,
    identity,
    entry: { key, query, lifetime: { freshFor: 0, usableFor: 0 }, result: { _tag: "Once", value: "server" } },
  }
  const queue = yield* Queue.unbounded<LateEntry, Cause.Done>()
  const finish = Effect.andThen(Queue.end(queue), Deferred.await(drained))
  const late = Stream.fromQueue(queue).pipe(Stream.ensuring(Deferred.succeed(drained, undefined)))
  if (options.buffered) {
    yield* Queue.offer(queue, frame)
    yield* Queue.end(queue)
  }
  const previous = { key, value: "previous", usableUntil: null }
  const memory = yield* Navigation.makeMemory("https://app.test/", {
    state: options.previous ? { adeptus: { resources: { large: previous, thumb: previous } } } : undefined,
  })
  if (options.previous) {
    const store = yield* Store.Store
    yield* store.adopt(key, previous.value, {
      lifetime: { freshFor: 60_000, usableFor: null },
      schema: cover.definition.success,
    })
  }
  const router = yield* Router.make({
    routes: Route.tree([
      { path: "/", route: page },
      { path: "/away", route: away },
    ]),
    hydrate: { render, identity, entries: [], pending: [{ key, query }], late },
  }).pipe(Effect.provideService(Navigation.Navigation, memory.backend))
  yield* router.firstScreen
  const ready = (value: string) =>
    Effect.promise(() =>
      expect
        .poll(() => router.snapshot().screen)
        .toMatchObject({
          routeId: "page",
          resources: { large: { _tag: "Ready", value }, thumb: { _tag: "Ready", value } },
        }),
    )
  const unretained = Effect.gen(function* () {
    expect(router.store.peek(key)).toEqual(Option.none())
    expect(yield* router.store.holds(key, cover.definition.success)).toBe(false)
    expect(memory.state()).toHaveProperty(["adeptus", "data", "value"], "book")
    expect(memory.state()).not.toHaveProperty(["adeptus", "resources", "large"])
    expect(memory.state()).not.toHaveProperty(["adeptus", "resources", "thumb"])
  })
  const titleKey = Store.key(yield* title.keyOfEffect({}), Schema.String)
  return {
    router,
    titleKey,
    key,
    frame,
    queue,
    finish,
    ready,
    calls,
    decoding,
    resume,
    unretained,
    schema: cover.success,
  }
})

const withInput = Effect.fnUntraced(function* (frame: LateEntry, exposure: "exact" | "private") {
  const input = Query.define("late/input", { success: Schema.String, fetch: () => Effect.succeed("input") })
  const key = yield* input.keyOfEffect({})
  const observes = exposure === "exact" ? { keys: [key] } : { queries: [input.definition.name] }
  const answer: LateEntry = {
    ...frame,
    entry: { ...frame.entry, result: { _tag: "Once", value: "server", observes } },
  }
  return { answer, key }
})

describe("one-shot resource delivery", () => {
  it.effect.each([true, false])(
    "shares one decode, keeps no copy, and reads afresh on Back (buffered=%s)",
    (buffered) =>
      run(
        Effect.gen(function* () {
          const { router, frame, queue, ready, calls, unretained } = yield* open({ buffered })
          if (!buffered) {
            expect(router.snapshot().screen).toMatchObject({
              resources: { large: { _tag: "Loading" }, thumb: { _tag: "Loading" } },
            })
            yield* Queue.offer(queue, frame)
          }
          yield* ready("server")
          expect(calls).toEqual({ fetch: 0, decode: 1 })
          yield* unretained
          yield* router.navigate("/away")
          yield* router.back
          yield* ready("client")
          expect(calls.fetch).toBe(1)
        }),
      ),
  )

  it.effect("revokes older copies in memory and in the history entry", () =>
    run(
      Effect.gen(function* () {
        const { router, frame, queue, ready, calls, unretained } = yield* open({ previous: true })
        // Commit catches up pending writes. The pre-reservation value must stay hidden.
        expect(router.snapshot().screen).toMatchObject({
          resources: { large: { _tag: "Loading" }, thumb: { _tag: "Loading" } },
        })
        yield* Queue.offer(queue, frame)
        yield* ready("server")
        expect(calls.fetch).toBe(0)
        yield* unretained
      }),
    ),
  )

  it.effect("withdraws consent when the same key is rebound for a client-only read", () =>
    run(
      Effect.gen(function* () {
        const { router, titleKey, frame, queue, finish, ready } = yield* open()
        yield* router.store.set(titleKey, "local")
        yield* Effect.promise(() => expect.poll(() => router.snapshot().screen).toMatchObject({ data: "local" }))
        const seen: string[] = []
        const unsubscribe = router.subscribe(({ screen }) => {
          if (screen._tag === "Ready" && screen.routeId === "page" && screen.resources.large._tag === "Ready") {
            seen.push(screen.resources.large.value)
          }
        })
        yield* Effect.addFinalizer(() => Effect.sync(unsubscribe))
        yield* Queue.offer(queue, frame)
        yield* finish
        yield* ready("client")
        expect(seen).not.toContain("server")
      }),
    ),
  )

  it.effect.each([{ identity: "not-this-session" }, { render: "not-this-render" }])(
    "ignores a foreign frame %o",
    (foreign) =>
      run(
        Effect.gen(function* () {
          const { frame, queue, finish, ready, calls } = yield* open()
          yield* Queue.offer(queue, { ...frame, ...foreign })
          yield* finish
          yield* ready("client")
          expect(calls.decode).toBe(0)
        }),
      ),
  )

  it.effect.each(["default", "client"] as const)("refuses a one-shot frame without client consent (%s)", (policy) =>
    run(
      Effect.gen(function* () {
        const { frame, queue, finish, ready, calls } = yield* open({ policy })
        yield* Queue.offer(queue, frame)
        yield* finish
        yield* ready("client")
        expect(calls.decode).toBe(0)
      }),
    ),
  )

  it.effect("a session change during decode discards the previous session's answer", () =>
    run(
      Effect.gen(function* () {
        const session = yield* SubscriptionRef.make("")
        const { router, frame, queue, ready, decoding, resume } = yield* open({ pauseDecode: true }).pipe(
          Effect.provide(Session.fromRef(session)),
        )
        const seen: unknown[] = []
        const unsubscribe = router.subscribe(({ screen }) => {
          if (screen._tag === "Ready" && screen.routeId === "page" && screen.resources.large._tag === "Ready") {
            seen.push(screen.resources.large.value)
          }
        })
        yield* Effect.addFinalizer(() => Effect.sync(unsubscribe))
        yield* Queue.offer(queue, frame)
        yield* Deferred.await(decoding)
        yield* SubscriptionRef.set(session, "another")
        yield* Deferred.succeed(resume, undefined)
        yield* ready("client")
        expect(seen).not.toContain("server")
      }),
    ),
  )

  it.effect("a frame arriving after departure cannot satisfy a later visit to the same key", () =>
    run(
      Effect.gen(function* () {
        const { router, frame, queue, finish, ready, calls } = yield* open()
        yield* router.navigate("/away")
        yield* Queue.offer(queue, frame)
        yield* finish
        expect(router.snapshot().screen.routeId).toBe("away")
        yield* router.back
        yield* ready("client")
        expect(calls.decode).toBe(0)
      }),
    ),
  )

  it.effect("a pending reservation invalidated by the client cannot answer after the refresh", () =>
    run(
      Effect.gen(function* () {
        const { router, key, frame, queue, finish, ready, calls } = yield* open()
        yield* router.store.expire([key])
        yield* ready("client")
        yield* Queue.offer(queue, frame)
        yield* finish
        expect(calls).toEqual({ fetch: 1, decode: 0 })
        expect(router.snapshot().screen).toMatchObject({
          resources: { large: { value: "client" }, thumb: { value: "client" } },
        })
      }),
    ),
  )

  it.effect.each(["exact", "private"] as const)(
    "discards a frame when an input expired before it arrived (%s)",
    (exposure) =>
      run(
        Effect.gen(function* () {
          const { router, frame, queue, ready, calls } = yield* open()
          const { answer, key } = yield* withInput(frame, exposure)
          yield* router.store.expire([key])
          yield* Queue.offer(queue, answer)
          yield* ready("client")
          expect(calls).toEqual({ fetch: 1, decode: 0 })
        }),
      ),
  )

  it.effect.each(["exact", "private"] as const)(
    "refreshes the active bindings when an input changes (%s)",
    (exposure) =>
      run(
        Effect.gen(function* () {
          const { router, frame, queue, ready, calls } = yield* open()
          const { answer, key } = yield* withInput(frame, exposure)
          yield* Queue.offer(queue, answer)
          yield* ready("server")
          yield* router.store.adopt(key, "updated", { lifetime: { freshFor: 60_000, usableFor: null } })
          yield* ready("client")
          expect(calls.fetch).toBe(1)
        }),
      ),
  )

  it.effect("a newer local write during decode survives and supplies both bindings", () =>
    run(
      Effect.gen(function* () {
        const { router, key, frame, queue, ready, calls, decoding, resume, schema } = yield* open({ pauseDecode: true })
        yield* Queue.offer(queue, frame)
        yield* Deferred.await(decoding)
        // A write with positive freshness must win without revalidation. A naked
        // Store.set over a missing entry would be stale immediately.
        yield* router.store.adopt(key, "newer", { lifetime: { freshFor: 60_000, usableFor: null }, schema })
        yield* Deferred.succeed(resume, undefined)
        yield* ready("newer")
        expect(Option.getOrThrow(router.store.peek(key)).data).toBe("newer")
        expect(calls.fetch).toBe(0)
      }),
    ),
  )
})
