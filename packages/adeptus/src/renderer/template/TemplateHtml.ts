import { Option, Result } from "effect"
import { escapeAttribute, escapeText, voidTags } from "../Html"
import { FOLDED, noSlots, rootAttributes, slotAttributes, type Slots } from "../Markers"
import type { RenderedView, ServerViewTarget } from "../view/ViewRenderer"
import type { Described, Description } from "./Description"
import { InvalidTemplate } from "./errors"

/** A write consumes each requested slot at the first matching element in document order.
 * Children replaced by a slot cannot supply slots to the enclosing view. */
const write = (root: Description, slots: Slots) => {
  const remaining = new Map<keyof Slots, string>()
  for (const slot of ["outlet", "frame"] as const) {
    const html = slots[slot]
    if (Option.isSome(html)) remaining.set(slot, html.value)
  }
  const visit = (node: Description): string => {
    if (node._tag === "Text") return escapeText(node.text)
    const folded = node.attributes.hidden === "until-found" ? ` ${FOLDED}` : ""
    const open = `<${node.tag}${Object.entries(node.attributes)
      .map(([name, value]) => ` ${name}="${escapeAttribute(value)}"`)
      .join("")}${folded}>`
    if (voidTags.has(node.tag)) return open
    for (const [slot, html] of remaining) {
      if (Object.hasOwn(node.attributes, slotAttributes[slot])) {
        remaining.delete(slot)
        return wrap(open, node.tag, html)
      }
    }
    return wrap(open, node.tag, node.children.map(visit).join(""))
  }
  const html = visit(root)
  return { html, remaining }
}

/** HTML drops the first newline after these opening tags. */
const wrap = (open: string, tag: string, content: string): string =>
  open + ((tag === "textarea" || tag === "pre") && content.startsWith("\n") ? "\n" : "") + content + `</${tag}>`

/** The escaped HTML of a description or a resource's late branch.
 *
 * @since 0.1.0
 * @category Components
 */
export const htmlOf = (node: Description, slots: Slots = noSlots): string => write(node, slots).html

/** A server view must contain a reachable marker for each child it was given. */
export const writeView = (
  described: Described,
  target: ServerViewTarget,
): Result.Result<RenderedView<InvalidTemplate>, InvalidTemplate> => {
  const root = { ...described.node, attributes: { ...described.node.attributes, ...rootAttributes(target) } }
  const { html, remaining } = write(root, target.slots)
  return remaining.size === 0
    ? Result.succeed({ html, regions: described.regions })
    : Result.fail(new InvalidTemplate({ reason: "MissingSlot", detail: [...remaining.keys()].join(", ") }))
}
