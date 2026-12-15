import { avatar, type AvatarOptions as SdkAvatarOptions } from "@ui-sdk/core/avatar"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

/**
 * The handle `Avatar.make` returns. Parts take it, or a `Avatar.local` handle, as their second
 * argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type AvatarHandle = PrimitiveHandle<typeof avatar>

const avatarParts = createParts(avatar, {
  root: "div",
  image: "img",
  fallback: "div",
})

/**
 * A person's image with a fallback, such as initials, for when the image is not loaded.
 *
 * It follows no WAI-ARIA pattern: `Image` stays `aria-hidden` until it has loaded and
 * `Fallback` stands in for it. `onLoadingStatusChange` reports `"loading"`, `"loaded"`,
 * `"error"` and `"idle"`. It has no form input of its own.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { Avatar } from "@adeptus/ui/avatar"
 *
 * export const Author = Page.component({
 *   state: () => ({ avatar: Avatar.local({ id: "author-avatar" }) }),
 * }, (_, __, ui) => {
 *   const { avatar } = ui.state.value
 *   return avatar.render({}, () => Avatar.Root(ui, avatar, {},
 *     Avatar.Image(ui, avatar, { attrs: { src: "/people/ada.png", alt: "Ada Lovelace" } }),
 *     Avatar.Fallback(ui, avatar, {}, "AL")))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const Avatar = {
  /**
   * The `@ui-sdk/core` primitive behind the avatar: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: avatar,
  /**
   * Creates an avatar that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<AvatarOptions>) => makePrimitive(avatar, options),
  /**
   * Creates an avatar owned by one `Page.component`: allocate it in the component's `state` and
   * draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<AvatarOptions>) => localPrimitive(avatar, options),
  ...avatarParts,
} as const

/**
 * The options of the `avatar` primitive from `@ui-sdk/core/avatar`, which
 * `Avatar.make` and `Avatar.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type AvatarOptions = SdkAvatarOptions
