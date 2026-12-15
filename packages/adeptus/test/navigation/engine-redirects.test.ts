// A piece of the engine on its own: a guard's redirect (`Redirects`), built from its
// layer with the services it reads given here, the operations it tells recorded. No
// router, no routes, no renderer: what it decides is all that is looked at. It decides
// where the navigation leads; a history carries that out, here by the way every
// history has (`again`: the navigation there, made anew).
import { Effect, Layer, Option, Queue, Result } from "effect"
import { expect, it } from "vitest"
import { NavigationAborted } from "../../src/core/errors"
import { layerMemory } from "../../src/navigation/Memory"
import { RouterInfo } from "../../src/core/Navigation"
import type { Decision, NavigationRequest } from "../../src/core/Navigation"
import * as Config from "../../src/core/router/Config"
import * as Moves from "../../src/core/router/navigation/Moves"
import * as Operations from "../../src/core/router/navigation/Operations"
import { NavigationOperations } from "../../src/core/router/navigation/Operations"
import * as Redirects from "../../src/core/router/navigation/Redirects"
import { Redirecting } from "../../src/core/router/navigation/Redirects"
import * as Underway from "../../src/core/router/navigation/Underway"
import { NavigationsUnderway } from "../../src/core/router/navigation/Underway"

const initialUrl = new URL("https://app.test/account")

/** What the redirect told the navigation that asked: each outcome it settled. */
type Told = Parameters<Operations.Operations["settle"]>[1]

/** The real operations, with every outcome they settle or abort recorded. */
const recorded = (told: Queue.Queue<Told>) =>
  Layer.effect(
    NavigationOperations,
    Effect.map(Operations.make(), (real) => ({
      ...real,
      settle: (info: Parameters<typeof real.settle>[0], outcome: Told) =>
        Effect.andThen(Queue.offer(told, outcome), real.settle(info, outcome)),
      abortAttempt: (info: Parameters<typeof real.abortAttempt>[0], href: string) =>
        Effect.andThen(Queue.offer(told, Result.fail(new NavigationAborted({ href }))), real.abortAttempt(info, href)),
    })),
  )

/** The redirect piece over a memory history, its addresses those under `/app`. */
const redirecting = (told: Queue.Queue<Told>) =>
  Redirects.layer.pipe(
    Layer.provideMerge(Layer.mergeAll(Moves.layer, Underway.layer)),
    Layer.provideMerge(
      Layer.mergeAll(
        recorded(told),
        Config.layer({
          routes: [],
          initialUrl,
          claims: (url) => url.pathname.startsWith("/app"),
          server: Option.none(),
        }),
      ),
    ),
    Layer.provideMerge(layerMemory(initialUrl.href)),
  )

const request = (path: string, initial = false): NavigationRequest => ({
  url: new URL(path, initialUrl),
  kind: "push",
  deferred: !initial,
  formData: Option.none(),
  info: RouterInfo.make({}),
  key: Option.none(),
  source: null,
  entryState: undefined,
  initial,
})

/** Carries a redirect out as a history with nothing better does: the navigation anew. */
const again = (decided: Decision) => (decided._tag === "Redirect" ? decided.again : Effect.die("expected a redirect"))

const run = <A, E>(body: (told: Queue.Queue<Told>) => Effect.Effect<A, E, Redirecting | NavigationsUnderway>) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const told = yield* Queue.unbounded<Told>()
        return yield* body(told).pipe(Effect.provide(redirecting(told)))
      }),
    ),
  )

it("remembers where a guard led the document's first screen", () =>
  run(() =>
    Effect.gen(function* () {
      const { follow: redirect, firstRedirect } = yield* Redirecting
      const { nextNavigation } = yield* NavigationsUnderway
      const decided = yield* redirect(request("/account", true), nextNavigation(), 1, {
        to: new URL("/app/login", initialUrl),
        status: 302,
      })
      // It says where, and carries nothing out by itself.
      expect(decided).toMatchObject({ _tag: "Redirect", to: new URL("/app/login", initialUrl), info: { redirects: 1 } })
      expect(firstRedirect()).toEqual(Option.some({ href: "/app/login", status: 302 }))
    }),
  ))

it("does not take a later redirect for the first screen's", () =>
  run(() =>
    Effect.gen(function* () {
      const { follow: redirect, firstRedirect } = yield* Redirecting
      const { nextNavigation } = yield* NavigationsUnderway
      yield* redirect(request("/account"), nextNavigation(), 1, { to: new URL("/app/login", initialUrl), status: 302 })
      expect(firstRedirect()).toEqual(Option.none())
    }),
  ))

it("tells a redirect away from the router's addresses as a document load", () =>
  run((told) =>
    Effect.gen(function* () {
      const { follow: redirect } = yield* Redirecting
      const { nextNavigation } = yield* NavigationsUnderway
      const decided = yield* redirect(request("/account"), nextNavigation(), 1, {
        to: new URL("https://other.test/sign-in"),
        status: 302,
      })
      yield* again(decided)
      const outcome = yield* Queue.take(told)
      expect(Result.isSuccess(outcome) && outcome.success).toEqual({ _tag: "DocumentLoad", href: "/sign-in" })
    }),
  ))

it("aborts the redirect of a navigation a newer one has overtaken", () =>
  run((told) =>
    Effect.gen(function* () {
      const { follow: redirect } = yield* Redirecting
      const { nextNavigation } = yield* NavigationsUnderway
      const overtaken = nextNavigation()
      nextNavigation()
      const decided = yield* redirect(request("/account"), overtaken, 1, {
        to: new URL("/app/login", initialUrl),
        status: 302,
      })
      yield* again(decided)
      const outcome = yield* Queue.take(told)
      expect(Result.isFailure(outcome) && outcome.failure).toMatchObject({
        _tag: "NavigationAborted",
        href: "/app/login",
      })
    }),
  ))
