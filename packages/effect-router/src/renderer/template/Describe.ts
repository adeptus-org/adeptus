/**
 * From a template to its description: names checked by schema, attributes written,
 * text joined, each region's branch kept while its state is the same. What the HTML
 * writer and the DOM read (`Description`).
 */
import { Array as Arr, Effect, Match, MutableHashMap, Option, Predicate, Record, Result, Schema } from "effect"
import type { RegionWriter } from "../view/ViewRenderer"
import { htmlOf } from "./TemplateHtml"
import type { ResourceState } from "../../core/route/Route"
import { voidTags } from "../Html"
import { RegionId, regionAttributes } from "../Markers"
import type { RenderId } from "../Markers"
import { InvalidTemplate } from "./errors"
import { AttributeName, heardBy, TagName } from "./Description"
import type { Described, Description, ElementDescription, TextDescription } from "./Description"
import { liveNodes, pageResources, Region } from "./Nodes"
import type { Attributes, TemplateElement, TemplateNode } from "./Nodes"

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
  readonly render: Option.Option<RenderId>
  readonly prefix: string
  readonly cache: Option.Option<BranchCache>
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

const attributesOf = (attrs: Attributes<never, unknown>): Result.Result<Readonly<Record<string, string>>, InvalidTemplate> =>
  Result.map(
    Result.all(
      Object.entries(attrs)
        .filter(([name]) => !ownedByRenderer.has(name))
        .flatMap(([name, value]) => Option.toArray(Option.map(written(value), (text) => [name, text] as const)))
        .map(([name, text]) => Result.map(decodeAttribute(name), (checked) => [checked, text] as const)),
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
const joined = (children: ReadonlyArray<Description>): ReadonlyArray<Description> =>
  Arr.reduce(children.filter((child) => !isText(child) || child.text !== ""), Arr.empty<Description>(), (done, child) =>
    Option.match(
      Option.all({ previous: Option.flatMap(Arr.last(done), (last) => Option.liftPredicate(last, isText)), next: Option.liftPredicate(child, isText) }),
      {
        onNone: () => [...done, child],
        onSome: ({ previous, next }) => [...done.slice(0, -1), { _tag: "Text" as const, text: previous.text + next.text }],
      },
    ))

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

export const describe = (root: TemplateElement<unknown, unknown>, writing: Writing): Result.Result<Described, InvalidTemplate> => {
  const occurrences = MutableHashMap.empty<string, number>()
  const regions: Array<RegionWriter> = []
  const used = new Set<RegionId>()

  const visitAll = (nodes: ReadonlyArray<TemplateNode<unknown, unknown>>, within: Within): Result.Result<ReadonlyArray<Description>, InvalidTemplate> =>
    Result.map(Result.all(nodes.map((node) => visit(node, within))), (each) => joined(each.flat()))

  const element = (node: TemplateElement<unknown, unknown>, within: Within): Result.Result<ElementDescription, InvalidTemplate> => {
    const live = Option.fromNullishOr(liveNodes.get(node))
    // What a component that follows refs draws is the component's, wherever it is.
    const inside: Within = Option.isSome(live) && within === "page" ? "component" : within
    return Result.flatMap(
      Result.all({ tag: decodeTag(node.tag), attributes: attributesOf(node.attrs), children: visitAll(node.children, inside) }),
      ({ tag, attributes, children }) =>
        Result.liftPredicate(
          {
            _tag: "Element" as const, tag, attributes, children, ...heardBy(node.attrs),
            // Described again by itself, with what its refs hold by then: no branch of its own to keep.
            live: Option.getOrUndefined(Option.map(live, (component) => ({
              follows: component.follows,
              again: () => Result.map(describe(component.again(), { ...writing, cache: Option.none() }), (described) => described.node),
            }))),
          },
          (described) => !voidTags.has(described.tag) || described.children.length === 0,
          () => invalid("VoidChildren", tag),
        ),
    )
  }

  const region = (node: Region<unknown, unknown>): Result.Result<ElementDescription, InvalidTemplate> => {
    const name = node.name
    if (!node.belongsTo(pageResources.get(root))) return Result.fail(invalid("UnknownResource", name))
    const state = node.state
    const occurrence = Option.getOrElse(MutableHashMap.get(occurrences, name), () => 0)
    MutableHashMap.set(occurrences, name, occurrence + 1)
    const id = RegionId.make([...Option.toArray(Option.liftPredicate(writing.prefix, (prefix) => prefix !== "")), `r${occurrence}-${encodeURIComponent(name)}`].join("/"))
    used.add(id)
    const branch = (child: TemplateNode<unknown, unknown>) => visitAll([child], "region")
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
      element({ _tag: "Element", tag: "div", attrs: { ...node.attrs, ...regionAttributes(writing.render, id, state._tag) }, children: [] }, "region"),
      (wrapper) => Result.map(children, (drawn) => ({ ...wrapper, children: drawn })),
    )
  }

  const visit = (node: TemplateNode<unknown, unknown>, within: Within): Result.Result<ReadonlyArray<Description>, InvalidTemplate> =>
    Match.valueTags(node, {
      Text: (text) => Result.succeed([{ _tag: "Text" as const, text: text.text }]),
      Fragment: (fragment) => visitAll(fragment.children, within),
      Element: (el) => Result.map(element(el, within), (described) => [described]),
      Region: (inner) =>
        Result.map(
          within === "page" ? region(inner) : Result.fail(invalid(refusedIn[within], inner.name)),
          (described) => [described],
        ),
    })

  return Result.map(element(root, "page"), (node) => {
    // A region no longer drawn takes its kept branch with it.
    for (const cache of Option.toArray(writing.cache)) {
      for (const id of Array.from(MutableHashMap.keys(cache)).filter((one) => !used.has(one))) MutableHashMap.remove(cache, id)
    }
    return { node, regions }
  })
}

