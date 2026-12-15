import { MutableRef, Option } from "effect"
import type { Effect, Result } from "effect"
import type { Prior } from "./Identity"
import type { TemplateRoot } from "./Nodes"
import type { Description, ElementDescription } from "./Description"
import type { InvalidTemplate } from "./errors"
import type { RegionOverrideMode } from "../../core/inspector/Inspector"

/** Pre-description metadata attached to a `Page.component` root element in dev mode.
 *
 * @since 0.1.0
 * @category Inspection
 */
export interface ComponentTemplateMeta {
  readonly name?: string | undefined
  readonly uses: ReadonlyArray<string>
  readonly getProps: () => unknown
  readonly getOriginalProps: () => unknown
  readonly hasPropOverride: () => boolean
  readonly setProps: (next: unknown) => void
  readonly resetProps: () => void
  readonly getFollows: () => Readonly<Record<string, unknown>>
  readonly setFollow: (name: string, next: unknown) => Effect.Effect<void>
  readonly drawAgain: () => TemplateRoot<unknown, unknown>
}

/** Described metadata carried onto `ElementDescription` for `TemplateDom`.
 *
 * @since 0.1.0
 * @category Inspection
 */
export interface ComponentDescriptionMeta {
  readonly name?: string | undefined
  readonly uses: ReadonlyArray<string>
  readonly getProps: () => unknown
  readonly getOriginalProps: () => unknown
  readonly hasPropOverride: () => boolean
  readonly setProps: (next: unknown) => void
  readonly resetProps: () => void
  readonly getFollows: () => Readonly<Record<string, unknown>>
  readonly setFollow: (name: string, next: unknown) => Effect.Effect<void>
  readonly again: (prior?: Prior) => Result.Result<ElementDescription, InvalidTemplate>
}

/** Described metadata carried onto a `ui.stream` region wrapper `ElementDescription`.
 *
 * @since 0.1.0
 * @category Inspection
 */
export interface RegionDescriptionMeta {
  readonly regionId: string
  readonly name: string
  readonly realState: "Loading" | "Ready" | "Failed"
  readonly renderMode: (mode: RegionOverrideMode) => Result.Result<
    {
      readonly stateTag: "Loading" | "Ready" | "Failed"
      readonly children: ReadonlyArray<Description>
    },
    InvalidTemplate
  >
}

/** Pre-description metadata attached to a `Page.template` root element in dev mode.
 *
 * @since 0.1.0
 * @category Inspection
 */
export interface TemplateTemplateMeta {
  readonly routeId: string
  readonly getData: () => unknown
  readonly getOriginalData: () => unknown
  readonly hasDataOverride: () => boolean
  readonly setData: (next: unknown) => void
  readonly resetData: () => void
  readonly getParams: () => unknown
  readonly getSearch: () => unknown
  readonly drawAgain: () => TemplateRoot<unknown, unknown>
}

/** Described metadata carried onto a `Page.template` root `ElementDescription`.
 *
 * @since 0.1.0
 * @category Inspection
 */
export interface TemplateDescriptionMeta {
  readonly routeId: string
  readonly getData: () => unknown
  readonly getOriginalData: () => unknown
  readonly hasDataOverride: () => boolean
  readonly setData: (next: unknown) => void
  readonly resetData: () => void
  readonly getParams: () => unknown
  readonly getSearch: () => unknown
  readonly again: (prior?: Prior) => Result.Result<ElementDescription, InvalidTemplate>
}

/** What an inspector reads of a template's node, carried on the node itself while one
 * inspects: the component it is the root of, the page template it is the root of.
 *
 * @since 0.2.0
 * @category Inspection
 */
export interface InspectedNode {
  readonly component?: ComponentTemplateMeta | undefined
  readonly template?: TemplateTemplateMeta | undefined
}

/** What an inspector reads of a description, carried on the description itself.
 *
 * @since 0.2.0
 * @category Inspection
 */
export interface InspectedDescription {
  readonly component?: ComponentDescriptionMeta | undefined
  readonly template?: TemplateDescriptionMeta | undefined
  readonly region?: RegionDescriptionMeta | undefined
}

/** DevTools may temporarily override props and page data. These values have
 * no shared runtime schema. Keep the untyped edit at this inspection boundary,
 * separate from the original typed input so a reset always recovers it.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const inspectedValue = <A>(original: A) => {
  const override = MutableRef.make(Option.none<A>())
  return {
    current: () => Option.getOrElse(MutableRef.get(override), () => original),
    original: () => original,
    active: () => Option.isSome(MutableRef.get(override)),
    set: (next: unknown) => MutableRef.set(override, Option.some(next as A)),
    reset: () => MutableRef.set(override, Option.none()),
  }
}
