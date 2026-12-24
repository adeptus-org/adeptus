import {
  field,
  type FieldOptions as SdkFieldOptions,
  fieldGroup,
  fieldSet,
  type FieldSetOptions as SdkFieldSetOptions,
} from "@ui-sdk/core/field"
import { attrs as partAttrs } from "@ui-sdk/core/renderer"
import type { TemplateNode } from "@adeptus/core/renderer/template"
import {
  createParts,
  localPrimitive,
  makePrimitive,
  resolvePart,
  type PrimitiveHandle,
  type PrimitiveInit,
} from "../primitive"

/**
 * The handle `Field.make` returns. Parts take it, or a `Field.local` handle, as their second
 * argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type FieldHandle = PrimitiveHandle<typeof field>

const fieldParts = createParts(field, {
  root: "div",
  label: "label",
  description: "p",
  error: { tag: "div", optional: true },
  control: "input",
})

// The SDK adopts a nested text control on mount. Give the server HTML the
// same association without mutating templates reused by another field.
const Root: typeof fieldParts.Root = (ui, handle, options, ...children) => {
  const root = fieldParts.Root(ui, handle, options, ...children)
  const fallback = `${handle.instance.id}-control`
  type Node = TemplateNode<unknown, unknown>
  // Before mount the SDK assumes default IDs, even for parts that were not drawn.
  const descriptions = (node: Node): string[] => {
    if (node._tag === "Fragment") return node.children.flatMap(descriptions)
    if (node._tag !== "Element") return []
    const slot = node.attrs["data-slot"]
    if (slot === "field") return []
    if ((slot === "field-description" || slot === "field-error") && typeof node.attrs.id === "string")
      return [node.attrs.id]
    return node.children.flatMap(descriptions)
  }
  let found = false
  let id = fallback
  const wire = (node: Node): Node => {
    if (found) return node
    if (node._tag !== "Element" && node._tag !== "Fragment") return node
    if (node._tag === "Element") {
      const slot = node.attrs["data-slot"]
      if (slot === "field") return node
      if (slot === "field-control" || ((slot === "input" || slot === "textarea") && node.attrs.type !== "hidden")) {
        found = true
        if (typeof node.attrs.id === "string") id = node.attrs.id
        if (slot === "field-control") return node
        // Read the SDK's control attributes without mounting a second control on the input.
        const describedBy = node.attrs["aria-describedby"]
        const own = typeof describedBy === "string" ? describedBy.split(/\s+/).filter(Boolean) : []
        const ids = new Set([...own, ...root.children.flatMap(descriptions)])
        const control = partAttrs(resolvePart(handle, "control").part)
        return {
          ...node,
          attrs: {
            ...node.attrs,
            id,
            "aria-describedby": ids.size ? [...ids].join(" ") : describedBy,
            "aria-invalid": control["aria-invalid"] ?? node.attrs["aria-invalid"],
            disabled: control.disabled ?? node.attrs.disabled,
          },
        }
      }
    }
    const nested = node.children.map(wire)
    return found ? { ...node, children: nested } : node
  }
  const wired = root.children.map(wire)
  if (!found) return root
  if (id === fallback) return { ...root, children: wired }
  const label = (node: Node): Node => {
    if (node._tag !== "Element" && node._tag !== "Fragment") return node
    if (node._tag === "Element") {
      if (node.attrs["data-slot"] === "field") return node
      if (node.attrs["data-slot"] === "field-label" && node.attrs.for === fallback)
        return { ...node, attrs: { ...node.attrs, for: id } }
    }
    return { ...node, children: node.children.map(label) }
  }
  return { ...root, children: wired.map(label) }
}

/**
 * A form field that ties a label, a description and an error message to its control.
 *
 * `Control` is the `<input>` people type in: it carries `aria-labelledby`, `aria-describedby`
 * and `aria-invalid`, `Label` points at it, and `Error` follows the SDK’s visibility and `slotProps.match` rules.
 * A control of this package, such as `Input.Root`, can take its place inside `Root`, which
 * links its label to a nested `Input` or `Textarea` before hydration. `disabled` and `invalid` apply to either. The
 * field's `name` is the one a control found inside `Root` submits under: give `Control` its
 * own `name` in its `attrs`. A `Select` trigger inside `Root` leaves naming itself to `Label`.
 * Give each of several `Description` or `Error` parts its own `value` in `slotProps`, which
 * tells them apart.
 *
 * For a server validation result, pass `invalid` through `render` on each draw.
 * For native browser validation, use `Field.make` and follow `field.tick` so the
 * component redraws when the browser reports an error or the user corrects it.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { Field } from "@adeptus/ui/field"
 *
 * export const Email = Page.component({
 *   state: () => ({ field: Field.local({ id: "email-field", name: "email" }) }),
 * }, ({ invalid }: { invalid: boolean }, _, ui) => {
 *   const { field } = ui.state.value
 *   return field.render({ invalid }, () => Field.Root(ui, field, {},
 *     Field.Label(ui, field, {}, "Email"),
 *     Field.Control(ui, field, { attrs: { type: "email", name: "email", required: true } }),
 *     Field.Description(ui, field, {}, "We never share it."),
 *     Field.Error(ui, field, {}, "Enter a valid email.")))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const Field = {
  /**
   * The `@ui-sdk/core` primitive behind the field: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: field,
  /**
   * Creates a field that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<FieldOptions>) => makePrimitive(field, options),
  /**
   * Creates a field owned by one `Page.component`: allocate it in the component's `state` and
   * draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<FieldOptions>) => localPrimitive(field, options),
  ...fieldParts,
  Root,
} as const

/**
 * The handle `FieldGroup.make` returns. Parts take it, or a `FieldGroup.local` handle, as
 * their second argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type FieldGroupHandle = PrimitiveHandle<typeof fieldGroup>

const fieldGroupParts = createParts(fieldGroup, {
  group: "div",
})

/**
 * A container that lays several fields out together.
 *
 * `Group` has no role and no state of its own. Use `FieldSet` to name a group of controls and
 * disable it. It has no form input of its own.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { FieldGroup } from "@adeptus/ui/field"
 *
 * export const Address = Page.component({
 *   state: () => ({ group: FieldGroup.local({ id: "address" }) }),
 * }, (_, __, ui) => {
 *   const { group } = ui.state.value
 *   return group.render({}, () => FieldGroup.Group(ui, group, {},
 *     ui.el("input", { name: "street", "aria-label": "Street" }),
 *     ui.el("input", { name: "city", "aria-label": "City" })))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const FieldGroup = {
  /**
   * The `@ui-sdk/core` primitive behind the field group: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: fieldGroup,
  /**
   * Creates a field group that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<Parameters<typeof fieldGroup>[0]>) => makePrimitive(fieldGroup, options),
  /**
   * Creates a field group owned by one `Page.component`: allocate it in the component's
   * `state` and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<Parameters<typeof fieldGroup>[0]>) => localPrimitive(fieldGroup, options),
  ...fieldGroupParts,
} as const

/**
 * The handle `FieldSet.make` returns. Parts take it, or a `FieldSet.local` handle, as their
 * second argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type FieldSetHandle = PrimitiveHandle<typeof fieldSet>

const fieldSetParts = createParts(fieldSet, {
  set: "fieldset",
  legend: "legend",
  description: "p",
})

/**
 * A `<fieldset>` of related fields with a legend.
 *
 * `Set` draws the native `<fieldset>`, `Legend` its `<legend>` and `Description` a description
 * of the whole group. `disabled` disables every control inside. It has no form input of its
 * own.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { FieldSet } from "@adeptus/ui/field"
 *
 * export const Shipping = Page.component({
 *   state: () => ({ set: FieldSet.local({ id: "shipping" }) }),
 * }, (_, __, ui) => {
 *   const { set } = ui.state.value
 *   return set.render({}, () => FieldSet.Set(ui, set, {},
 *     FieldSet.Legend(ui, set, {}, "Shipping"),
 *     FieldSet.Description(ui, set, {}, "Where the order goes."),
 *     ui.el("input", { name: "street", "aria-label": "Street" })))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const FieldSet = {
  /**
   * The `@ui-sdk/core` primitive behind the field set: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: fieldSet,
  /**
   * Creates a field set that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<FieldSetOptions>) => makePrimitive(fieldSet, options),
  /**
   * Creates a field set owned by one `Page.component`: allocate it in the component's `state`
   * and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<FieldSetOptions>) => localPrimitive(fieldSet, options),
  ...fieldSetParts,
} as const

/**
 * The options of the `field` primitive from `@ui-sdk/core/field`, which
 * `Field.make` and `Field.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type FieldOptions = SdkFieldOptions

/**
 * The options of the `fieldSet` primitive from `@ui-sdk/core/field`, which
 * `FieldSet.make` and `FieldSet.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type FieldSetOptions = SdkFieldSetOptions
