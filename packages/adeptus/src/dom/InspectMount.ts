/**
 * The devtools' inspection of the mounts of templates: each element a mount brings to
 * a description is registered under the handles the inspector shows (its component,
 * its template, its ref, its region), with what the inspector may do to it. Each
 * inspection session observes the mounts drawn with it (`Inspection.observe`); a mount
 * with none never loads this.
 */
import { Effect, Option, Result } from "effect"
import type { RegionOverrideMode } from "../core/inspector/Inspector"
import { sameRef } from "../renderer/template/Description"
import type { ElementDescription } from "../renderer/template/Description"
import { inspectionIdentity } from "../renderer/template/Identity"
import type { TemplateDescriptionMeta } from "../renderer/template/Inspect"
import type { MountHooks, MountObserver } from "../renderer/template/MountInspection"
import type { InspectionTables } from "./Inspection"

/** One mount as the inspection sees it. */
export const observeMount = (inspection: InspectionTables, hooks: MountHooks): MountObserver => {
  /** Regions the inspector shows in another state than their own. */
  const overrides = new Map<Element, RegionOverrideMode>()
  /** The page template of a component drawn again by itself as that template's root:
   * its own description says only the component's. */
  const carried = new Map<Element, TemplateDescriptionMeta>()
  const templateOf = (element: Element, description: ElementDescription) =>
    description.inspected?.template ?? carried.get(element)

  const component = (element: Element, next: ElementDescription) => {
    const meta = next.inspected?.component
    if (meta === undefined) return inspection.unregisterComponent(element)
    const current = () =>
      Option.exists(
        hooks.previous(element),
        (description) => description.inspected?.component?.getProps === meta.getProps,
      )
    inspection.registerComponent(element, {
      name: meta.name,
      identity: inspectionIdentity(next),
      uses: meta.uses,
      getProps: meta.getProps,
      getOriginalProps: meta.getOriginalProps,
      hasPropOverride: meta.hasPropOverride,
      setProps: meta.setProps,
      resetProps: meta.resetProps,
      getFollows: meta.getFollows,
      setFollow: (name, value) => (current() ? meta.setFollow(name, value) : Effect.void),
      redraw: () => {
        if (!current()) return
        hooks.drawAgain(element, meta.again)
        hooks.flush()
      },
    })
  }

  const template = (element: Element, next: ElementDescription) => {
    const meta = templateOf(element, next)
    if (meta === undefined) return inspection.unregisterTemplate(element)
    inspection.registerTemplate(element, {
      routeId: meta.routeId,
      getData: meta.getData,
      getOriginalData: meta.getOriginalData,
      hasDataOverride: meta.hasDataOverride,
      setData: meta.setData,
      resetData: meta.resetData,
      getParams: meta.getParams,
      getSearch: meta.getSearch,
      redraw: () => {
        if (
          !Option.exists(
            hooks.previous(element),
            (description) => templateOf(element, description)?.getData === meta.getData,
          )
        )
          return
        hooks.drawAgain(element, meta.again)
        hooks.flush()
      },
    })
  }

  const ref = (element: Element, next: ElementDescription) => {
    if (Option.isNone(next.ref)) return inspection.unregisterRef(element)
    const bound = next.ref.value
    const isActive = (): boolean =>
      hooks.bound(element) &&
      Option.isSome(inspection.getRefById(handle.id)) &&
      Option.exists(hooks.previous(element), (description) => sameRef(next.ref, description.ref))
    const handle = inspection.registerRef(element, {
      capture: bound.capture,
      isActive,
      remount: () => {
        if (!isActive()) return
        hooks.bindAgain(element, bound)
        hooks.flush()
      },
    })
  }

  const region = (element: Element, next: ElementDescription) => {
    const meta = next.inspected?.region
    if (meta === undefined) {
      inspection.unregisterRegion(element)
      overrides.delete(element)
      return
    }
    const applyMode = (mode: RegionOverrideMode) => {
      if (!Option.exists(hooks.previous(element), (description) => description.inspected?.region === meta)) return
      if (mode === "live") overrides.delete(element)
      else overrides.set(element, mode)
      const rendered = meta.renderMode(mode)
      if (Result.isSuccess(rendered)) {
        const { stateTag, children } = rendered.success
        element.setAttribute("data-router-state", stateTag)
        element.setAttribute("data-state", stateTag.toLowerCase())
        hooks.placeChildren(element, children)
        hooks.flush()
      }
    }
    inspection.registerRegion(element, {
      regionId: meta.regionId,
      name: meta.name,
      getRealState: () => meta.realState,
      getOverride: () => overrides.get(element) ?? "live",
      setOverride: applyMode,
    })
    const active = overrides.get(element)
    if (active !== undefined && active !== "live") applyMode(active)
  }

  return {
    patched: (element, next) => {
      inspection.recordPatch()
      if (next.inspected?.template !== undefined) carried.delete(element)
      component(element, next)
      template(element, next)
      ref(element, next)
      region(element, next)
    },
    redrawn: (element, next) => {
      inspection.recordComponentRedraw(element)
      // A component can also be the template's root. A local redraw replaces
      // only the component description, preserving its enclosing template.
      if (next.inspected?.template !== undefined) return
      const prior = hooks.previous(element)
      if (Option.isSome(prior)) {
        const meta = templateOf(element, prior.value)
        if (meta !== undefined) carried.set(element, meta)
      }
    },
    listenerChanged: inspection.recordListenerChange,
    refChanged: inspection.recordRefChange,
    retired: (element) => {
      overrides.delete(element)
      carried.delete(element)
      inspection.unregisterElement(element)
    },
  }
}
