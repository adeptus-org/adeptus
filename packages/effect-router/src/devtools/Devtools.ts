import { Context, Effect, FiberSet, Layer, MutableRef, Option, Stream } from "effect"
import { Dom } from "../dom/Dom"
import { fanout, makeMemory, makeStreaming, RouterJournal } from "../core/journal/Journal"
import { RouterInspector } from "../core/inspector/Inspector"
import type { RouterHandle } from "../core/inspector/Inspector"
import * as Changes from "./Changes"
import * as Panel from "./Panel"

/**
 * The router's devtools in the page, a connector over the router's two ports: the
 * journal every router made under it writes to (out), and the inspector each hands
 * its handle to (in). The panel shows the one as it happens, with the elements of the
 * page each change touched, and asks the other (make a key old, reload). For
 * development: an app's production entry leaves it out.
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
  Layer.effectContext(Effect.gen(function*() {
    const { document } = yield* Dom
    const run = yield* FiberSet.makeRuntime<never>()
    // The router the panel asks: the last one made, while it lasts.
    const attached = MutableRef.make(Option.none<RouterHandle>())
    const ask = (use: (handle: RouterHandle) => Effect.Effect<void>) =>
      Option.match(MutableRef.get(attached), { onNone: () => {}, onSome: (handle) => void run(use(handle)) })
    const panel = yield* Panel.mount(document, {
      invalidate: (key) => ask((handle) => handle.invalidate([key])),
      reload: () => ask((handle) => handle.reload),
    }, options)
    const streaming = yield* makeStreaming
    yield* Effect.forkScoped(Stream.runForEach(streaming.events, (event) => Effect.sync(() => panel.event(event))))
    // The panel listens before any router is made: its first event is not lost.
    yield* Effect.yieldNow
    const root = Option.flatMap(Option.fromUndefinedOr(options.root), (selector) => Option.fromNullOr(document.querySelector(selector)))
    yield* Effect.forEach(Option.toArray(root), (element) => Changes.watch(element, panel.changed))
    const journal = fanout(streaming, makeMemory({ size: options.size }), ...Option.toArray(Option.fromUndefinedOr(options.also)))
    const inspector: RouterInspector = {
      enabled: true,
      attach: (handle) =>
        Effect.acquireRelease(
          Effect.sync(() => MutableRef.set(attached, Option.some(handle))),
          () => Effect.sync(() => MutableRef.update(attached, Option.filter((held) => held !== handle))),
        ),
    }
    return Context.make(RouterJournal, journal).pipe(Context.add(RouterInspector, inspector))
  }))
