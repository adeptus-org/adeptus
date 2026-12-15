/**
 * What a mounted template keeps from one drawing to the next, so that what has not
 * changed is not done again: each region's last branch (while its state is the same),
 * the root each keyed component drew (while its props and what it follows are the very
 * same values) and the description of each keyed element (while it is the very same
 * node). One per mount: what a drawing does not reach again is let go at its end.
 */
import { Context, MutableHashMap, Option, Predicate } from "effect"
import type { ResourceState } from "../../core/route/Route"
import type { RegionId } from "../Markers"
import type { Description, ElementDescription } from "./Description"
import type { TemplateElement } from "./Nodes"

type State = ResourceState<unknown, unknown>

/** A region's last drawn branch: kept while its state is the same, so a sibling's
 * change does not draw it again. */
export interface CachedBranch {
  readonly state: State
  readonly children: ReadonlyArray<Description>
}

/** What a keyed component drew last: its root, and the values it was drawn with. */
interface Drawn {
  readonly inputs: ReadonlyArray<unknown>
  readonly root: unknown
  seen: number
}

interface Described {
  readonly description: ElementDescription
  seen: number
}

/** The same value, or an object of the same values by name, each by identity. */
const shallowSame = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true
  if (!Predicate.isObject(a) || !Predicate.isObject(b) || Array.isArray(a) || Array.isArray(b)) return false
  const names = Object.keys(a)
  return (
    names.length === Object.keys(b).length &&
    names.every((name) => Object.hasOwn(b, name) && Object.is(Reflect.get(a, name), Reflect.get(b, name)))
  )
}

/** The same inputs: each the same value, or of the same values by name. */
const sameInputs = (a: ReadonlyArray<unknown>, b: ReadonlyArray<unknown>): boolean =>
  a.length === b.length && a.every((value, i) => shallowSame(value, b[i]))

export const make = () => {
  const branches = MutableHashMap.empty<RegionId, CachedBranch>()
  // By identity: a definition, a key and a template node are each the very object.
  const drawn = new Map<object, Map<string | number, Drawn>>()
  const described = new Map<TemplateElement<unknown, unknown>, Described>()
  /** The drawing under way: what it reaches is kept past its end. */
  let drawing = 0

  return {
    /** A region's branch, kept while its state is the one it was drawn for. */
    branch: (id: RegionId, same: (state: State) => boolean): Option.Option<ReadonlyArray<Description>> =>
      Option.map(
        Option.filter(MutableHashMap.get(branches, id), (cached) => same(cached.state)),
        (cached) => cached.children,
      ),
    keepBranch: (id: RegionId, branch: CachedBranch) => {
      MutableHashMap.set(branches, id, branch)
    },
    /** Another data or query: every region is drawn again. */
    forgetBranches: () => {
      MutableHashMap.clear(branches)
    },

    /** A keyed component's root: the one it drew last when its inputs (its props, what
     * it follows) are the same values, or else drawn now and kept. */
    component: <A>(definition: object, key: string | number, inputs: ReadonlyArray<unknown>, draw: () => A): A => {
      const byKey = drawn.get(definition) ?? new Map<string | number, Drawn>()
      drawn.set(definition, byKey)
      const last = byKey.get(key)
      if (last !== undefined && sameInputs(last.inputs, inputs)) {
        last.seen = drawing
        // The very root this definition's `draw` returned for these inputs: an A.
        return last.root as A
      }
      const root = draw()
      byKey.set(key, { inputs, root, seen: drawing })
      return root
    },

    /** A keyed element's description, when this very node was described before. */
    described: (node: TemplateElement<unknown, unknown>): Option.Option<ElementDescription> =>
      Option.map(Option.fromUndefinedOr(described.get(node)), (kept) => {
        kept.seen = drawing
        return kept.description
      }),
    keepDescribed: (node: TemplateElement<unknown, unknown>, description: ElementDescription) => {
      described.set(node, { description, seen: drawing })
    },

    /** The end of a drawing: what it did not reach goes, regions included. */
    settle: (regions: ReadonlySet<RegionId>) => {
      for (const id of Array.from(MutableHashMap.keys(branches)).filter((one) => !regions.has(one)))
        MutableHashMap.remove(branches, id)
      for (const byKey of drawn.values()) {
        for (const [key, last] of byKey) if (last.seen !== drawing) byKey.delete(key)
      }
      for (const [node, kept] of described) if (kept.seen !== drawing) described.delete(node)
      drawing++
    },
  }
}

export type Kept = ReturnType<typeof make>

/** What the mount a template is drawn for keeps, given to its components through the
 * services they are drawn with. None for a template drawn apart from a mount (a server's
 * render, a test, an inspector's preview). */
export const KeptDrawing = /*#__PURE__*/ Context.Reference<Option.Option<Kept>>("adeptus/template/KeptDrawing", {
  defaultValue: Option.none,
})
