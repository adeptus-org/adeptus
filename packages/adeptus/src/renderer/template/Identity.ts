import { Match } from "effect"
import type { ElementDescription } from "./Description"
import type { Component, TemplateElement, TemplateRoot } from "./Nodes"

/** Indexes are taken from the template before fragments disappear and text joins.
 * A keyed sibling and a numbered position never share a namespace. */
export type Position = number | string
export const positionOf = (key: string | number | undefined, index: Position): Position =>
  key === undefined ? index : "k:" + key

export const definitionOf = Symbol("adeptus/component")

/** Transparent components share a DOM host. A new key at any depth replaces
 * that host, even when the outermost caller supplied its own stable key. */
interface Host {
  readonly definition: object
  readonly key?: string | number | undefined
  readonly inner?: Host | undefined
}
export interface ComponentRoot {
  readonly [definitionOf]?: Host
}

export const hostDefinition = (definition: object) => {
  const single: Host = { definition }
  return (inner: Host | undefined, key?: string | number): Host =>
    !inner && key === undefined ? single : { definition, key, inner }
}

const sameHost = (a: Host | undefined, b: Host | undefined): boolean =>
  a === b ||
  (a !== undefined && b !== undefined && a.definition === b.definition && a.key === b.key && sameHost(a.inner, b.inner))

/** A component can return a component directly. The two models share one DOM
 * host, but match independently. The next drawing only writes its own chain. */
export interface Owner {
  readonly cell: object
  child?: { readonly key?: string | number | undefined; readonly definition: object; readonly owner: Owner } | undefined
}
const nextOwner = (prior?: Owner): Owner => ({ cell: prior?.cell ?? {}, child: prior?.child })
export const nestedOwner = (parent: Owner, child: Component<unknown, unknown>) => {
  const was = parent.child
  const owner = nextOwner(was && was.definition === child.definition && was.key === child.key ? was.owner : undefined)
  parent.child = { key: child.key, definition: child.definition, owner }
  return owner
}

export interface Identity {
  readonly key?: string | number | undefined
  readonly position: Position
  readonly definition?: object | undefined
  readonly host?: Host | undefined
  readonly token?: Owner | undefined
}

/** Only the client needs to look back at a mount. These facts never enter the HTML.
 * Reading children lazily from the mount includes local redraws since the parent drew. */
export interface Prior {
  readonly node: ElementDescription
  readonly child: (position: Position) => Prior | undefined
}

/** What a description says of who it is: carried on it, as data, for the browser. */
export const identityOf = (node: ElementDescription): Identity | undefined => node.identity

/** Only a deferred root needs a state owner. Reuse its model independently
 * of the tag it draws, which can change when the model changes. */
export const resolveRoot = (source: TemplateRoot<unknown, unknown>, slot: Position, prior?: Prior) =>
  Match.valueTags(source, {
    Element: (node) => ({
      node,
      definition: node[definitionOf]?.definition,
      key: node.attrs.key,
      position: positionOf(node.attrs.key, slot),
      owner: undefined,
    }),
    Component: (component) => {
      const { key, definition } = component
      const position = positionOf(key, slot)
      const was = prior && identityOf(prior.node)
      const owner = nextOwner(was?.position === position && was.definition === definition ? was.token : undefined)
      return { node: component.draw(owner), definition, key, position, owner }
    },
  })

export const inspectionIdentity = (node: ElementDescription) => {
  const identity = identityOf(node)
  if (!identity) return undefined
  return {
    kind: identity.key === undefined ? ("position" as const) : ("key" as const),
    value: String(identity.key ?? identity.position),
    local: identity.token !== undefined,
  }
}

/** A plain, compatible host element may outlive a stateless component. Its
 * listeners, refs and inspector handles are still reconciled independently. */
export const sameDefinition = (a: ElementDescription, b: ElementDescription) => {
  const was = identityOf(a)
  const next = identityOf(b)
  return sameHost(was?.host, next?.host) || (!was?.token && !next?.token && (!was?.definition || !next?.definition))
}

export const matchingParent = (
  prior: Prior | undefined,
  node: TemplateElement<unknown, unknown>,
  position: Position,
) => {
  const old = prior?.node
  const identity = old && identityOf(old)
  return old &&
    old.tag === node.tag &&
    old.ns === node.ns &&
    identity?.position === position &&
    sameHost(identity.host, node[definitionOf])
    ? prior
    : undefined
}
