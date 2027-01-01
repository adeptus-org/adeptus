import {
  Array as Arr,
  Boolean as Bool,
  Deferred,
  Effect,
  Fiber,
  Layer,
  Match,
  MutableRef,
  Option,
  Schema,
} from "effect"
import {
  changesFragment,
  EntryId,
  Navigation,
  NavigationAttempt,
  NavigationCancelled,
  RouterInfo,
} from "../core/Navigation"
import type { NavigationHandler, NavigationKind, NavigationRequest, Started } from "../core/Navigation"
import * as Blockers from "./Blockers"
import { passesBlockers } from "./Blockers"
import { makeRunner } from "./Runner"
import type { Runner } from "./Runner"

/**
 * The history in an array: no browser at all, for tests and a server's render. A
 * navigation to an address the router does not claim is pushed as it is, as a
 * document load would be.
 */

/** What can be held before the URL moves: a push or a replace. */
type Holdable = "push" | "replace"

/** One entry of the history in memory. Its state is written as the browser's is.
 *
 * @since 0.1.0
 * @category Navigation
 */
export const MemoryEntry = /*#__PURE__*/ Schema.Struct({
  id: EntryId,
  url: /*#__PURE__*/ Schema.instanceOf(URL),
  state: /*#__PURE__*/ Schema.mutableKey(Schema.Unknown),
})
export type MemoryEntry = typeof MemoryEntry.Type

/** The history in memory: the entry it is at, those before it and those after it.
 * There is always one it is at. */
const MemoryHistory = /*#__PURE__*/ Schema.Struct({
  back: /*#__PURE__*/ Schema.Array(MemoryEntry),
  at: MemoryEntry,
  forward: /*#__PURE__*/ Schema.Array(MemoryEntry),
})
type MemoryHistory = typeof MemoryHistory.Type

const entriesOf = (history: MemoryHistory): ReadonlyArray<MemoryEntry> => [
  ...history.back,
  history.at,
  ...history.forward,
]

/** How an entry comes into the history: after the one it is at, in place of those
 * that were ahead; or in the place of the one it is at. */
const entered: { readonly [Kind in Holdable]: (entry: MemoryEntry) => (history: MemoryHistory) => MemoryHistory } = {
  push: (entry) => (history) => ({ back: [...history.back, history.at], at: entry, forward: [] }),
  replace: (entry) => (history) => ({ ...history, at: entry }),
}

/** The history `delta` entries from where it is, if it has one there. */
const traversed = (history: MemoryHistory, delta: number): Option.Option<MemoryHistory> => {
  const entries = entriesOf(history)
  const index = history.back.length + delta
  return Option.map(Arr.get(entries, index), (at) => ({
    back: entries.slice(0, index),
    at,
    forward: entries.slice(index + 1),
  }))
}

// structuredClone throws a DataCloneError for a value it cannot copy: an Option.
const cloneState = /*#__PURE__*/ Option.liftThrowable((state: unknown): unknown => structuredClone(state))

/** Entries in an array, for tests. A navigation to an address the router does not
 * claim is pushed as it is, as a document load would be.
 *
 * @since 0.1.0
 * @category Navigation
 */
export const makeMemory = (
  initial: string,
  options: { readonly state?: unknown; readonly activation?: NavigationKind } = {},
) =>
  Effect.gen(function* () {
    // Every entry is a new one, as the browser's: counted, so a replace at the same
    // address is told apart from the entry it replaced.
    const minted = MutableRef.make(0)
    const entryId = () => EntryId.make(String(MutableRef.incrementAndGet(minted)))
    const history = MutableRef.make<MemoryHistory>({
      back: [],
      at: { id: entryId(), url: new URL(initial), state: options.state },
      forward: [],
    })
    const at = () => MutableRef.get(history).at
    /** Who decides the navigations, while someone listens. */
    const listener = MutableRef.make(Option.none<{ readonly handler: NavigationHandler; readonly runner: Runner }>())
    const blockers = yield* Blockers.make
    /** Whether a blocker refuses a navigation to `url` of this kind: one to an address
     * nobody listening claims would load another document. The router's own follow-up
     * of one let through (a redirect) is never refused. */
    const refused = (url: URL, kind: NavigationKind, info: RouterInfo) =>
      !passesBlockers(info) &&
      blockers.blocks(
        NavigationAttempt.cases.Navigate.make({
          url,
          kind,
          document: !Option.exists(MutableRef.get(listener), ({ handler }) => handler.claims(url)),
        }),
      )

    /** Runs the decision of a request, and moves the history (`commit`) once it is to
     * be drawn. Gives what `navigate` is told: done once the entry moved, failed if it
     * never does (cancelled, replaced). */
    const go = (runner: Runner, request: NavigationRequest, commit: () => void): Started => {
      const committed = Deferred.makeUnsafe<void, NavigationCancelled>()
      const fiber = runner.start(request)
      runner.fork(
        Effect.flatMap(Fiber.join(fiber), (decided) =>
          Match.value(decided).pipe(
            Match.tag("Commit", ({ render }) =>
              Effect.andThen(
                Effect.andThen(Effect.sync(commit), Deferred.succeed(committed, undefined)),
                Effect.asVoid(render),
              ),
            ),
            Match.tag("Cancel", () => Effect.void),
            // This history holds nothing to carry it out in: the navigation there, anew.
            Match.tag("Redirect", ({ again }) => Effect.sync(() => void runner.fork(again))),
            Match.exhaustive,
          ),
        ).pipe(
          // Already committed, the failure is no news: a Deferred is done once.
          Effect.onExit(() => Deferred.fail(committed, new NavigationCancelled())),
          Effect.ignore,
        ),
      )
      return { committed: Deferred.await(committed) }
    }
    /** What the history moved at once is: committed already. */
    const now = (commit: () => void): Started => {
      commit()
      return { committed: Effect.void }
    }
    /** Back, Forward and reload: the history has moved already, and the router follows
     * if it is listening. */
    const moved = (kind: "traverse" | "reload", info: RouterInfo) => {
      const { url, state } = at()
      const listening = MutableRef.get(listener)
      if (Option.isSome(listening)) {
        go(
          listening.value.runner,
          {
            url,
            kind,
            deferred: false,
            formData: Option.none(),
            info,
            key: Option.none(),
            source: null,
            entryState: state,
            initial: false,
          },
          () => undefined,
        )
      }
    }

    const backend = Navigation.of({
      currentUrl: Effect.sync(() => at().url),
      currentEntryId: Effect.sync(() => at().id),
      currentState: Effect.sync(() => at().state),
      urlAt: (delta) =>
        Effect.sync(() => {
          const now = MutableRef.get(history)
          return Option.map(Arr.get(entriesOf(now), now.back.length + delta), (entry) => entry.url)
        }),
      activation: Effect.sync(() => options.activation ?? "push"),
      // As the browser's: a value that cannot be cloned is not written, and the entry
      // keeps what it had.
      setState: (state) =>
        Effect.sync(() =>
          Option.match(cloneState(state), {
            onNone: () => false,
            onSome: (kept) => {
              at().state = kept
              return true
            },
          }),
        ),
      listen: (handler) =>
        Effect.gen(function* () {
          const runner = yield* makeRunner(handler)
          const listening = { handler, runner }
          MutableRef.set(listener, Option.some(listening))
          // Its own listener only: one that listens after it is not stopped by its end.
          yield* Effect.addFinalizer(() =>
            Effect.sync(() =>
              MutableRef.update(
                listener,
                Option.filter((held) => held !== listening),
              ),
            ),
          )
        }),
      navigate: (raw, { history: how, info, state: given, onAbort, source = null }) =>
        Effect.suspend((): Effect.Effect<Started> => {
          const from = at().url
          const url = new URL(raw, from)
          const state = Option.getOrUndefined(given)
          const kind: Holdable = Bool.match(how === "replace" || (how === "auto" && url.href === from.href), {
            onTrue: () => "replace",
            onFalse: () => "push",
          })
          const commit = () => void MutableRef.update(history, entered[kind]({ id: entryId(), url, state }))
          // A fragment of the same address is the history's own: what is being decided goes on.
          if (changesFragment(from, url)) return Effect.succeed(now(commit))
          // Refused: the history stays where it is, and what is being decided goes on.
          if (refused(url, kind, info)) return Effect.as(onAbort, { committed: Effect.fail(new NavigationCancelled()) })
          const listening = MutableRef.get(listener)
          return Effect.succeed(
            Option.match(
              Option.filter(listening, ({ handler }) => handler.claims(url)),
              {
                onNone: () => {
                  if (Option.isSome(listening)) listening.value.runner.cancel()
                  return now(commit)
                },
                onSome: ({ runner }) =>
                  go(
                    runner,
                    {
                      url,
                      kind,
                      deferred: true,
                      formData: Option.none(),
                      info,
                      key: info.key,
                      source,
                      entryState: state,
                      initial: false,
                    },
                    commit,
                  ),
              },
            ),
          )
        }),
      traverse: (delta) =>
        Effect.sync(() => {
          const found = traversed(MutableRef.get(history), delta)
          if (Option.isNone(found)) return
          const next = found.value
          const from = at().url
          if (!changesFragment(from, next.at.url) && refused(next.at.url, "traverse", RouterInfo.make({}))) return
          MutableRef.set(history, next)
          // Another fragment of the same address is the history's own, as the browser's:
          // the page on display stays, and what was being decided is left behind.
          if (!changesFragment(from, next.at.url)) moved("traverse", RouterInfo.make({}))
          else {
            const listening = MutableRef.get(listener)
            if (Option.isSome(listening)) listening.value.runner.cancel()
          }
        }),
      reload: (info) =>
        Effect.sync(() => {
          if (!refused(at().url, "reload", info)) moved("reload", info)
        }),
      block: (blocker) => blockers.register(blocker, Effect.void),
      blocks: (attempt) => Effect.sync(() => blockers.blocks(attempt)),
    })
    return {
      backend,
      entries: () =>
        entriesOf(MutableRef.get(history)).map((entry) => entry.url.pathname + entry.url.search + entry.url.hash),
      index: () => MutableRef.get(history).back.length,
      /** The current entry's state, as the router wrote it. */
      state: () => at().state,
      /** The current entry's address, as a test reads it at once. */
      url: () => at().url,
      /** Writes the current entry's state behind the router's back, as another script could. */
      setState: (state: unknown) => {
        at().state = state
      },
    }
  })

/**
 * A history in memory as the router's `Navigation`, its first entry at `initial`:
 * what a test or a process with no document navigates with.
 *
 * @example
 * ```ts
 * import { Route, Router, Session } from "@adeptus/core"
 * import { Renderer, Store } from "@adeptus/core/advanced"
 * import { layerMemory } from "@adeptus/core/navigation"
 * import { Effect, Layer } from "effect"
 *
 * const home = Route.define({ load: () => Effect.succeed("Home") })
 * const routes = Route.tree([{ path: "/", route: home }])
 * const services = Layer.mergeAll(layerMemory("https://app.test/"), Session.anonymous, Store.none, Renderer.headless)
 *
 * export const shown = Effect.gen(function*() {
 *   const router = yield* Router.make({ routes })
 *   yield* router.firstScreen
 *   return (yield* router.state).screen._tag
 * }).pipe(Effect.scoped, Effect.provide(services))
 * ```
 *
 * @since 0.1.0
 * @category Navigation
 */
export const layerMemory = (initial: string) =>
  Layer.effect(
    Navigation,
    Effect.map(makeMemory(initial), ({ backend }) => backend),
  )
