/**
 * From a template to its description: names checked by schema, attributes written,
 * text joined, each region's branch kept while its state is the same. What the HTML
 * writer and the DOM read (`Description`).
 */
import { Boolean as Bool, Cause, Effect, Match, MutableHashMap, Option, Predicate, Record, Result, Schema } from "effect"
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
import { componentRegions, liveNodes, pageResources, Region } from "./Nodes"
import { definitionOf, identify, matchingParent, positionOf, resolveRoot, type Position, type Prior } from "./Identity"
import type { Attributes, TemplateNode, TemplateRoot } from "./Nodes"
import { componentDescriptionMeta, componentTemplateMeta, regionDescriptionMeta, templateDescriptionMeta, templateTemplateMeta } from "./Inspect"
import type { RegionOverrideMode } from "../../core/inspector/Inspector"

type State = ResourceState<unknown, unknown>

/** A region's last drawn branch: kept while its state is the same, so a sibling's
 * change does not draw it again. */
interface CachedBranch {
  readonly state: State
  readonly children: ReadonlyArray<Description>
}
export type BranchCache = MutableHashMap.MutableHashMap<RegionId, CachedBranch>

/** What a state shows: compared by identity, as the router keeps it. */
const shownOf: (state: State) => unknown = Match.valueTags({
  Loading: () => undefined,
  Ready: (ready) => ready.value,
  Failed: (failed) => failed.error,
})
const sameState = (a: State, b: State): boolean => a === b || (a._tag === b._tag && shownOf(a) === shownOf(b))

/** Where a description is written for: the render that adopts it, its scope within
 * that render (what its regions' ids begin with), and the branches it may keep. */
export interface Writing {
  readonly inspecting?: boolean
  /** An HTML-only write never reconciles a prior mount. */
  readonly server?: boolean
  readonly render: Option.Option<RenderId>
  readonly prefix: string
  readonly cache: Option.Option<BranchCache>
  /** Regions already described by the enclosing page: preserved untouched when a
   * component that follows refs re-draws itself (`live.again()`). */
  readonly preservedRegions?: ReadonlyMap<Region<unknown, unknown>, RegionId> | undefined
}


export const invalid = (reason: InvalidTemplate["reason"], detail: string) => new InvalidTemplate({ reason, detail })

const decodeTag = (tag: string): Result.Result<TagName, InvalidTemplate> =>
  Result.mapError(Schema.decodeUnknownResult(TagName)(tag), (issue) => invalid("UnsupportedTag", `${tag}: ${issue.message}`))
const decodeAttribute = (name: string): Result.Result<AttributeName, InvalidTemplate> =>
  Result.mapError(Schema.decodeUnknownResult(AttributeName)(name), (issue) => invalid("InvalidAttribute", `${name}: ${issue.message}`))

/** What the browser renderer reads itself, never written as an attribute. */
const ownedByRenderer: ReadonlySet<string> = new Set(["on", "ref", "key"])

/** An attribute's value as HTML writes it: none for `false` and for what is not one. */
const written = (value: Attributes<never, unknown>[string]): Option.Option<string> =>
  Match.value(value).pipe(
    Match.when(true, () => Option.some("")),
    Match.when(Predicate.isString, (text) => Option.some(text)),
    Match.when(Predicate.isNumber, (number) => Option.some(String(number))),
    Match.orElse(() => Option.none()),
  )

/** An element's attributes as written on `tag`: names checked, and each address the
 * browser follows made inert when it would run script (`safeAttribute`). */
const attributesOf = (tag: string, attrs: Attributes<never, unknown>, excludeValue: boolean): Result.Result<Readonly<Record<string, string>>, InvalidTemplate> =>
  Result.map(
    Result.all(
      Object.entries(attrs)
        .filter(([name]) => !ownedByRenderer.has(name) && !(excludeValue && name === "value"))
        .flatMap(([name, value]) => Option.toArray(Option.map(written(value), (text) => [name, text] as const)))
        .map(([name, text]) => Result.map(decodeAttribute(name), (checked) => [checked, safeAttribute(tag, checked, text)] as const)),
    ),
    (entries) => ({
      ...Object.fromEntries(entries),
      ...Option.match(Option.fromNullishOr(attrs.key), {
        onNone: () => Record.empty<string, string>(),
        onSome: (key) => ({ "data-router-key": String(key) }),
      }),
    }),
  )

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

export const describe = (root: TemplateRoot<unknown, unknown>, writing: Writing, previous?: Prior, index: Position = 0): Result.Result<Described, InvalidTemplate> => {
  const occurrences = MutableHashMap.empty<string, number>()
  const regions: Array<RegionWriter<InvalidTemplate>> = []
  const used = new Set<RegionId>()
  const regionIds = new Map<Region<unknown, unknown>, RegionId>()
  const preservedForLive = writing.preservedRegions ?? regionIds

  const visitAll = (
    nodes: ReadonlyArray<TemplateNode<unknown, unknown>>, within: Within, parent?: Prior, prefix?: Position,
  ): Result.Result<ReadonlyArray<Description>, InvalidTemplate> =>
    Result.flatMap(Result.all(nodes.map((node, i) =>
      visit(node, within, parent, prefix === undefined ? i : prefix + "." + i))), (each) => {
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
      })

  const element = (
    source: TemplateRoot<unknown, unknown>, within: Within, prior: Prior | undefined, slot: Position,
  ): Result.Result<ElementDescription, InvalidTemplate> => {
    const { node, definition, key, position, owner } = resolveRoot(source, slot, prior)
    const before = matchingParent(prior, node, position)
    const live = Option.fromNullishOr(liveNodes.get(node))
    const cmpMeta = Bool.match(writing.inspecting === true, {
      onTrue: () => Option.fromNullishOr(componentTemplateMeta.get(node)),
      onFalse: () => Option.none(),
    })
    const tplMeta = Bool.match(writing.inspecting === true, {
      onTrue: () => Option.fromNullishOr(templateTemplateMeta.get(source)),
      onFalse: () => Option.none(),
    })
    // What a component that follows refs draws is the component's, wherever it is.
    const inside: Within = Bool.match(Option.isSome(live) && within === "page", {
      onTrue: (): Within => "component",
      onFalse: (): Within => within,
    })
    // A textarea's initial value is escaped text. Keep an explicit value separate
    // from ordinary child text so the DOM can distinguish it from a default.
    const textareaValue = node.tag === "textarea" && node.ns !== "svg"
      ? Option.getOrUndefined(written(node.attrs.value))?.replace(/\r\n?/g, "\n")
      : undefined
    return Result.flatMap(
      Result.all({
        tag: decodeTag(node.tag),
        attributes: attributesOf(node.tag, node.attrs, textareaValue !== undefined),
        children: textareaValue === undefined
          ? visitAll(node.children, inside, before)
          : Result.succeed<ReadonlyArray<Description>>(textareaValue === "" ? [] : [{ _tag: "Text", text: textareaValue }]),
      }),
      ({ tag, attributes, children }) =>
        Result.tap(
          Result.liftPredicate(
            {
              _tag: "Element" as const,
              tag,
              ...(node.ns === "svg" ? { ns: "svg" as const } : {}),
              ...(textareaValue === undefined ? {} : { textareaValue }),
              attributes,
              children,
              ...heardBy(node.attrs),
              // Described again by itself, with what its refs hold by then: no branch of its own to keep,
              // while preserving any page-projected `ui.stream` regions untouched.
              live: Option.getOrUndefined(Option.map(live, (component) => ({
                follows: component.follows,
                again: (prior?: Prior) => Result.map(
                  describe(component.again(), { ...writing, cache: Option.none(), preservedRegions: preservedForLive }, prior, slot),
                  (described) => described.node,
                ),
              }))),
            },
            (described) => !voidTags.has(described.tag) || described.children.length === 0,
            () => invalid("VoidChildren", tag),
          ),
          (described) => {
            if (!writing.server) identify(described, { definition, host: node[definitionOf], key, position, token: owner })
            Option.match(cmpMeta, {
              onNone: () => {},
              onSome: (meta) => {
                componentDescriptionMeta.set(described, {
                  name: meta.name,
                  uses: meta.uses,
                  getProps: meta.getProps,
                  getOriginalProps: meta.getOriginalProps,
                  hasPropOverride: meta.hasPropOverride,
                  setProps: meta.setProps,
                  resetProps: meta.resetProps,
                  getFollows: meta.getFollows,
                  setFollow: meta.setFollow,
                  again: (prior?: Prior) => Result.map(
                    describe(meta.drawAgain(), { ...writing, cache: Option.none(), preservedRegions: preservedForLive }, prior, slot),
                    (next) => next.node,
                  ),
                })
              },
            })
            Option.match(tplMeta, {
              onNone: () => {},
              onSome: (meta) => {
                templateDescriptionMeta.set(described, {
                  routeId: meta.routeId,
                  getData: meta.getData,
                  getOriginalData: meta.getOriginalData,
                  hasDataOverride: meta.hasDataOverride,
                  setData: meta.setData,
                  resetData: meta.resetData,
                  getParams: meta.getParams,
                  getSearch: meta.getSearch,
                  again: (prior?: Prior) => Result.map(
                    describe(meta.drawAgain(), { ...writing, cache: Option.none(), preservedRegions: preservedForLive }, prior, slot),
                    (next) => next.node,
                  ),
                })
              },
            })
          },
        ),
    )
  }

  const region = (node: Region<unknown, unknown>, parent: Prior | undefined, slot: Position): Result.Result<ElementDescription, InvalidTemplate> => {
    const name = node.name
    if (!node.belongsTo(pageResources.get(root))) return Result.fail(invalid("UnknownResource", name))
    const state = node.state
    const occurrence = Option.getOrElse(MutableHashMap.get(occurrences, name), () => 0)
    MutableHashMap.set(occurrences, name, occurrence + 1)
    const id = RegionId.make([...Option.toArray(Option.liftPredicate(writing.prefix, (prefix) => prefix !== "")), `r${occurrence}-${encodeURIComponent(name)}`].join("/"))
    used.add(id)
    regionIds.set(node, id)
    const place = positionOf(node.attrs.key, slot)
    const old = parent?.child(place)
    const before = old?.node.attributes["data-router-region"] === id ? old : undefined
    const branch = (child: TemplateNode<unknown, unknown>) => visitAll([child], "region", before)
    regions.push({ name, id, html: (next) => Effect.flatMap(node.patch(next), (child) =>
      Effect.fromResult(Result.map(branch(child), (children) => children.map((desc) => htmlOf(desc)).join("")))) })
    const kept = Option.filter(
      Option.flatMap(writing.cache, (cache) => MutableHashMap.get(cache, id)),
      (cached) => sameState(cached.state, state),
    )
    const children = Option.match(kept, {
      // The very nodes it was drawn with: the element that holds them is told nothing
      // changed, so a component among them that has since drawn itself again stays as it is.
      onSome: (cached) => Result.succeed(cached.children),
      onNone: () => Result.tap(branch(node.current()), (drawn) => {
        for (const cache of Option.toArray(writing.cache)) MutableHashMap.set(cache, id, { state, children: drawn })
      }),
    })
    return Result.flatMap(
      element({ _tag: "Element", tag: "div", attrs: { ...node.attrs, ...regionAttributes(writing.render, id, state._tag) }, children: [] }, "region", undefined, slot),
      (wrapper) =>
        Result.map(children, (drawn) => {
          const described: ElementDescription = { ...wrapper, children: drawn }
          if (!writing.server) identify(described, { position: place })
          if (writing.inspecting === true) {
            regionDescriptionMeta.set(described, {
              regionId: id,
              name,
              realState: state._tag,
              renderMode: (mode: RegionOverrideMode) =>
                Match.value(mode).pipe(
                  Match.when("live", () =>
                    Result.map(branch(node.current()), (nextChildren) => ({
                      stateTag: state._tag,
                      children: nextChildren,
                    }))),
                  Match.when("loading", () =>
                    Result.flatMap(
                      Effect.runSync(Effect.result(node.patch({ _tag: "Loading" }))),
                      (child) =>
                        Result.map(branch(child), (nextChildren) => ({
                          stateTag: "Loading" as const,
                          children: nextChildren,
                        })),
                    )),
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
                    )),
                  Match.exhaustive,
                ),
            })
          }
          return described
        }),
    )
  }

  const preservedRegion = (node: Region<unknown, unknown>, id: RegionId, slot: Position): Result.Result<ElementDescription, InvalidTemplate> =>
    Result.map(
      element({ _tag: "Element", tag: "div", attrs: { ...node.attrs, "data-router-region": id }, children: [] }, "region", undefined, slot),
      (wrapper) => ({ ...wrapper, children: [], preserveChildren: true }),
    )

  const visit = (node: TemplateNode<unknown, unknown>, within: Within, parent: Prior | undefined, slot: Position): Result.Result<ReadonlyArray<Description>, InvalidTemplate> =>
    Match.valueTags(node, {
      Text: (text) => Result.succeed([{ _tag: "Text" as const, text: text.text }]),
      Fragment: (fragment) => visitAll(fragment.children, within, parent, slot),
      Element: (el) => Result.map(element(el, within, parent?.child(positionOf(el.attrs.key, slot)), slot), (described) => [described]),
      Component: (component) => Result.map(element(component, within, parent?.child(positionOf(component.key, slot)), slot), (described) => [described]),
      Region: (inner) => {
        const preservedId = writing.preservedRegions?.get(inner)
        if (preservedId !== undefined) {
          return Result.map(preservedRegion(inner, preservedId, slot), (described) => [described])
        }
        if (within === "region") {
          return Result.fail(invalid(refusedIn.region, inner.name))
        }
        if (within === "component" && componentRegions.has(inner)) {
          return Result.fail(invalid(refusedIn.component, inner.name))
        }
        return Result.map(region(inner, parent, slot), (described) => [described])
      },
    })

  return Result.map(element(root, "page", previous, index), (node) => {
    // A region no longer drawn takes its kept branch with it.
    for (const cache of Option.toArray(writing.cache)) {
      for (const id of Array.from(MutableHashMap.keys(cache)).filter((one) => !used.has(one))) MutableHashMap.remove(cache, id)
    }
    return { node, regions }
  })
}

