// A piece of the engine on its own: how a decision commits (`Commits`), built from its
// layer. The screen, the drawing and the operations are the real pieces; the branches,
// the keys followed and the pending changes are stand-ins that only say when they are
// asked. What is looked at is the order a drawn commit keeps, and what one overtaken does.
import { Effect, Layer, Option, Queue, Result } from "effect"
import { expect, it } from "vitest"
import { NavigationAborted } from "../../src/core/errors"
import { NavigationId } from "../../src/core/Ids"
import { RouterInfo } from "../../src/core/Navigation"
import type { NavigationRequest } from "../../src/core/Navigation"
import { layerMemory } from "../../src/navigation/Memory"
import { PendingCatchUp } from "../../src/core/router/actions/Optimism"
import * as Commits from "../../src/core/router/navigation/Commits"
import { CommitSteps } from "../../src/core/router/navigation/Commits"
import * as Operations from "../../src/core/router/navigation/Operations"
import { NavigationOperations } from "../../src/core/router/navigation/Operations"
import { ScreenFollowing } from "../../src/core/router/resources/Following"
import * as Drawing from "../../src/core/router/screen/Drawing"
import * as Screens from "../../src/core/router/screen/Screens"
import * as Names from "../../src/core/router/screen/ScreenNames"
import { ScreenState } from "../../src/core/router/screen/Screens"
import { ScreenNames } from "../../src/core/router/screen/ScreenNames"
import { BranchAccess } from "../../src/core/router/session/Branches"
import { drawsNothing } from "../support/headless"
import * as JournalWriter from "../../src/core/journal/Writer"

const url = new URL("https://app.test/missing")

/** What the stand-ins and the operations were asked, in order. */
const standIns = (log: Queue.Queue<string>) => {
  const say = (line: string) => Queue.offer(log, line).pipe(Effect.asVoid)
  return Layer.mergeAll(
    Layer.succeed(BranchAccess, {
      // The decision has already opened the branch before the commit.
      openBranch: () => Effect.never,
      isOpen: () => false,
      branchesOf: () => [],
      mountBranches: (leases, id) => say(`mount ${leases.length} for ${id}`),
    }),
    Layer.succeed(ScreenFollowing, {
      catchUp: (screen) => say(`keys of ${screen.href}`),
    }),
    Layer.succeed(PendingCatchUp, { catchUp: say("pending changes") }),
    JournalWriter.layer,
    Layer.effect(
      NavigationOperations,
      Effect.map(Operations.make(), (real) => ({
        ...real,
        settle: (info: Parameters<typeof real.settle>[0], outcome: Parameters<typeof real.settle>[1]) =>
          Effect.andThen(
            say(Result.match(outcome, { onSuccess: (told) => `told ${told._tag}`, onFailure: () => "told a failure" })),
            real.settle(info, outcome),
          ),
        abortAttempt: (info: Parameters<typeof real.abortAttempt>[0], href: string) =>
          Effect.andThen(say(`told ${new NavigationAborted({ href })._tag} at ${href}`), real.abortAttempt(info, href)),
      })),
    ),
  )
}

const committing = (log: Queue.Queue<string>) =>
  Commits.layer.pipe(
    Layer.provideMerge(Drawing.layer),
    Layer.provideMerge(Layer.mergeAll(standIns(log), Screens.layer(url, Option.none()))),
    Layer.provideMerge(Names.layer),
    Layer.provideMerge(Layer.mergeAll(layerMemory(url.href), drawsNothing)),
  )

const request: NavigationRequest = {
  url,
  kind: "push",
  deferred: true,
  formData: Option.none(),
  info: RouterInfo.make({}),
  key: Option.none(),
  source: null,
  entryState: undefined,
  initial: false,
}

const run = <A, E>(body: (log: Queue.Queue<string>) => Effect.Effect<A, E, CommitSteps | ScreenState | ScreenNames>) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const log = yield* Queue.unbounded<string>()
        return yield* body(log).pipe(Effect.provide(committing(log)))
      }),
    ),
  )

it("draws a commit, then mounts its levels, catches its keys up, then its pending changes, then tells it", () =>
  run((log) =>
    Effect.gen(function* () {
      const commits = yield* CommitSteps
      const { now } = yield* ScreenState
      const { notFound } = yield* ScreenNames
      const id = NavigationId.make(1)
      const commit = commits(request, id, Option.none(), [])(Commits.terminal("not-found", () => notFound(url)))
      expect(yield* commit.render).toBe("replaced")
      expect(now().screen.href).toBe("/missing")
      expect(yield* Queue.takeAll(log)).toEqual([
        "mount 0 for 1",
        "keys of /missing",
        "pending changes",
        "told Committed",
      ])
    }),
  ))

it("draws nothing for a commit a newer navigation overtook, and tells it it was stopped", () =>
  run((log) =>
    Effect.gen(function* () {
      const commits = yield* CommitSteps
      const { now, claimScreen } = yield* ScreenState
      const { notFound } = yield* ScreenNames
      const before = now().screen
      yield* claimScreen(NavigationId.make(2))
      const commit = commits(
        request,
        NavigationId.make(1),
        Option.none(),
        [],
      )(Commits.terminal("not-found", () => notFound(url)))
      expect(yield* commit.render).toBe("superseded")
      expect(now().screen).toBe(before)
      expect(yield* Queue.takeAll(log)).toEqual(["told NavigationAborted at /missing"])
    }),
  ))

it("tells a commit the history never made that it was stopped, and draws nothing", () =>
  run((log) =>
    Effect.gen(function* () {
      const commits = yield* CommitSteps
      const { now } = yield* ScreenState
      const { notFound } = yield* ScreenNames
      const before = now().screen
      yield* commits(
        request,
        NavigationId.make(1),
        Option.none(),
        [],
      )(Commits.terminal("not-found", () => notFound(url))).abandon
      expect(now().screen).toBe(before)
      expect(yield* Queue.takeAll(log)).toEqual(["told NavigationAborted at /missing"])
    }),
  ))
