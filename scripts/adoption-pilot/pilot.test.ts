/// <reference lib="es2024" />
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { test } from "node:test"
import { Effect, Fiber, Layer, Stream, SubscriptionRef } from "effect"
import { Router, Session } from "@adeptus/core"
import { Renderer, Store } from "@adeptus/core/advanced"
import * as Navigation from "@adeptus/core/navigation"
import { browserReads, profile, profileRead, tree } from "./account.ts"
import { accountServer, type Account } from "./account.server.ts"
import * as Cache from "@adeptus/core/cache"

const origin = "https://pilot.test"

test("a packaged consumer can read, rename and switch accounts", { timeout: 10_000 }, async (t) => {
  const alice = { id: "alice", name: "Alicia", canEdit: true, internalNote: "private to support" }
  const bob = { id: "bob", name: "Roberto", canEdit: false, internalNote: "private to finance" }
  const first = "sid=" + randomUUID(),
    second = "sid=" + randomUUID()
  const sessions = new Map<string, Account>([
    [first, alice],
    [second, bob],
  ])
  const { handler: serve, dispose } = accountServer((req) => sessions.get(req.headers.get("cookie") ?? ""))
  t.after(dispose)
  let cookie = first
  const url = new URL("/account", origin)
  const submit = (name: string) =>
    serve(
      new Request(url, {
        method: "POST",
        headers: { cookie, origin },
        body: new URLSearchParams({ intent: "rename", name }),
      }),
    )

  const dataUrl = new URL(profileRead.path + "?args=%7B%7D", origin)
  assert.equal((await serve(new Request(dataUrl))).status, 401)
  const read = await serve(new Request(dataUrl, { headers: { cookie } }))
  assert.deepEqual(await read.json(), { name: "Alicia" })
  const native = await submit("Ana")
  assert.equal(native.status, 303)
  assert.equal(native.headers.get("location"), "/account")
  const document = await (await serve(new Request(url, { headers: { cookie } }))).text()
  assert.match(document, /<h1>Ana<\/h1>/)
  assert.match(document, /method="post"/)
  assert.ok(!document.includes(alice.internalNote) && !document.includes(cookie))
  const invalid = await submit("   ")
  assert.equal(invalid.status, 422)
  assert.match(await invalid.text(), /name="name" value="   "/)

  // Inside Node this bridge supplies the cookie and Origin a browser normally sends.
  // The application still executes the packaged query fetcher and enhanced form client.
  const entered = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>()
  let holdNextWrite = false
  t.mock.method(globalThis, "fetch", async (input: string | URL, init?: RequestInit) => {
    const request = new Request(new URL(input, origin), init)
    request.headers.set("cookie", cookie)
    if (request.method === "POST") request.headers.set("origin", origin)
    const response = await serve(request)
    if (holdNextWrite && request.method === "POST") {
      entered.resolve()
      await release.promise
    }
    return response
  })
  const identity = Effect.runSync(SubscriptionRef.make(alice.id))
  const services = Layer.mergeAll(
    Session.fromRef(identity),
    browserReads,
    Store.layer.pipe(Layer.provideMerge(Store.ports(Cache.memory))),
    Navigation.layerMemory(url.href),
    Renderer.headless,
  )
  try {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const client = yield* Router.make({ routes: tree })
          yield* client.firstScreen
          const saved = yield* client.act(profile, "rename", url.pathname, { name: "Andrea" })
          assert.deepEqual(saved, { name: "Andrea" })
          assert.equal(alice.name, "Andrea")

          holdNextWrite = true
          const sent = yield* Effect.forkChild(client.act(profile, "rename", url.pathname, { name: "Alicia final" }))
          yield* Effect.promise(() => entered.promise)
          cookie = second
          yield* SubscriptionRef.set(identity, bob.id)
          yield* Stream.runHead(
            client.changes.pipe(
              Stream.filter(({ screen }) => screen._tag === "Ready" && screen.data.name === bob.name),
            ),
          )
          release.resolve()
          yield* Fiber.await(sent)
          const state = client.snapshot()
          assert.ok(state.screen._tag === "Ready")
          assert.equal(state.screen.data.name, "Roberto")
          assert.deepEqual(state.runs, [])
          assert.equal(alice.name, "Alicia final")
        }),
      ).pipe(Effect.provide(services)),
    )
  } finally {
    release.resolve()
  }
  assert.equal((await submit("Changed")).status, 403)
  assert.equal(bob.name, "Roberto")
})
