import type { Effect, Result } from "effect"
import type { TemplateElement } from "./Nodes"
import type { Description, ElementDescription } from "./Description"
import type { InvalidTemplate } from "./errors"
import type { RegionOverrideMode } from "../../core/inspector/Inspector"

/** Pre-description metadata attached to a `Page.component` root element in dev mode. */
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
  readonly drawAgain: () => TemplateElement<unknown, unknown>
}

/** Described metadata carried onto `ElementDescription` for `TemplateDom`. */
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
  readonly again: () => Result.Result<ElementDescription, InvalidTemplate>
}

/** Described metadata carried onto a `ui.stream` region wrapper `ElementDescription`. */
export interface RegionDescriptionMeta {
  readonly regionId: string
  readonly name: string
  readonly realState: "Loading" | "Ready" | "Failed"
  readonly renderMode: (mode: RegionOverrideMode) => Result.Result<{
    readonly stateTag: "Loading" | "Ready" | "Failed"
    readonly children: ReadonlyArray<Description>
  }, InvalidTemplate>
}

/** Pre-description metadata attached to a `Page.template` root element in dev mode. */
export interface TemplateTemplateMeta {
  readonly routeId: string
  readonly getData: () => unknown
  readonly getOriginalData: () => unknown
  readonly hasDataOverride: () => boolean
  readonly setData: (next: unknown) => void
  readonly resetData: () => void
  readonly getParams: () => unknown
  readonly getSearch: () => unknown
  readonly drawAgain: () => TemplateElement<unknown, unknown>
}

/** Described metadata carried onto a `Page.template` root `ElementDescription`. */
export interface TemplateDescriptionMeta {
  readonly routeId: string
  readonly getData: () => unknown
  readonly getOriginalData: () => unknown
  readonly hasDataOverride: () => boolean
  readonly setData: (next: unknown) => void
  readonly resetData: () => void
  readonly getParams: () => unknown
  readonly getSearch: () => unknown
  readonly again: () => Result.Result<ElementDescription, InvalidTemplate>
}

// WeakMaps linking template nodes -> descriptions -> mounted DOM elements
export const componentTemplateMeta = new WeakMap<TemplateElement<unknown, unknown>, ComponentTemplateMeta>()
export const componentDescriptionMeta = new WeakMap<ElementDescription, ComponentDescriptionMeta>()
export const templateTemplateMeta = new WeakMap<TemplateElement<unknown, unknown>, TemplateTemplateMeta>()
export const templateDescriptionMeta = new WeakMap<ElementDescription, TemplateDescriptionMeta>()
export const regionDescriptionMeta = new WeakMap<ElementDescription, RegionDescriptionMeta>()
