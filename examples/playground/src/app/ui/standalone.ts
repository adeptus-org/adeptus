import { Effect, FiberSet, Option } from "effect"
import type { Context } from "effect"
import { constVoid } from "effect/Function"
import { renderer } from "@adeptus/core/renderer/template"
import type { View, ViewTools } from "@adeptus/core/web"

/**
 * A template drawn outside the router's outlet, by the renderer the outlet uses: what
 * the demo's panel is, and what a start that failed shows. It has no route, so what a
 * view does with one (a link's state, a navigation, the store) does nothing here; its
 * components read `services` and run what they start with `run`. Its components stop
 * when `signal` is aborted. Returns its root.
 */
export const draw = <R>(
  view: View<ViewTools>,
  {
    document,
    services,
    run,
    signal,
  }: {
    readonly document: Document
    readonly services: Context.Context<R>
    readonly run: (effect: Effect.Effect<unknown>) => void
    readonly signal: AbortSignal
  },
): Node =>
  renderer.mount(
    view,
    {
      document,
      signal,
      // A view reads only the services it declared with `uses`, which the caller gives.
      services: services as Context.Context<never>,
      run,
      url: new URL(document.URL),
      href: () => "/",
      navigate: constVoid,
      back: constVoid,
      forward: constVoid,
      urlAt: () => Option.none(),
      linkState: constVoid,
      actionState: constVoid,
      submitState: constVoid,
      onPage: constVoid,
      beforePage: constVoid,
      retryResource: constVoid,
      follow: constVoid,
      store: { update: constVoid, invalidate: constVoid },
    },
    Option.none(),
  )

/** A node that was put in an element: one that can be taken out of it again. */
const placed = (node: Node): node is ChildNode => node.parentNode !== null

/**
 * The template drawn at the end of `host`, with the services of the Effect, for as long
 * as its scope: closed (a hot reload), it is taken out and its components stop.
 */
export const mountIn = <R>(host: Element, view: View<ViewTools>) =>
  Effect.gen(function* () {
    const services = yield* Effect.context<R>()
    const run = yield* FiberSet.makeRuntime<R>()
    const lifetime = yield* Effect.acquireRelease(
      Effect.sync(() => new AbortController()),
      (controller) => Effect.sync(() => controller.abort()),
    )
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        const node = draw(view, {
          document: host.ownerDocument,
          services,
          run: (effect) => void run(effect),
          signal: lifetime.signal,
        })
        host.append(node)
        return node
      }),
      (node) => Effect.sync(() => (placed(node) ? node.remove() : undefined)),
    )
  })
