import { toastProgress } from "@ui-sdk/core/renderer"
import {
  createToaster,
  toast,
  toastRegion,
  type Toaster as SdkToaster,
  type ToastOptions as SdkToastMessageOptions,
  type ToastRegionOptions as SdkToastOptions,
} from "@ui-sdk/core/toast"
import { Cause, Effect, Exit } from "effect"
import {
  createParts,
  heading,
  localPrimitive,
  makePrimitive,
  type PrimitiveHandle,
  type PrimitiveInit,
} from "../primitive"

/**
 * The handle `Toast.make` returns. Parts take it, or a `Toast.local` handle, as their second
 * argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type ToastHandle = PrimitiveHandle<typeof toastRegion>

const toastRegionParts = createParts(toastRegion, {
  region: "div",
  list: "div",
  root: "div",
  title: heading("h3"),
  description: "p",
  action: { tag: "button", defaultAttrs: { type: "button" } },
  close: { tag: "button", defaultAttrs: { type: "button" } },
  progress: { tag: "div", optional: true, feature: toastProgress },
})

type Message<Content> = Content | ToastMessageOptions<Content>
type Show<Content> = (message: Message<Content>, options?: ToastMessageOptions<Content>) => Effect.Effect<string>

/**
 * What `track` shows while an Effect runs and once it ends.
 *
 * `success` and `error` may be functions of the Effect's value or failure. Without the one
 * that applies, the toast closes when the Effect ends.
 *
 * @since 0.2.0
 * @category Controls
 */
export interface ToastTrack<Content, A> {
  readonly loading: Message<Content>
  readonly success?: Message<Content> | ((value: A) => Message<Content>)
  readonly error?: Message<Content> | ((error: unknown) => Message<Content>)
}

/**
 * A toast queue as Effects. Each call that shows a toast returns its id.
 *
 * `Toast` itself holds the shared queue, and `Toast.makeToaster` makes another.
 *
 * @since 0.2.0
 * @category Controls
 */
export interface Toasts<Content> {
  /**
   * The queue itself, for a region that shows it: `Toast.make({ id, toaster })`.
   *
   * @since 0.2.0
   * @category Controls
   */
  readonly toaster: Toaster<Content>
  /**
   * Shows a toast with a message, or with its options, and returns its id.
   *
   * @since 0.2.0
   * @category Controls
   */
  readonly show: Show<Content>
  /**
   * Shows a success toast and returns its id.
   *
   * @since 0.2.0
   * @category Controls
   */
  readonly success: Show<Content>
  /**
   * Shows an error toast, announced assertively, and returns its id.
   *
   * @since 0.2.0
   * @category Controls
   */
  readonly error: Show<Content>
  /**
   * Shows an informational toast and returns its id.
   *
   * @since 0.2.0
   * @category Controls
   */
  readonly info: Show<Content>
  /**
   * Shows a warning toast and returns its id.
   *
   * @since 0.2.0
   * @category Controls
   */
  readonly warning: Show<Content>
  /**
   * Shows a loading toast, which stays until it is updated or dismissed, and returns its id.
   *
   * @since 0.2.0
   * @category Controls
   */
  readonly loading: Show<Content>
  /**
   * Shows `loading` while the Effect runs, then `success` or `error`. The Effect's result is
   * unchanged.
   *
   * @since 0.2.0
   * @category Controls
   */
  readonly track: <A>(
    messages: ToastTrack<Content, A>,
  ) => <E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
  /**
   * Changes the message or options of the toast with this id, and succeeds with `true` once
   * it is changed.
   *
   * @since 0.2.0
   * @category Controls
   */
  readonly update: (id: string, options: Message<Content>) => Effect.Effect<boolean>
  /**
   * Closes the toast with this id.
   *
   * @since 0.2.0
   * @category Controls
   */
  readonly dismiss: (id: string) => Effect.Effect<void>
  /**
   * Closes every toast in the queue.
   *
   * @since 0.2.0
   * @category Controls
   */
  readonly dismissAll: Effect.Effect<void>
}

const show =
  <Content>(add: (message: Message<Content>, options?: ToastMessageOptions<Content>) => string): Show<Content> =>
  (message, options) =>
    Effect.sync(() => add(message, options))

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
  track:
    <A>(messages: ToastTrack<Content, A>) =>
    <E, R>(effect: Effect.Effect<A, E, R>) =>
      Effect.suspend(() => {
        const settled = Promise.withResolvers<A>()
        settled.promise.catch(() => undefined)
        toaster.promise(settled.promise, messages)
        return Effect.onExit(effect, (exit) =>
          Effect.sync(() =>
            Exit.match(exit, {
              onSuccess: settled.resolve,
              onFailure: (cause) => settled.reject(Cause.squash(cause)),
            }),
          ),
        )
      }),
  update: (id, options) => Effect.sync(() => toaster.update(id, options)),
  dismiss: (id) => Effect.sync(() => toaster.dismiss(id)),
  dismissAll: Effect.sync(() => toaster.dismiss()),
})

/**
 * Toasts: short messages in a region of the screen, shown from any Effect.
 *
 * Draw the region once with `Toast.make` and its parts: `Region` takes `role="region"` while
 * it has toasts, and `List` holds one `Root` per toast, drawn with the toast's id. `Title`,
 * `Description`, `Action`, `Close` and `Progress` take that id from the `Root` they sit in.
 * `Progress` is drawn while the toast has a time to run out. Read the toasts to draw with
 * `readPartState(handle, "region")`. `Toast.success("Saved")`, `Toast.error(...)` and the other
 * functions show toasts on the shared queue, and `Toast.track` follows an Effect from a
 * loading toast to its outcome. It has no form input.
 *
 * @example
 * ```ts
 * import { Context, Effect, Layer } from "effect"
 * import { Page } from "@adeptus/core/web"
 * import { readPartState } from "@adeptus/ui/primitive"
 * import { Toast } from "@adeptus/ui/toast"
 *
 * const makeToasts = Toast.make({ id: "toasts" })
 * class Toasts extends Context.Service<Toasts, Effect.Success<typeof makeToasts>>()("app/Toasts") {
 *   static readonly layer = Layer.effect(Toasts, makeToasts)
 * }
 *
 * export const Region = Page.component({
 *   uses: { toasts: Toasts },
 *   follows: ({ toasts }) => ({ tick: toasts.tick }),
 * }, (_, { toasts }, ui) => toasts.render({}, () =>
 *   Toast.Region(ui, toasts, {},
 *     Toast.List(ui, toasts, {},
 *       ...readPartState(toasts, "region").toasts.map(({ toast }) =>
 *         Toast.Root(ui, toasts, { slotProps: { id: toast.id } },
 *           Toast.Title(ui, toasts, {}, String(toast.title ?? "")),
 *           Toast.Close(ui, toasts, {}, "Dismiss"),
 *           Toast.Progress(ui, toasts, { attrs: { class: "toast-timer" } })))))))
 *
 * export const save = (write: Effect.Effect<void, string>) =>
 *   write.pipe(Toast.track({ loading: "Saving", success: "Saved", error: "Not saved" }))
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const Toast = {
  /**
   * The `@ui-sdk/core` primitive behind the toast region: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: toastRegion,
  /**
   * Creates a toast region that lives as long as the current `Scope`, for a layer or a
   * service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<ToastOptions>) => makePrimitive(toastRegion, options),
  /**
   * Creates a toast region owned by one `Page.component`: allocate it in the component's
   * `state` and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<ToastOptions>) => localPrimitive(toastRegion, options),
  ...toastRegionParts,
  // Parts newer than the control. The API reference describes each from its slot.
  /** @since 0.2.0 */
  Progress: toastRegionParts.Progress,
  /** The shared queue, which a region without its own `toaster` shows. */
  ...toastsOf(toast),
  /**
   * Makes a second queue, for a region with its own place and toasts. Pass its `toaster` to
   * that region's `Toast.make`.
   *
   * @since 0.2.0
   * @category Controls
   */
  makeToaster: <Content = string>(options: Parameters<typeof createToaster>[0] = {}) =>
    Effect.sync(() => toastsOf(createToaster<Content>(options))),
} as const

/**
 * A toast queue from `@ui-sdk/core/toast`: calling it shows a toast, and its methods update
 * and dismiss toasts.
 *
 * `Toasts.toaster` is the queue behind `Toast` or `Toast.makeToaster`. Pass it to the
 * region's `Toast.make` as `toaster`. Its methods change the queue directly, while `Toasts`
 * makes the same changes as Effects.
 *
 * @since 0.2.0
 * @category Controls
 */
export type Toaster<Content = string> = SdkToaster<Content>

/**
 * The options of one toast from `@ui-sdk/core/toast`, such as its `title`, `description`,
 * `type`, `duration` and `action`, which `Toast.show`, `Toast.success` and the other
 * functions take.
 *
 * Each option's comment in the SDK describes its behaviour.
 *
 * @since 0.2.0
 * @category Controls
 */
export type ToastMessageOptions<Content = unknown> = SdkToastMessageOptions<Content>

/**
 * The options of the `toastRegion` primitive from `@ui-sdk/core/toast`, which `Toast.make`
 * and `Toast.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type ToastOptions = SdkToastOptions
