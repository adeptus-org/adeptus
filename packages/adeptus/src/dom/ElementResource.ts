import { Effect, MutableRef, Option, Schema } from "effect"
import type { Scope } from "effect"
import { constUndefined } from "effect/Function"
import { ref, type RefBinding } from "../renderer/template/Template"
import type { ViewTools } from "./DomView"

/** One handle belongs to one mounted element. Allocate it in the component's
 * state initializer so keyed siblings and later mounts have distinct handles.
 *
 * @since 0.1.0
 * @category Components
 */
export interface ElementResource<E extends Element, A, C = never> {
  /** Deliver the latest committed draw once acquisition finishes, then every
   * committed update. Describing a view does not publish a callback. */
  readonly bind: (commit: (value: A) => void) => RefBinding<E, C>
  /** Run a synchronous command against the mounted value. Commands sent
   * before acquisition or after retirement are dropped, never queued. */
  readonly use: (command: (value: A) => void) => Effect.Effect<void>
}

class ElementResourceInUse
  extends /*#__PURE__*/ Schema.TaggedError<ElementResourceInUse>()("ElementResourceInUse", {})
{
  override get message() {
    return "An element resource is already mounted. Create one handle per element in Page.component state."
  }
}

interface Mount<E, A> {
  readonly element: E
  readonly signal: AbortSignal
  commit: (value: A) => void
  value: Option.Option<A>
}

/** A scoped element ref whose acquired value is shared with the component's
 * commits and event handlers. Its services are required only on the client.
 * The ref's existing Scope owns acquisition, interruption and finalizers.
 *
 * @since 0.1.0
 * @category Components
 */
export const elementResource =
  <E extends Element>() =>
  <A, R>(
    acquire: (element: E, tools: ViewTools, signal: AbortSignal) => Effect.Effect<A, never, R>,
  ): ElementResource<E, A, Exclude<R, Scope.Scope>> => {
    const owner = MutableRef.make(Option.none<Mount<E, A>>())
    const active = () => Option.filter(MutableRef.get(owner), (mount) => !mount.signal.aborted)
    // The renderer commits before starting the mount. More draws can commit
    // while an earlier scope's asynchronous finalizers still have the element.
    const pending = MutableRef.make(Option.none<(value: A) => void>())
    const definition = ref<E>()

    const mount = Effect.fnUntraced(function* (
      element: E,
      tools: ViewTools,
      signal: AbortSignal,
      initial: (value: A) => void,
    ) {
      const slot = yield* Effect.acquireRelease(
        Effect.suspend(() =>
          Option.match(active(), {
            onSome: () => Effect.die(new ElementResourceInUse()),
            onNone: () => {
              // A manual inspector remount uses this binding's original callback.
              const commit = Option.getOrElse(MutableRef.getAndSet(pending, Option.none()), () => initial)
              const slot = { element, signal, commit, value: Option.none<A>() }
              MutableRef.set(owner, Option.some(slot))
              return Effect.succeed(slot)
            },
          }),
        ),
        (slot) =>
          Effect.sync(() => {
            MutableRef.update(owner, (current) => Option.filter(current, (held) => held !== slot))
          }),
      )
      const value = yield* acquire(element, tools, signal)
      if (Option.exists(active(), (held) => held === slot)) {
        slot.value = Option.some(value)
        slot.commit(value)
      }
    })

    const bind = (commit: (value: A) => void): RefBinding<E, Exclude<R, Scope.Scope>> => ({
      ...definition((element, tools, signal) => mount(element, tools, signal, commit))(),
      commit: (element) => {
        const held = active()
        if (Option.isNone(held)) MutableRef.set(pending, Option.some(commit))
        else if (held.value.element === element) {
          const slot = held.value
          slot.commit = commit
          if (Option.isSome(slot.value)) commit(slot.value.value)
        }
      },
    })
    const use = (command: (value: A) => void) =>
      Effect.sync(() => {
        const value = Option.flatMap(active(), (held) => held.value)
        if (Option.isSome(value)) command(value.value)
      })
    return Object.freeze({ bind, use, toJSON: constUndefined })
  }
