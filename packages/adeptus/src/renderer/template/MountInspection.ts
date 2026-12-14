/**
 * What a template's mount in a document says to an inspector, and what it lets one do:
 * the contract between the reconciler (`TemplateDom`) and the devtools' inspection
 * (`dom/InspectMount`). Nobody listens unless an inspector is provided: the mount is
 * then told to no one (`unobserved`), and the inspector's code is never loaded by it.
 */
import { Context, Option } from "effect"
import type { Description, ElementDescription, Live, Ref } from "./Description"

/** What a mount lets its inspector do to the elements it owns. */
export interface MountHooks {
  /** The description an element was last brought to. */
  readonly previous: (element: Element) => Option.Option<ElementDescription>
  /** Whether an element's ref is mounted. */
  readonly bound: (element: Element) => boolean
  /** Draws an element again by itself, from a description made again. */
  readonly drawAgain: (element: Element, again: Live["again"]) => void
  /** Mounts an element's ref again, ending the one before. */
  readonly bindAgain: (element: Element, ref: Ref) => void
  /** Puts other children in an element. */
  readonly placeChildren: (element: Element, children: ReadonlyArray<Description>) => void
  /** Runs the refs the changes above queued. */
  readonly flush: () => void
}

/** What a mount tells its inspector as it reconciles. */
export interface MountObserver {
  /** An element was brought to `next`: its attributes, children, ref and listeners. */
  readonly patched: (element: Element, next: ElementDescription) => void
  /** A component's element is drawn again by itself, as `next`. */
  readonly redrawn: (element: Element, next: ElementDescription) => void
  readonly listenerChanged: () => void
  readonly refChanged: () => void
  /** An element left the mount. */
  readonly retired: (element: Element) => void
}

/** An inspector of the mounts of templates: one observer per mount. */
export interface MountInspector {
  readonly observe: (hooks: MountHooks) => MountObserver
}

export const MountInspection = Context.Reference<Option.Option<MountInspector>>("adeptus/template/MountInspection", {
  defaultValue: Option.none,
})

/** What a mount tells when no inspector listens: nothing. */
export const unobserved: MountObserver = {
  patched: () => undefined,
  redrawn: () => undefined,
  listenerChanged: () => undefined,
  refChanged: () => undefined,
  retired: () => undefined,
}

/** Whether an inspector listens to the mounts drawn with these services. */
export const inspecting = (services: Context.Context<never>): boolean => Option.isSome(Context.get(services, MountInspection))
