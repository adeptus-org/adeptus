import { Effect, Layer, Option, Stream } from "effect"
import { Dom } from "../dom/Dom"
import { fanout, makeMemory, makeStreaming, RouterJournal } from "../core/journal/Journal"
import * as Changes from "./Changes"
import * as Panel from "./Panel"

/**
 * The router's devtools in the page: a journal every router made under it writes to,
 * and a panel that shows it as it happens, with the elements of the page each change
 * touched. For development: an app's production entry leaves it out.
 *
 * ```ts
 * WebRouter.layer(app, { root: "#view" }).pipe(
 *   Layer.provide(Devtools.layer({ root: "#view" })),
 *   Layer.provideMerge(WebRouter.platform()),
 * )
 * ```
 */
export interface DevtoolsOptions extends Panel.PanelOptions {
  /** The router's root, whose changes are shown: none, no changes are shown. */
  readonly root?: string | undefined
  /** Another journal that hears the same events: a test's buffer, a socket. */
  readonly also?: RouterJournal | undefined
}

export const layer = (options: DevtoolsOptions = {}): Layer.Layer<never, never, Dom> =>
  Layer.effect(RouterJournal, Effect.gen(function*() {
    const { document } = yield* Dom
    const panel = yield* Panel.mount(document, options)
    const streaming = yield* makeStreaming
    yield* Effect.forkScoped(Stream.runForEach(streaming.events, (event) => Effect.sync(() => panel.event(event))))
    // The panel listens before any router is made: its first event is not lost.
    yield* Effect.yieldNow
    const root = Option.flatMap(Option.fromUndefinedOr(options.root), (selector) => Option.fromNullOr(document.querySelector(selector)))
    yield* Effect.forEach(Option.toArray(root), (element) => Changes.watch(element, panel.changed))
    return fanout(streaming, makeMemory({ size: options.size }), ...Option.toArray(Option.fromUndefinedOr(options.also)))
  }))
