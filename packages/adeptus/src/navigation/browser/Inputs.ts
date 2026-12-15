import { Context, Effect, Layer } from "effect"
import type { CommitMode } from "./BrowserMode"
import type { Claims } from "./Envelope"
import { handlerOf } from "./Handlers"
import type { NavigationHandler } from "../../core/Navigation"
import { makeRunner } from "../Runner"
import type { Runner } from "../Runner"

// What one listener of the browser's history works with: the history and its window,
// the commit mode, which events it claimed, and the router's handler, with the runner
// its decisions run on. Every piece of the listener reads them.

export class ListenerInputs
  extends /*#__PURE__*/ Context.Service<
    ListenerInputs,
    {
      readonly navigation: typeof globalThis.navigation
      readonly window: Window
      readonly mode: CommitMode
      readonly claims: Claims
      readonly handler: NavigationHandler
    }
  >()("adeptus/navigation/browser/ListenerInputs") {}

export const layer = (inputs: ListenerInputs["Service"]) => Layer.succeed(ListenerInputs, inputs)

/** Where the router's decisions run, and how an event's handler waits for one. */
export class HistoryRunner
  extends /*#__PURE__*/ Context.Service<
    HistoryRunner,
    {
      readonly runner: Runner
      readonly handle: ReturnType<typeof handlerOf>
    }
  >()("adeptus/navigation/browser/HistoryRunner") {}

export const runnerLayer = /*#__PURE__*/ Layer.effect(
  HistoryRunner,
  /*#__PURE__*/ Effect.gen(function* () {
    const runner = yield* makeRunner((yield* ListenerInputs).handler)
    return { runner, handle: handlerOf(runner.fork) }
  }),
)
