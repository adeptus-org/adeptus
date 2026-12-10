import { Context, Effect, FiberHandle, FiberSet, Layer, MutableRef, Option, Schema, Stream } from "effect"
import { Dom } from "../dom/Dom"
import { fanout, make as makeJournal, RouterJournal } from "../core/journal/Journal"
import { RouterInspector } from "../core/inspector/Inspector"
import type { RouterHandle, RouterPainter } from "../core/inspector/Inspector"
import { Recording } from "../core/replay/Recording"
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
    const painter = MutableRef.make(Option.none<RouterPainter>())
    // The past screen shown now, if one is: one at a time, the one before stopped as
    // another starts, and the live screen shown again as it is cleared.
    const shown = yield* FiberHandle.make<never>()
    const resume = () => void run(FiberHandle.clear(shown))
    const travel = (seq: number) =>
      Option.match(MutableRef.get(painter), {
        onNone: () => {},
        onSome: (painter) => void run(FiberHandle.run(shown, Effect.scoped(Effect.andThen(painter.paint(seq), Effect.never)))),
      })
    const kept = yield* makeJournal({ size: options.size ?? 5_000 })
    const encodeRecording = Schema.encodeEffect(Schema.toCodecJson(Recording))
    const recording = (use: (json: string) => void) =>
      void run(Effect.gen(function*() {
        const events = yield* kept.events
        const first = events.find((event) => event._tag === "NavigationStarted")
        const start = first?._tag === "NavigationStarted" ? first.href : document.location.pathname
        const encoded = yield* Effect.orDie(encodeRecording({ start, events }))
        use(JSON.stringify(encoded, null, 2))
      }))
    const panel = yield* Panel.mount(document, {
      invalidate: (key) => ask((handle) => handle.invalidate([key])),
      reload: () => ask((handle) => handle.reload),
      travel,
      resume,
      recording,
    }, options)
    // What the journal keeps reaches the panel first: none is lost however late it reads.
    yield* Effect.forkScoped(Stream.runForEach(kept.stream, (event) => Effect.sync(() => panel.event(event))))
    const root = Option.flatMap(Option.fromUndefinedOr(options.root), (selector) => Option.fromNullOr(document.querySelector(selector)))
    yield* Effect.forEach(Option.toArray(root), (element) => Changes.watch(element, panel.changed))
    const journal = fanout(kept, ...Option.toArray(Option.fromUndefinedOr(options.also)))
    const inspector: RouterInspector = {
      enabled: true,
      attach: (handle) =>
        Effect.acquireRelease(
          Effect.sync(() => MutableRef.set(attached, Option.some(handle))),
          () => Effect.sync(() => MutableRef.update(attached, Option.filter((held) => held !== handle))),
        ),
      attachPainter: (given) =>
        Effect.acquireRelease(
          Effect.sync(() => MutableRef.set(painter, Option.some(given))),
          () => Effect.sync(() => MutableRef.update(painter, Option.filter((held) => held !== given))),
        ),
    }
    return Context.make(RouterJournal, journal).pipe(Context.add(RouterInspector, inspector))
  }))
