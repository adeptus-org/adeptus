import { Effect, MutableRef, Option, Schema } from "effect"
import type { Scope } from "effect"
import { constUndefined } from "effect/Function"
import { ref, type RefBinding } from "../renderer/template/Template"
import type { ViewTools } from "./DomView"

/** One handle belongs to one mounted element. Allocate it in the component's
 * state initializer so keyed siblings and later mounts have distinct handles. */
export interface ElementResource<E extends Element, A, C = never> {
  /** Deliver the latest committed draw once acquisition finishes, then every
   * committed update. Describing a view does not publish a callback. */
  readonly bind: (commit: (value: A) => void) => RefBinding<E, C>
  /** Run a synchronous command against the mounted value. Commands sent
   * before acquisition or after retirement are dropped, never queued. */
  readonly use: (command: (value: A) => void) => Effect.Effect<void>
}

class ElementResourceInUse extends /*#__PURE__*/ Schema.TaggedError<ElementResourceInUse>()("ElementResourceInUse", {}) {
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
 * The ref's existing Scope owns acquisition, interruption and finalizers. */
export const elementResource = <E extends Element>() => <A, R>(
  acquire: (element: E, tools: ViewTools, signal: AbortSignal) => Effect.Effect<A, never, R>,
): ElementResource<E, A, Exclude<R, Scope.Scope>> => {
  const owner = MutableRef.make(Option.none<Mount<E, A>>())
  const active = () => Option.filter(MutableRef.get(owner), (mount) => !mount.signal.aborted)
  // The renderer commits before starting the mount. More draws can commit
  // while an earlier scope's asynchronous finalizers still have the element.
  const pending = MutableRef.make(Option.none<(value: A) => void>())
  const definition = ref<E>()

  const mount = Effect.fnUntraced(function*(element: E, tools: ViewTools, signal: AbortSignal, initial: (value: A) => void) {
    const slot = yield* Effect.acquireRelease(
      Effect.suspend(() => Option.match(active(), {
        onSome: () => Effect.die(new ElementResourceInUse()),
        onNone: () => {
          // A manual inspector remount uses this binding's original callback.
          const commit = Option.getOrElse(MutableRef.getAndSet(pending, Option.none()), () => initial)
          const slot = { element, signal, commit, value: Option.none<A>() }
          MutableRef.set(owner, Option.some(slot))
          return Effect.succeed(slot)
        },
      })),
      (slot) => Effect.sync(() => {
        MutableRef.update(owner, (current) => Option.filter(current, (held) => held !== slot))
      }),
    )
    const value = yield* acquire(element, tools, signal)
    for (const current of Option.toArray(Option.filter(active(), (held) => held === slot))) {
      current.value = Option.some(value)
      current.commit(value)
    }
  })

  const bind = (commit: (value: A) => void): RefBinding<E, Exclude<R, Scope.Scope>> => ({
    ...definition((element, tools, signal) => mount(element, tools, signal, commit))(),
    commit: (element) => Option.match(active(), {
      onNone: () => { MutableRef.set(pending, Option.some(commit)) },
      onSome: (slot) => {
        for (const current of Option.toArray(Option.liftPredicate(slot, (held) => held.element === element))) {
          current.commit = commit
          for (const value of Option.toArray(current.value)) commit(value)
        }
      },
    }),
  })
  const use = (command: (value: A) => void) => Effect.sync(() => {
    for (const value of Option.toArray(Option.flatMap(active(), (held) => held.value))) command(value)
  })
  return Object.freeze({ bind, use, toJSON: constUndefined })
}
