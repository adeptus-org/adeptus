import { Array as Arr, Boolean as Bool, Option, Result } from "effect"
import { constVoid } from "effect/Function"
import type { Live } from "./Description"

/** What the components that follow refs are drawn in: a document, or another host. */
export interface LiveHost<E> {
  /** Whether `inner` is under `outer`. */
  readonly within: (outer: E, inner: E) => boolean
  /** Follows what a component follows until the signal aborts, and says when one changed. */
  readonly follow: (live: Live, changed: () => void, until: AbortSignal) => void
  /** Draws one again: its own element, and what is under it. */
  readonly draw: (element: E, live: Live) => void
  /** Once all that changed are drawn. */
  readonly drawn: () => void
  /** What a drawing threw. No navigation is under way to take it. */
  readonly failed: (error: unknown) => void
}

/**
 * The components on screen that follow refs, by their elements. When a ref of one
 * changes it is drawn again by itself, once whatever changed it is done: several
 * changes at once, or one that an outer and an inner component both follow, draw each
 * once.
 */
export interface LiveElements<E> {
  /** Whether an element is a component's that follows refs. */
  readonly has: (element: E) => boolean
  /** Follows what an element's component follows, in place of what it followed
   * before: nothing, when it is such a component's no longer. */
  readonly follow: (element: E, live: Option.Option<Live>) => void
  /** Ends what every one of them follows. */
  readonly end: () => void
}

export const liveElements = <E>(host: LiveHost<E>): LiveElements<E> => {
  const lives = new Map<E, { readonly lifetime: AbortController; readonly live: Live }>()
  /** Those whose refs changed since they were drawn, until the next drawing. */
  const changed = new Set<E>()

  const drawAll = (elements: ReadonlyArray<E>) => {
    const failed = Result.getFailure(Result.try(() => {
      for (const element of elements) {
        for (const { live } of Option.toArray(Option.fromNullishOr(lives.get(element)))) host.draw(element, live)
      }
      host.drawn()
    }))
    for (const error of Option.toArray(failed)) host.failed(error)
  }

  const drawChanged = () => {
    const elements = Array.from(changed)
    changed.clear()
    // The outermost only: drawn again, it draws those inside it again too. None, when
    // their view left the screen in the meantime.
    const outermost = elements.filter((one) => !elements.some((other) => other !== one && host.within(other, one)))
    Arr.match(outermost, { onEmpty: constVoid, onNonEmpty: drawAll })
  }

  const drawLater = (element: E) => {
    // One drawing for all that change before it runs.
    const first = changed.size === 0
    changed.add(element)
    Bool.match(first, { onTrue: () => queueMicrotask(drawChanged), onFalse: constVoid })
  }

  const unfollow = (element: E) => {
    lives.get(element)?.lifetime.abort()
    lives.delete(element)
    changed.delete(element)
  }

  return {
    has: (element) => lives.has(element),
    follow: (element, live) => {
      unfollow(element)
      for (const component of Option.toArray(live)) {
        const lifetime = new AbortController()
        lives.set(element, { lifetime, live: component })
        host.follow(component, () => drawLater(element), lifetime.signal)
      }
    },
    end: () => {
      for (const element of Array.from(lives.keys())) unfollow(element)
    },
  }
}
