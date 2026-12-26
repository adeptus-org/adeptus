/**
 * From a template to its description: names checked by schema, attributes written,
 * text joined, each region's branch kept while its state is the same. What the HTML
 * writer and the DOM read (`Description`).
 */
import { Cause, Effect, Match, MutableHashMap, Option, Result, Schema } from "effect"
import type { RegionWriter } from "../view/ViewRenderer"
import { htmlOf } from "./TemplateHtml"
import type { ResourceState } from "../../core/route/Route"
import { LoadDefect } from "../../core/errors"
import { RouteId } from "../../core/Ids"
import { voidTags } from "../Html"
import { safeAttribute } from "../Urls"
import { RegionId, regionAttributes } from "../Markers"
import type { RenderId } from "../Markers"
import { InvalidTemplate } from "./errors"
import { AttributeName, heardBy, TagName } from "./Description"
import type { Described, Description, ElementDescription, TextDescription } from "./Description"
import { Region } from "./Nodes"
import { definitionOf, matchingParent, positionOf, resolveRoot, type Position, type Prior } from "./Identity"
import type { Attributes, TemplateNode, TemplateRoot } from "./Nodes"
import type {
  ComponentTemplateMeta,
  InspectedDescription,
  RegionDescriptionMeta,
  TemplateTemplateMeta,
} from "./Inspect"
import type { RegionOverrideMode } from "../../core/inspector/Inspector"
import * as Kept from "./Kept"

type State = ResourceState<unknown, unknown>

/** What a state shows: compared by identity, as the router keeps it. */
const shownOf: (state: State) => unknown = /*#__PURE__*/ Match.valueTags({
  Loading: () => undefined,
  Ready: (ready) => ready.value,
  Failed: (failed) => failed.error,
})
const sameState = (a: State, b: State): boolean => a === b || (a._tag === b._tag && shownOf(a) === shownOf(b))

/** Where a description is written for: the render that adopts it, its scope within
 * that render (what its regions' ids begin with), and what its mount keeps of the
 * drawing before (`Kept`). */
export interface Writing {
  readonly inspecting?: boolean
  /** An HTML-only write never reconciles a prior mount. */
  readonly server?: boolean
  readonly render: Option.Option<RenderId>
  readonly prefix: string
  readonly cache: Option.Option<Kept.Kept>
  /** Regions already described by the enclosing page: preserved untouched when a
   * component that follows refs re-draws itself (`live.again()`). */
  readonly preservedRegions?: ReadonlyMap<Region<unknown, unknown>, RegionId> | undefined
  /** What the component at the root keeps between its own redraws, handed from one to the next. */
  readonly own?: Kept.Kept | undefined
}

export const invalid = (reason: InvalidTemplate["reason"], detail: string) => new InvalidTemplate({ reason, detail })

/** Names already checked: a template writes the same few names over and over, and the
 * check of one never changes. What is kept is only what passed. */
const checked = <A extends string>(schema: Schema.Decoder<A>, reason: InvalidTemplate["reason"]) => {
  const passed = new Map<string, A>()
  return (name: string): Result.Result<A, InvalidTemplate> => {
    const known = passed.get(name)
    if (known !== undefined) return Result.succeed(known)
    return Result.mapBoth(Schema.decodeUnknownResult(schema)(name), {
      onFailure: (issue) => invalid(reason, `${name}: ${issue.message}`),
      onSuccess: (valid) => {
        passed.set(name, valid)
        return valid
      },
    })
  }
}
const decodeTag = checked(TagName, "UnsupportedTag")
const decodeAttribute = checked(AttributeName, "InvalidAttribute")

/** What the browser renderer reads itself, never written as an attribute. */
const ownedByRenderer: ReadonlySet<string> = new Set(["on", "ref", "key"])

/** An attribute's value as HTML writes it: none for `false` and for what is not one. */
const written = (value: Attributes<never, unknown>[string]): string | undefined => {
  if (value === true) return ""
  if (typeof value === "string") return value
  if (typeof value === "number") return String(value)
  return undefined
}

/** An element's attributes as written on `tag`: names checked, and each address the
 * browser follows made inert when it would run script (`safeAttribute`). One pass. */
const attributesOf = (
  tag: string,
  attrs: Attributes<never, unknown>,
  excludeValue: boolean,
): Result.Result<Readonly<Record<string, string>>, InvalidTemplate> => {
  const out: Record<string, string> = {}
  for (const name of Object.keys(attrs)) {
    if (ownedByRenderer.has(name) || (excludeValue && name === "value")) continue
    const text = written(attrs[name])
    if (text === undefined) continue
    const decoded = decodeAttribute(name)
    if (Result.isFailure(decoded)) return Result.fail(decoded.failure)
    out[name] = safeAttribute(tag, name, text)
  }
  if (attrs.key !== undefined && attrs.key !== null) out["data-router-key"] = String(attrs.key)
  return Result.succeed(out)
}

/** Children as the wire has them: nothing for an empty text, fragments opened, and
 * adjacent texts joined, as the HTML parser joins them. */
const isText = (node: Description): node is TextDescription => node._tag === "Text"
const joined = (children: ReadonlyArray<Description>): ReadonlyArray<Description> => {
  const done: Array<Description> = []
  for (const child of children) {
    if (!isText(child)) {
      done.push(child)
      continue
    }
    if (child.text === "") continue
    const last = done[done.length - 1]
    if (last !== undefined && isText(last)) done[done.length - 1] = { _tag: "Text", text: last.text + child.text }
    else done.push(child)
  }
  return done
}

/**
 * Describes a template for a writing: each element's name and attributes checked,
 * each region given its id, its state drawn (or its branch kept, if the cache holds it
 * for the same state), and its writer for the HTML sent later. A region inside another
 * is refused: the late patch of the outer one would drop the inner one.
 */
/** Where a node is: in the page itself, in a resource's region, or in a component that
 * follows refs. A region goes in the page only: one inside another would be dropped by
 * the late patch of the outer one, and one inside such a component would no longer be
 * found by its own, once the component is drawn again by itself. */
type Within = "page" | "region" | "component"
const refusedIn: { readonly [W in Exclude<Within, "page">]: InvalidTemplate["reason"] } = {
  region: "NestedRegion",
  component: "RegionInComponent",
}

/** Describes a template's tree as the elements and text it writes, with the regions
 * that stream: what both the HTML writer and the DOM mount draw from. A tree that
 * breaks a rule of HTML is an `InvalidTemplate` failure, never thrown.
 *
 * @since 0.1.0
 * @category Components
 */
export const describe = (
  root: TemplateRoot<unknown, unknown>,
  writing: Writing,
  previous?: Prior,
  index: Position = 0,
): Result.Result<Described, InvalidTemplate> => {
  const occurrences = MutableHashMap.empty<string, number>()
  const regions: Array<RegionWriter<InvalidTemplate>> = []
  const used = new Set<RegionId>()
  const regionIds = new Map<Region<unknown, unknown>, RegionId>()
  const preservedForLive = writing.preservedRegions ?? regionIds

  const visitAll = (
    nodes: ReadonlyArray<TemplateNode<unknown, unknown>>,
    within: Within,
    parent?: Prior,
    prefix?: Position,
  ): Result.Result<ReadonlyArray<Description>, InvalidTemplate> =>
    Result.flatMap(
      Result.all(nodes.map((node, i) => visit(node, within, parent, prefix === undefined ? i : prefix + "." + i))),
      (each) => {
        const children = each.flat()
        let keys: Set<string> | undefined
        for (const child of children) {
          const key = child._tag === "Element" ? child.attributes["data-router-key"] : undefined
          if (key === undefined) continue
          keys ??= new Set<string>()
          if (keys.has(key)) return Result.fail(invalid("DuplicateKey", key))
          keys.add(key)
        }
        return Result.succeed(joined(children))
      },
    )

  /** What under the element being described cannot be kept by its node alone: a
   * region (its state is its own), or a component that draws itself again or holds
   * local state. Counted as they are met. */
  let unkept = 0

  /** A keyed element is described once for as long as it is the very same node: what
   * it describes to depends on nothing else, unless something under it cannot be kept. */
  const element = (
    source: TemplateRoot<unknown, unknown>,
    within: Within,
    prior: Prior | undefined,
    slot: Position,
  ): Result.Result<ElementDescription, InvalidTemplate> => {
    const keeping = Option.filter(
      writing.cache,
      () => writing.inspecting !== true && source._tag === "Element" && source.attrs.key !== undefined,
    )
    if (Option.isNone(keeping) || source._tag !== "Element") return described(source, within, prior, slot)
    const cache = keeping.value
    const known = cache.described(source)
    if (Option.isSome(known)) return Result.succeed(known.value)
    const before = unkept
    return Result.tap(described(source, within, prior, slot), (description) => {
      if (unkept === before) cache.keepDescribed(source, description)
    })
  }

  const described = (
    source: TemplateRoot<unknown, unknown>,
    within: Within,
    prior: Prior | undefined,
    slot: Position,
  ): Result.Result<ElementDescription, InvalidTemplate> => {
    const { node, definition, key, position, owner } = resolveRoot(source, slot, prior)
    const before = matchingParent(prior, node, position)
    const live = Option.fromNullishOr(node.live)
    if (Option.isSome(live) || owner !== undefined) unkept++
    // What only an inspector reads: carried on, only while one is.
    const inspected =
      writing.inspecting === true ? inspectedOf(node.inspected?.component, source.inspected?.template, slot) : undefined
    // What a component that follows refs draws is the component's, wherever it is.
    const inside: Within = Option.isSome(live) && within === "page" ? "component" : within
    // A textarea's initial value is escaped text. Keep an explicit value separate
    // from ordinary child text so the DOM can distinguish it from a default.
    const textareaValue =
      node.tag === "textarea" && node.ns !== "svg" ? written(node.attrs.value)?.replace(/\r\n?/g, "\n") : undefined
    return Result.flatMap(
      Result.all({
        tag: decodeTag(node.tag),
        attributes: attributesOf(node.tag, node.attrs, textareaValue !== undefined),
        children:
          textareaValue === undefined
            ? visitAll(node.children, inside, before)
            : Result.succeed<ReadonlyArray<Description>>(
                textareaValue === "" ? [] : [{ _tag: "Text", text: textareaValue }],
              ),
      }),
      ({ tag, attributes, children }): Result.Result<ElementDescription, InvalidTemplate> =>
        Result.liftPredicate(
          {
            _tag: "Element" as const,
            tag,
            ...(node.ns === "svg" ? { ns: "svg" as const } : {}),
            ...(textareaValue === undefined ? {} : { textareaValue }),
            attributes,
            children,
            ...heardBy(node.attrs),
            // Described again by itself, with what its refs hold by then, keeping the keyed elements
            // that are the very same nodes and any page-projected `ui.stream` region.
            live: Option.getOrUndefined(
              Option.map(live, (component) => {
                // Kept apart from the page's: a redraw of either lets go of what it did not reach.
                const before = source === root ? writing.own : undefined
                return {
                  follows: component.follows,
                  again: (prior?: Prior) => {
                    const own = before ?? Kept.make()
                    return Result.map(
                      describe(
                        component.again(),
                        { ...writing, cache: Option.some(own), own, preservedRegions: preservedForLive },
                        prior,
                        slot,
                      ),
                      (described) => described.node,
                    )
                  },
                }
              }),
            ),
            ...(inspected === undefined ? {} : { inspected }),
            // An HTML-only write never reconciles a mount: it needs no identity.
            ...(writing.server
              ? {}
              : { identity: { definition, host: node[definitionOf], key, position, token: owner } }),
          },
          (described) => !voidTags.has(described.tag) || described.children.length === 0,
          () => invalid("VoidChildren", tag),
        ),
    )
  }

  /** What an inspector reads of an element's description: its component's and its
   * page template's, each able to describe it again. */
  const inspectedOf = (
    component: ComponentTemplateMeta | undefined,
    template: TemplateTemplateMeta | undefined,
    slot: Position,
  ): InspectedDescription | undefined => {
    if (component === undefined && template === undefined) return undefined
    const again = (drawAgain: () => TemplateRoot<unknown, unknown>) => (prior?: Prior) =>
      Result.map(
        describe(drawAgain(), { ...writing, cache: Option.none(), preservedRegions: preservedForLive }, prior, slot),
        (next) => next.node,
      )
    return {
      ...(component === undefined
        ? {}
        : {
            component: {
              name: component.name,
              uses: component.uses,
              getProps: component.getProps,
              getOriginalProps: component.getOriginalProps,
              hasPropOverride: component.hasPropOverride,
              setProps: component.setProps,
              resetProps: component.resetProps,
              getFollows: component.getFollows,
              setFollow: component.setFollow,
              again: again(component.drawAgain),
            },
          }),
      ...(template === undefined
        ? {}
        : {
            template: {
              routeId: template.routeId,
              getData: template.getData,
              getOriginalData: template.getOriginalData,
              hasDataOverride: template.hasDataOverride,
              setData: template.setData,
              resetData: template.resetData,
              getParams: template.getParams,
              getSearch: template.getSearch,
              again: again(template.drawAgain),
            },
          }),
    }
  }

  const region = (
    node: Region<unknown, unknown>,
    parent: Prior | undefined,
    slot: Position,
  ): Result.Result<ElementDescription, InvalidTemplate> => {
    const name = node.name
    if (!node.belongsTo(root.resources)) return Result.fail(invalid("UnknownResource", name))
    const state = node.state
    const occurrence = Option.getOrElse(MutableHashMap.get(occurrences, name), () => 0)
    MutableHashMap.set(occurrences, name, occurrence + 1)
    const id = RegionId.make(
      [
        ...Option.toArray(Option.liftPredicate(writing.prefix, (prefix) => prefix !== "")),
        `r${occurrence}-${encodeURIComponent(name)}`,
      ].join("/"),
    )
    used.add(id)
    regionIds.set(node, id)
    const place = positionOf(node.attrs.key, slot)
    const old = parent?.child(place)
    const before = old?.node.attributes["data-router-region"] === id ? old : undefined
    const branch = (child: TemplateNode<unknown, unknown>) => visitAll([child], "region", before)
    regions.push({
      name,
      id,
      html: (next) =>
        Effect.flatMap(node.patch(next), (child) =>
          Effect.fromResult(Result.map(branch(child), (children) => children.map((desc) => htmlOf(desc)).join(""))),
        ),
    })
    unkept++
    const kept = Option.flatMap(writing.cache, (cache) => cache.branch(id, (cached) => sameState(cached, state)))
    const children = Option.match(kept, {
      // The very nodes it was drawn with: the element that holds them is told nothing
      // changed, so a component among them that has since drawn itself again stays as it is.
      onSome: (cached) => Result.succeed(cached),
      onNone: () =>
        Result.tap(branch(node.current()), (drawn) => {
          const cache = writing.cache
          if (Option.isSome(cache)) cache.value.keepBranch(id, { state, children: drawn })
        }),
    })
    return Result.flatMap(
      element(
        {
          _tag: "Element",
          tag: "div",
          attrs: { ...node.attrs, ...regionAttributes(writing.render, id, state._tag) },
          children: [],
        },
        "region",
        undefined,
        slot,
      ),
      (wrapper) =>
        Result.map(children, (drawn) => {
          const inspected = writing.inspecting === true ? { ...wrapper.inspected, region: regionMeta() } : undefined
          const described: ElementDescription = {
            ...wrapper,
            children: drawn,
            ...(inspected === undefined ? {} : { inspected }),
            ...(writing.server ? {} : { identity: { position: place } }),
          }
          return described
        }),
    )

    function regionMeta(): RegionDescriptionMeta {
      return {
        regionId: id,
        name,
        realState: state._tag,
        renderMode: (mode: RegionOverrideMode) =>
          Match.value(mode).pipe(
            Match.when("live", () =>
              Result.map(branch(node.current()), (nextChildren) => ({
                stateTag: state._tag,
                children: nextChildren,
              })),
            ),
            Match.when("loading", () =>
              Result.flatMap(Effect.runSync(Effect.result(node.patch({ _tag: "Loading" }))), (child) =>
                Result.map(branch(child), (nextChildren) => ({
                  stateTag: "Loading" as const,
                  children: nextChildren,
                })),
              ),
            ),
            Match.when("error", () =>
              Result.flatMap(
                Effect.runSync(
                  Effect.result(
                    node.patch({
                      _tag: "Failed",
                      error: new LoadDefect({
                        routeId: RouteId.make(name),
                        cause: Cause.die("Simulated error from DevTools"),
                      }),
                    }),
                  ),
                ),
                (child) =>
                  Result.map(branch(child), (nextChildren) => ({
                    stateTag: "Failed" as const,
                    children: nextChildren,
                  })),
              ),
            ),
            Match.exhaustive,
          ),
      }
    }
  }

  const preservedRegion = (
    node: Region<unknown, unknown>,
    id: RegionId,
    slot: Position,
  ): Result.Result<ElementDescription, InvalidTemplate> => {
    unkept++
    return Result.map(
      element(
        { _tag: "Element", tag: "div", attrs: { ...node.attrs, "data-router-region": id }, children: [] },
        "region",
        undefined,
        slot,
      ),
      // Told apart by its region's id alone, as it was drawn: no identity of its wrapper's.
      (wrapper) => ({ ...wrapper, identity: undefined, children: [], preserveChildren: true }),
    )
  }

  const visit = (
    node: TemplateNode<unknown, unknown>,
    within: Within,
    parent: Prior | undefined,
    slot: Position,
  ): Result.Result<ReadonlyArray<Description>, InvalidTemplate> =>
    Match.valueTags(node, {
      Text: (text) => Result.succeed([{ _tag: "Text" as const, text: text.text }]),
      Fragment: (fragment) => visitAll(fragment.children, within, parent, slot),
      Element: (el) =>
        Result.map(element(el, within, parent?.child(positionOf(el.attrs.key, slot)), slot), (described) => [
          described,
        ]),
      Component: (component) =>
        Result.map(element(component, within, parent?.child(positionOf(component.key, slot)), slot), (described) => [
          described,
        ]),
      Region: (inner) => {
        const preservedId = writing.preservedRegions?.get(inner)
        if (preservedId !== undefined) {
          return Result.map(preservedRegion(inner, preservedId, slot), (described) => [described])
        }
        if (within === "region") {
          return Result.fail(invalid(refusedIn.region, inner.name))
        }
        if (within === "component" && inner.ofComponent) {
          return Result.fail(invalid(refusedIn.component, inner.name))
        }
        return Result.map(region(inner, parent, slot), (described) => [described])
      },
    })

  return Result.map(element(root, "page", previous, index), (node) => {
    // A region, a component or an element no longer drawn takes what was kept of it along.
    const cache = writing.cache
    if (Option.isSome(cache)) cache.value.settle(used)
    return { node, regions }
  })
}
