import {
  createToaster,
  toast,
  toastRegion,
  type Toaster,
  type ToastOptions as ToastMessageOptions,
  type ToastRegionOptions as ToastOptions,
} from "@ui-sdk/core/toast"
import { Cause, Effect, Exit } from "effect"
import { createParts, heading, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type ToastHandle = PrimitiveHandle<typeof toastRegion>

const toastRegionParts = createParts(toastRegion, {
  region: "div",
  list: "div",
  root: "div",
  title: heading("h3"),
  description: "p",
  action: { tag: "button", defaultAttrs: { type: "button" } },
  close: { tag: "button", defaultAttrs: { type: "button" } },
  progress: { tag: "div", optional: true },
})

type Message<Content> = Content | ToastMessageOptions<Content>
type Show<Content> = (message: Message<Content>, options?: ToastMessageOptions<Content>) => Effect.Effect<string>

/** What `track` shows while an Effect runs and once it ends. */
export interface ToastTrack<Content, A> {
  readonly loading: Message<Content>
  readonly success?: Message<Content> | ((value: A) => Message<Content>)
  readonly error?: Message<Content> | ((error: unknown) => Message<Content>)
}

/** A toast queue as Effects. Each call returns the toast's id. */
export interface Toasts<Content> {
  /** The queue itself, for a region that shows it: `Toast.make({ id, toaster })`. */
  readonly toaster: Toaster<Content>
  readonly show: Show<Content>
  readonly success: Show<Content>
  readonly error: Show<Content>
  readonly info: Show<Content>
  readonly warning: Show<Content>
  readonly loading: Show<Content>
  /** Shows `loading` while the Effect runs, then `success` or `error`. The Effect's result is unchanged. */
  readonly track: <A>(messages: ToastTrack<Content, A>) => <E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
  readonly update: (id: string, options: Message<Content>) => Effect.Effect<boolean>
  readonly dismiss: (id: string) => Effect.Effect<void>
  readonly dismissAll: Effect.Effect<void>
}

const show = <Content>(add: (message: Message<Content>, options?: ToastMessageOptions<Content>) => string): Show<Content> =>
  (message, options) => Effect.sync(() => add(message, options))

const toastsOf = <Content>(toaster: Toaster<Content>): Toasts<Content> => ({
  toaster,
  show: show(toaster),
  success: show(toaster.success),
  error: show(toaster.error),
  info: show(toaster.info),
  warning: show(toaster.warning),
  loading: show(toaster.loading),
  // The toaster settles the toast from a Promise. This one only reports how the
  // Effect ended, so the queue keeps its own rules, such as a toast dismissed
  // while loading staying closed.
  track: <A>(messages: ToastTrack<Content, A>) => <E, R>(effect: Effect.Effect<A, E, R>) => Effect.suspend(() => {
    const settled = Promise.withResolvers<A>()
    settled.promise.catch(() => undefined)
    toaster.promise(settled.promise, messages)
    return Effect.onExit(effect, exit => Effect.sync(() => Exit.match(exit, {
      onSuccess: settled.resolve,
      onFailure: cause => settled.reject(Cause.squash(cause)),
    })))
  }),
  update: (id, options) => Effect.sync(() => toaster.update(id, options)),
  dismiss: id => Effect.sync(() => toaster.dismiss(id)),
  dismissAll: Effect.sync(() => toaster.dismiss()),
})

export const Toast = {
  primitive: toastRegion,
  make: (options: PrimitiveInit<ToastOptions>) => makePrimitive(toastRegion, options),
  local: (options: PrimitiveInit<ToastOptions>) => localPrimitive(toastRegion, options),
  ...toastRegionParts,
  /** The shared queue, which a region without its own `toaster` shows. */
  ...toastsOf(toast),
  /** A second queue, for a region with its own place and toasts. */
  makeToaster: <Content = string>(options: Parameters<typeof createToaster>[0] = {}) =>
    Effect.sync(() => toastsOf(createToaster<Content>(options))),
} as const

export type { Toaster, ToastMessageOptions, ToastOptions }
