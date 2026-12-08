import { Context } from "effect"
import type { Effect, Scope } from "effect"
import type { ResourceState } from "../core/Route"
import { unsafeCoerce } from "../core/coerce"
import type { View, ViewTools } from "../web/View"

/** Route input available before a document exists. Each page gives these fields its route's types. */
export interface ServerViewInput {
  readonly href: ViewTools["href"]
  readonly url: URL
  readonly params?: unknown
  readonly search?: unknown
  readonly data?: unknown
  readonly dataKey?: unknown
  readonly resources?: unknown
  readonly error?: unknown
  readonly retry?: (() => void) | null
}

export interface ServerViewTarget {
  /** Identifies this HTTP render. */
  readonly render: string
  /** Identifies this layout, frame, or page within the render. */
  readonly scope: string
  /** Already-rendered HTML to insert at the corresponding outlet or frame slot. */
  readonly slots?: { readonly outlet?: string; readonly frame?: string }
}

/** Attributes on a server-rendered root that can be adopted by the browser outlet. */
export const rootAttributes = (target: Pick<ServerViewTarget, "render" | "scope">) => ({
  "data-router-render": target.render,
  "data-router-scope": target.scope,
})

/** Mark the element whose children a late HTML fragment will replace. Only a pending
 * region of the original HTTP render accepts a patch. Omit undefined attributes. */
export const regionAttributes = (render: string, id: string, state: ResourceState<unknown, unknown>["_tag"]) => ({
  "data-router-region": id,
  "data-router-state": state,
  "data-state": state,
  "data-router-render": render && state === "Loading" ? render : undefined,
})

export const viewScope = (kind: "layout" | "frame" | "page", id: string | null) =>
  kind + ":" + encodeURIComponent(id ?? "")

/** An opt-in HTML fragment for a named resource of this route. IDs must be unique within the render. */
export interface RegionWriter {
  readonly name: string
  readonly id: string
  readonly html: (state: ResourceState<unknown, unknown>) => string
}

export interface RenderedView {
  readonly html: string
  readonly regions?: readonly RegionWriter[]
}

/** Browser mounts return their root synchronously. Use props.signal for their lifetime.
 * Server rendering runs in the scope of the request. Returning undefined declines a view. */
export interface ViewRendererShape {
  readonly mount: <P extends ViewTools>(view: View<P>, props: P, existing?: Element) => Node
  readonly render?: (
    view: View<never>, input: ServerViewInput, target: ServerViewTarget,
  ) => Effect.Effect<RenderedView | undefined, unknown, Scope.Scope>
}

/** Override with Layer.succeed(ViewRenderer, implementation) at an app mount or HTTP request. */
export class ViewRenderer extends Context.Service<ViewRenderer, ViewRendererShape>()("effect-router/ViewRenderer") {}

/** Bind a foreign renderer's descriptions to typed route views, including lazy views.
 * Each family recognizes its own declarations independently of any mount or request. */
export function rendererViews<Description>() {
  const views = new WeakMap<View<never>, (input: ServerViewInput) => Description>()
  return {
    view<P extends ViewTools>(describe: (page: Pick<P, Extract<keyof P, keyof ServerViewInput>>) => Description): View<P> {
      const view: View<P> = () => { throw new Error("Mount this view with the ViewRenderer layer that owns it") }
      // The router gives each view the props of its own route on both platforms.
      views.set(view, unsafeCoerce<(input: ServerViewInput) => Description>(describe))
      return view
    },
    get(view: View<never>, input: ServerViewInput): Description | undefined {
      return views.get(view)?.(input)
    },
  }
}
