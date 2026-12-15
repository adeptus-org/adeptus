import { Array as Arr, Boolean as Bool, Match, Option } from "effect"
import type { Inspector, Journal } from "@adeptus/core"
import type { Inspect } from "@adeptus/core/renderer/template"
import type { InstanceNode, InstanceSnapshot } from "./InstanceSnapshot"

type Level = Inspector.RouterInspectionSnapshot["levels"][number]

// Only the current route's exact key qualifies. A previous parameter value or
// a server-side load should never turn the mounted branch red.
const loaderState = (events: ReadonlyArray<Journal.RouterEvent>, level: Level): InstanceNode["state"] =>
  Arr.findLast(
    events,
    (event) =>
      event.origin !== "server" &&
      (event._tag === "LoaderStarted" || event._tag === "LoaderEnded") &&
      event.route === level.routeId &&
      event.key === level.key,
  ).pipe(
    Option.map((event) =>
      Match.value(event).pipe(
        Match.tag("LoaderStarted", (): "Loading" => "Loading"),
        Match.tag("LoaderEnded", ({ outcome }) =>
          Match.value(outcome).pipe(
            Match.when("success", (): "Ready" => "Ready"),
            Match.when("failure", (): "Failed" => "Failed"),
            Match.when("interrupted", (): "Interrupted" => "Interrupted"),
            Match.exhaustive,
          ),
        ),
        Match.orElse(() => undefined),
      ),
    ),
    Option.getOrUndefined,
  )

/** Read the live registries only on request. Resolve parents after indexing
 * every handle, since children can be registered before their owners. */
export const captureInstances = (
  inspection: Inspect.Inspection,
  snapshot: Inspector.RouterInspectionSnapshot | null,
  events: ReadonlyArray<Journal.RouterEvent>,
  at: number,
): InstanceSnapshot => {
  const nodes: Array<InstanceNode> = []
  const templates = inspection.listMountedTemplates()
  const mounted = new Map<Element, string>()
  let parent: string | undefined
  let inherited = new Set<string>()
  for (const level of snapshot?.levels ?? []) {
    const template = templates.find((t) => t.routeId === level.routeId && !mounted.has(t.element))
    const id = template?.id ?? `route:${level.routeId}`
    nodes.push({
      id,
      parent,
      handleId: template?.id,
      name: level.routeId,
      kind: level.kind,
      state: loaderState(events, level),
    })
    parent = Bool.match(level.scoped, {
      onFalse: () => id,
      onTrue: () => {
        const scope = `scope:${id}`
        nodes.push({
          id: scope,
          parent: id,
          kind: "scope",
          name: "Layer scope",
          services: level.serviceKeys.filter((key) => !inherited.has(key)),
        })
        return scope
      },
    })
    inherited = new Set(level.serviceKeys)
    if (template !== undefined) mounted.set(template.element, parent)
  }

  // When roots coincide, use the same outer-to-inner order as the picker.
  const pending: Array<{ element: Element; node: InstanceNode }> = []
  const register = (element: Element, node: InstanceNode) => {
    pending.push({ element, node: { ...node, handleId: node.id, parent: mounted.get(element) } })
    mounted.set(element, node.id)
  }
  for (const t of templates.filter((t) => !mounted.has(t.element))) {
    register(t.element, { id: t.id, kind: "template", name: t.routeId })
  }
  for (const region of inspection.listMountedRegions()) {
    register(region.element, { id: region.id, kind: "stream", name: region.name, state: region.getRealState() })
  }
  for (const component of inspection.listMountedComponents()) {
    register(component.element, {
      id: component.id,
      kind: "component",
      name: component.name || component.element.localName,
      services: component.uses,
      follows: Object.keys(component.getFollows()),
      redraws: inspection.getComponentRedrawStats(component.element).total,
    })
  }
  for (const { element, node } of pending) {
    let owner = element.parentElement
    while (owner && !mounted.has(owner)) owner = owner.parentElement
    nodes.push({
      ...node,
      parent: node.parent ?? Option.getOrUndefined(Option.map(Option.fromNullOr(owner), (el) => mounted.get(el))),
    })
  }
  return { at, screen: snapshot?.screen, nodes }
}

export const instanceElement = (inspection: Inspect.Inspection, id: string) =>
  inspection.getComponentById(id).pipe(
    Option.map((handle) => handle.element),
    Option.orElse(() => Option.map(inspection.getTemplateById(id), (handle) => handle.element)),
    Option.orElse(() => Option.map(inspection.getRegionById(id), (handle) => handle.element)),
    Option.filter((element) => element.isConnected),
  )
