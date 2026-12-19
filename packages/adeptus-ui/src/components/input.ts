import {
  input,
  type InputOptions as SdkInputOptions,
  inputGroup,
  type InputGroupOptions as SdkInputGroupOptions,
  textarea,
  type TextareaOptions as SdkTextareaOptions,
} from "@ui-sdk/core/input"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

/**
 * The handle `Input.make` returns. Parts take it, or a `Input.local` handle, as their second
 * argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type InputHandle = PrimitiveHandle<typeof input>

const inputParts = createParts(input, {
  root: "input",
})

/**
 * A text input over a native `<input>`.
 *
 * `Root` draws the native `<input>`, which keeps its own role and submits under its `name`
 * attribute. `Root` is the form input.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { Input } from "@adeptus/ui/input"
 *
 * export const Search = Page.component({
 *   state: () => ({ search: Input.local({ id: "search" }) }),
 * }, (_, __, ui) => {
 *   const { search } = ui.state.value
 *   return search.render({}, () =>
 *     Input.Root(ui, search, { attrs: { type: "search", name: "q", "aria-label": "Search" } }))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const Input = {
  /**
   * The `@ui-sdk/core` primitive behind the input: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: input,
  /**
   * Creates an input that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<InputOptions>) => makePrimitive(input, options),
  /**
   * Creates an input owned by one `Page.component`: allocate it in the component's `state` and
   * draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<InputOptions>) => localPrimitive(input, options),
  ...inputParts,
} as const

/**
 * The handle `InputGroup.make` returns. Parts take it, or a `InputGroup.local` handle, as
 * their second argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type InputGroupHandle = PrimitiveHandle<typeof inputGroup>

const inputGroupParts = createParts(inputGroup, {
  group: "div",
  clear: { tag: "button", defaultAttrs: { type: "button" } },
})

/**
 * A container for an input and the buttons beside it, such as one that clears it.
 *
 * `Group` holds the input and `Clear` is a button that empties it. It has no form input of its
 * own.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { Input, InputGroup } from "@adeptus/ui/input"
 *
 * export const Filter = Page.component({
 *   state: () => ({ group: InputGroup.local({ id: "filter-group" }), input: Input.local({ id: "filter" }) }),
 * }, (_, __, ui) => {
 *   const { group, input } = ui.state.value
 *   return group.render({}, () => InputGroup.Group(ui, group, {},
 *     input.render({}, () => Input.Root(ui, input, { attrs: { "aria-label": "Filter" } })),
 *     InputGroup.Clear(ui, group, {}, "Clear")))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const InputGroup = {
  /**
   * The `@ui-sdk/core` primitive behind the input group: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: inputGroup,
  /**
   * Creates an input group that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<InputGroupOptions>) => makePrimitive(inputGroup, options),
  /**
   * Creates an input group owned by one `Page.component`: allocate it in the component's
   * `state` and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<InputGroupOptions>) => localPrimitive(inputGroup, options),
  ...inputGroupParts,
} as const

/**
 * The handle `Textarea.make` returns. Parts take it, or a `Textarea.local` handle, as their
 * second argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type TextareaHandle = PrimitiveHandle<typeof textarea>

const textareaParts = createParts(textarea, {
  root: "textarea",
})

// A form in another window has its own DOM constructors.
const canQuery = (node: Node): node is ParentNode => "querySelectorAll" in node

// The SDK recognizes the shortcut but its requestSubmit() omits the submitter.
// Activate the first submit button in tree order, including form-associated
// controls outside the form. A disabled default must not select another action.
const submitDefault = (control: Element, form: HTMLFormElement) => {
  // Named fields can shadow getRootNode and requestSubmit on the form.
  const root = control.getRootNode()
  if (!canQuery(root)) return
  for (const button of root.querySelectorAll<HTMLButtonElement | HTMLInputElement>(
    "button, input[type=submit], input[type=image]",
  )) {
    if (button.form === form && (button.type === "submit" || button.type === "image")) {
      button.click()
      return
    }
  }
  const view = control.ownerDocument.defaultView ?? globalThis
  view.HTMLFormElement.prototype.requestSubmit.call(form)
}

// The SDK checks for a callback before it consumes Enter. Resolve the default
// at keydown, since a mounted textarea can gain or lose its form association.
const formTextarea: typeof textarea = /*#__PURE__*/ Object.assign((initial: Parameters<typeof textarea>[0]) => {
  const withSubmit = <T extends SdkTextareaOptions>(options: T): T => {
    if (options.onSubmit || !options.submitShortcut) return options
    return Object.defineProperty({ ...options }, "onSubmit", {
      get: () => {
        const control = instance.api.internal.control()
        const form = control?.form
        return form ? () => submitDefault(control, form) : undefined
      },
    })
  }
  const instance = textarea(withSubmit(initial))
  const commit = instance.setOptions.bind(instance)
  instance.setOptions = (next) => commit(withSubmit(next))
  return instance
}, textarea)

/**
 * A multi-line text input that can grow with its text and submit on a shortcut.
 *
 * `Root` draws the native `<textarea>`. `autoResize` grows and shrinks it with the text, and
 * `submitShortcut` activates the form's default submit button, including its name
 * and value. An explicit `onSubmit` takes over the shortcut. `Root` is the form input.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { Textarea } from "@adeptus/ui/input"
 *
 * export const Comment = Page.component({
 *   state: () => ({ comment: Textarea.local({ id: "comment", autoResize: true }) }),
 * }, (_, __, ui) => {
 *   const { comment } = ui.state.value
 *   return comment.render({}, () =>
 *     Textarea.Root(ui, comment, { attrs: { name: "comment", "aria-label": "Comment" } }))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const Textarea = {
  /**
   * The `@ui-sdk/core` primitive behind the textarea: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: textarea,
  /**
   * Creates a textarea that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<TextareaOptions>) => makePrimitive(formTextarea, options),
  /**
   * Creates a textarea owned by one `Page.component`: allocate it in the component's `state`
   * and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<TextareaOptions>) => localPrimitive(formTextarea, options),
  ...textareaParts,
} as const

/**
 * The options of the `input` primitive from `@ui-sdk/core/input`, which
 * `Input.make` and `Input.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type InputOptions = SdkInputOptions

/**
 * The options of the `inputGroup` primitive from `@ui-sdk/core/input`, which
 * `InputGroup.make` and `InputGroup.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type InputGroupOptions = SdkInputGroupOptions

/**
 * The options of the `textarea` primitive from `@ui-sdk/core/input`, which
 * `Textarea.make` and `Textarea.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type TextareaOptions = SdkTextareaOptions
