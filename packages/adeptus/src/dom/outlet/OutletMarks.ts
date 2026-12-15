/**
 * Where a view's children go: the element a layout marks for its pages and a frame
 * for its state, found in the view's own markup.
 */
import { Array as Arr, Option } from "effect"
import type { RouteId } from "../../core/Ids"
import { voidTags } from "../../renderer/Html"
import { slotAttributes } from "../../renderer/Markers"
import { isElement, isParent } from "../../renderer/Nodes"

/** An element a view marks for what the outlet puts inside it. */
export interface Mark {
  readonly attribute: string
  readonly missing: (routeId: RouteId) => string
}

/** Where a route's frame puts its state. */
export const slotMark: Mark = {
  attribute: slotAttributes.frame,
  missing: (routeId) => `The layout of ${routeId} has no element marked data-router-slot; its state goes at its end.`,
}

/** Where a layout puts its pages. */
export const outletMark: Mark = {
  attribute: slotAttributes.outlet,
  missing: (routeId) => `Layout ${routeId} has no element marked data-router-outlet; its pages go at its end.`,
}

const canHoldView = (element: Element): boolean => !voidTags.has(element.localName)

/** The first marked container, including the root. A void element cannot hold the child view. */
export const findMark = (node: Option.Option<Node>, mark: Mark): Option.Option<HTMLElement> =>
  Option.flatMap(node, (at) =>
    Option.orElse(
      Option.filter(
        Option.liftPredicate(at, isHtmlElement),
        (element) => element.hasAttribute(mark.attribute) && canHoldView(element),
      ),
      () =>
        Option.flatMap(Option.liftPredicate(at, isParent), (parent) =>
          Arr.findFirst(Array.from(parent.querySelectorAll<HTMLElement>(`[${mark.attribute}]`)), canHoldView),
        ),
    ),
  )

/** An element of the page's markup, as the outlet places its pages in. */
export const isHtmlElement = (node: Node): node is HTMLElement => isElement(node)
