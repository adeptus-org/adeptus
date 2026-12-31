/**
 * What the outlet has on screen, as one value (`OnScreen`), and what doing a plan
 * comes to (`Applied`): types and the two helpers over them.
 */
import { Option } from "effect"
import type { Result } from "effect"
import type { AnyRoute } from "../../core/route/Route"
import type { Listeners } from "../view/ViewListeners"
import type { Content, MountedFrame, MountedLayout, MountedPage } from "./OutletPlan"

/** A layout in the document: where its page goes, and what it listens to. */
export interface Level<Rt extends AnyRoute> extends MountedLayout {
  readonly own: Listeners<Rt>
  readonly outlet: HTMLElement
  /** What its view shows of its route: told when it is another. */
  readonly content: Content
}

/** A layout as it was drawn: by its view, or as nothing around its pages. */
export interface LayoutDrawn {
  readonly standIn: boolean
  readonly node: Node
}

/** The route's own frame around the page's state, kept while the state changes. */
export interface Frame<Rt extends AnyRoute> extends MountedFrame {
  readonly own: Listeners<Rt>
  readonly slot: HTMLElement
}

/** The page in the document. */
export interface Page<Rt extends AnyRoute> extends MountedPage {
  readonly own: Listeners<Rt>
}

/**
 * What the outlet has on screen, as one value: each state of the router makes the
 * next one from it (`apply`), and nothing of it is changed in place. It is what the
 * decision reads too (`OutletPlan.Mounted`), each view with what it listens to.
 */
export interface OnScreen<Rt extends AnyRoute> {
  readonly levels: ReadonlyArray<Level<Rt>>
  readonly frame: Option.Option<Frame<Rt>>
  readonly page: Option.Option<Page<Rt>>
}

export const nothing = <Rt extends AnyRoute>(): OnScreen<Rt> => ({
  levels: [],
  frame: Option.none(),
  page: Option.none(),
})

/** Every view on screen, with what it listens to. */
export const viewsOn = <Rt extends AnyRoute>(on: OnScreen<Rt>) => [
  ...on.levels,
  ...Option.toArray(on.frame),
  ...Option.toArray(on.page),
]

/** Where the outlet stopped when a view threw: what is on screen by then, and what was thrown. */
export interface Stopped<Rt extends AnyRoute> {
  readonly shown: OnScreen<Rt>
  readonly error: unknown
  /** It is the page's own view that threw: not a layout's, the frame's or a listener. */
  readonly byPage?: boolean
}

/** What doing a plan comes to: what is on screen after it, or where it stopped. */
export type Applied<Rt extends AnyRoute> = Result.Result<OnScreen<Rt>, Stopped<Rt>>
