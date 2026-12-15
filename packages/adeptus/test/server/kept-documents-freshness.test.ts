// A document drawn from data a revalidation made old is never kept after it, and an
// older drawing never replaces a newer one: each drawing is numbered and timed as it
// starts, and `revalidate` marks those of its paths in flight.
import { Deferred, Effect, Fiber, Ref } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "@effect/vitest"
import { KeptDocuments, memory } from "../../src/server/document/KeptDocuments"

const shared = { "cache-control": "public, s-maxage=10, stale-while-revalidate=60" }
const get = (path: string) => new Request("https://app.test" + path)

/** One drawing: when it started, and what lets it answer. */
interface Step {
  readonly started: Deferred.Deferred<void>
  readonly release: Deferred.Deferred<void>
}

/** A page whose n-th drawing answers "v<n>": the `held` one once the test releases it,
 * every other one at once. */
const page = (held: number) =>
  Effect.gen(function* () {
    const calls = yield* Ref.make(0)
    const step: Step = { started: yield* Deferred.make<void>(), release: yield* Deferred.make<void>() }
    const draw = () =>
      Effect.gen(function* () {
        const n = yield* Ref.updateAndGet(calls, (count) => count + 1)
        if (n === held) {
          yield* Deferred.succeed(step.started, undefined)
          yield* Deferred.await(step.release)
        }
        return new Response("v" + n, { headers: shared })
      })
    return { draw, step, calls: Ref.get(calls) }
  })

const text = (response: Response) => Effect.promise(() => response.text())
/** Lets a drawing behind a stale document, which nobody's request waits for, finish. */
const settle = Effect.promise(() => new Promise<void>((resolve) => setTimeout(resolve, 20)))

const run = <A>(program: Effect.Effect<A>) => program.pipe(Effect.provide(memory({ entries: 10 })))

it.effect(
  "a drawing behind a stale document that read before a revalidation does not replace the one drawn after it",
  () =>
    run(
      Effect.gen(function* () {
        const documents = yield* KeptDocuments
        const { draw, step } = yield* page(2)
        expect(yield* text(yield* documents.serve(get("/posts"), draw))).toBe("v1")
        yield* TestClock.adjust("20 seconds")
        // Stale: served as it is, drawn again behind it (the 2nd drawing, which waits).
        expect(yield* text(yield* documents.serve(get("/posts"), draw))).toBe("v1")
        yield* Deferred.await(step.started)
        yield* documents.revalidate(["/posts"])
        expect(yield* text(yield* documents.serve(get("/posts"), draw))).toBe("v3")
        yield* Deferred.succeed(step.release, undefined)
        yield* settle
        expect(yield* text(yield* documents.serve(get("/posts"), draw))).toBe("v3")
      }),
    ),
)

it.effect("a drawing behind a stale document that read before a revalidation is not kept", () =>
  run(
    Effect.gen(function* () {
      const documents = yield* KeptDocuments
      const { draw, step, calls } = yield* page(2)
      yield* documents.serve(get("/posts"), draw)
      yield* TestClock.adjust("20 seconds")
      yield* documents.serve(get("/posts"), draw)
      yield* Deferred.await(step.started)
      yield* documents.revalidate(["/posts"])
      yield* Deferred.succeed(step.release, undefined)
      yield* settle
      expect(yield* text(yield* documents.serve(get("/posts"), draw))).toBe("v3")
      expect(yield* calls).toBe(3)
    }),
  ),
)

it.effect("a document a request drew while its path was revalidated answers that request and is not kept", () =>
  run(
    Effect.gen(function* () {
      const documents = yield* KeptDocuments
      const { draw, step } = yield* page(1)
      const first = yield* Effect.forkChild(documents.serve(get("/posts?page=2"), draw))
      yield* Deferred.await(step.started)
      yield* documents.revalidate(["/posts"])
      yield* Deferred.succeed(step.release, undefined)
      expect(yield* text(yield* Fiber.join(first))).toBe("v1")
      expect(yield* text(yield* documents.serve(get("/posts?page=2"), draw))).toBe("v2")
    }),
  ),
)

it.effect("a drawing started before another, which ends after it, does not replace what that one kept", () =>
  run(
    Effect.gen(function* () {
      const documents = yield* KeptDocuments
      const { draw, step } = yield* page(1)
      const older = yield* Effect.forkChild(documents.serve(get("/posts"), draw))
      yield* Deferred.await(step.started)
      expect(yield* text(yield* documents.serve(get("/posts"), draw))).toBe("v2")
      yield* Deferred.succeed(step.release, undefined)
      expect(yield* text(yield* Fiber.join(older))).toBe("v1")
      expect(yield* text(yield* documents.serve(get("/posts"), draw))).toBe("v2")
    }),
  ),
)

it.effect("a kept document's age counts from when its drawing started", () =>
  run(
    Effect.gen(function* () {
      const documents = yield* KeptDocuments
      const { draw, step } = yield* page(1)
      const drawing = yield* Effect.forkChild(documents.serve(get("/posts"), draw))
      yield* Deferred.await(step.started)
      yield* TestClock.adjust("8 seconds")
      yield* Deferred.succeed(step.release, undefined)
      expect((yield* Fiber.join(drawing)).headers.get("age")).toBe("8")
      yield* TestClock.adjust("3 seconds")
      // Eleven seconds after it read: past its s-maxage of ten.
      const served = yield* documents.serve(get("/posts"), draw)
      expect(served.headers.get("age")).toBe("11")
    }),
  ),
)
