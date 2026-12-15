import { Effect } from "effect"
import { Testing } from "@adeptus/core/testing"
import { expect, test } from "vite-plus/test"
import { app } from "./app"

// The router runs without a browser: in-memory history, no session, no cache and
// nothing drawing the screens. Pages that read a service get it from
// `Testing.router(app, { services })`, a Layer of the test's own.
test("opens a trail from the list", () =>
  Effect.gen(function* () {
    const router = yield* Testing.router(app)
    yield* router.navigate("/trails/Calima")
    expect((yield* router.state).screen).toMatchObject({
      _tag: "Ready",
      href: "/trails/Calima",
      data: "Notes for Calima",
    })
  }).pipe(Effect.scoped, Effect.runPromise))
