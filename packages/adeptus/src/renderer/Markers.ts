import { Option, Record, Schema } from "effect"
import type { RouteId } from "../core/Ids"

/**
 * The marks a server's render leaves in its HTML for the browser to find again: which
 * render wrote a view, where in the screen it stands, and which regions still wait for
 * their data. The writer and the reader share these schemas, so a mark is spelled once.
 */

/** One HTTP render, told apart from any other: what a late entry and a patch name.
 *
 * @since 0.1.0
 * @category Server
 */
export const RenderId = /*#__PURE__*/ Schema.NonEmptyString.pipe(/*#__PURE__*/ Schema.brand("RenderId"))
export type RenderId = typeof RenderId.Type

/** Where a view stands in a screen: a layout, the page's frame, or the page. */
export const ViewKind = /*#__PURE__*/ Schema.Literals(["layout", "frame", "page"])
export type ViewKind = typeof ViewKind.Type

/** A view's place within a render: its kind and its route's id, encoded (`page:detail`).
 *
 * @since 0.1.0
 * @category Server
 */
export const ViewScope = /*#__PURE__*/ Schema.TemplateLiteral([ViewKind, ":", Schema.String]).pipe(
  /*#__PURE__*/ Schema.brand("ViewScope"),
)
export type ViewScope = typeof ViewScope.Type

/** The scope of a route's view of that kind; a screen of no route (not found) has an empty id.
 *
 * @since 0.1.0
 * @category Server
 */
export const viewScope = (kind: ViewKind, routeId: Option.Option<RouteId>): ViewScope =>
  ViewScope.make(`${kind}:${encodeURIComponent(Option.getOrElse(routeId, () => ""))}`)

/** A resource's region within a render: unique in it, chosen by the renderer.
 *
 * @since 0.1.0
 * @category Server
 */
export const RegionId = /*#__PURE__*/ Schema.String.pipe(/*#__PURE__*/ Schema.brand("RegionId"))
export type RegionId = typeof RegionId.Type

/** How far a resource has come, as a region shows it. */
export const RegionState = /*#__PURE__*/ Schema.Literals(["Loading", "Ready", "Failed"])
export type RegionState = typeof RegionState.Type

/** The DOM outlet and the HTML writer look for the same attribute, in document order. */
export const slotAttributes = { outlet: "data-router-outlet", frame: "data-router-slot" } as const
export type Slots = { readonly [K in keyof typeof slotAttributes]: Option.Option<string> }
export const noSlots: Slots = { outlet: /*#__PURE__*/ Option.none(), frame: /*#__PURE__*/ Option.none() }

/** Internal mount context. Only the first marker requested by the enclosing
 * layout or frame owns another mounted view. */
export const childSlot = Symbol("adeptus/ChildSlot")
export interface SlotOwner {
  readonly [childSlot]?: keyof Slots
}
export const withChildSlot = <P extends object>(tools: P, slot: keyof Slots): P & SlotOwner => ({
  ...tools,
  [childSlot]: slot,
})

/** On an element the server drew with `hidden="until-found"`. The browser takes `hidden` off when
 * it finds text in it, and this mark still says that it was closed. */
export const FOLDED = "data-router-folded"

/** Attributes on a server-rendered root that the browser's outlet can adopt.
 *
 * @since 0.1.0
 * @category Server
 */
export const rootAttributes = (target: {
  readonly render: RenderId
  readonly scope: ViewScope
}): Readonly<Record<string, string>> => ({
  "data-router-render": target.render,
  "data-router-scope": target.scope,
})

/** Marks the element whose children a late HTML fragment replaces. Only a region still
 * loading in the HTTP render that wrote it names that render: only it accepts a patch.
 *
 * @since 0.1.0
 * @category Server
 */
export const regionAttributes = (
  render: Option.Option<RenderId>,
  id: RegionId,
  state: RegionState,
): Readonly<Record<string, string>> => ({
  "data-router-region": id,
  "data-router-state": state,
  "data-state": state,
  ...Option.match(
    Option.filter(render, () => state === "Loading"),
    {
      onNone: () => Record.empty<string, string>(),
      onSome: (render) => ({ "data-router-render": render }),
    },
  ),
})
