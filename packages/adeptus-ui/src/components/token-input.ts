import { tokenInput, type TokenInputOptions as SdkTokenInputOptions } from "@ui-sdk/core/token-input"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

/**
 * The handle `TokenInput.make` returns. Parts take it, or a `TokenInput.local` handle, as
 * their second argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type TokenInputHandle = PrimitiveHandle<typeof tokenInput>

const tokenInputParts = createParts(tokenInput, {
  root: "div",
  editor: "div",
  token: "div",
  "token-remove": { tag: "button", defaultAttrs: { type: "button" } },
  "form-input": "input",
})

/**
 * A rich text input that holds tokens, such as mentions, among its text.
 *
 * `Editor` is a multi-line `textbox` that edits the text and draws each `Token`, which a
 * `TokenRemove` can remove. `onSubmit` runs on the submit shortcut. `FormInput` is a hidden
 * input that submits the value under `name`.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { TokenInput } from "@adeptus/ui/token-input"
 *
 * export const Message = Page.component({
 *   state: () => ({ message: TokenInput.local({ id: "message", name: "message" }) }),
 * }, (_, __, ui) => {
 *   const { message } = ui.state.value
 *   return message.render({}, () => TokenInput.Root(ui, message, {},
 *     TokenInput.Editor(ui, message, { attrs: { "aria-label": "Message" } }),
 *     TokenInput.FormInput(ui, message)))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const TokenInput = {
  /**
   * The `@ui-sdk/core` primitive behind the token input: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: tokenInput,
  /**
   * Creates a token input that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<TokenInputOptions>) => makePrimitive(tokenInput, options),
  /**
   * Creates a token input owned by one `Page.component`: allocate it in the component's
   * `state` and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<TokenInputOptions>) => localPrimitive(tokenInput, options),
  ...tokenInputParts,
} as const

/**
 * The options of the `tokenInput` primitive from `@ui-sdk/core/token-input`, which
 * `TokenInput.make` and `TokenInput.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type TokenInputOptions = SdkTokenInputOptions
