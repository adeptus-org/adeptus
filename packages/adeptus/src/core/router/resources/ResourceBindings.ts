import { Array as Arr, Boolean as Bool, Effect, Option } from "effect"
import type { ScreenId } from "../../Ids"
import { showPending, showRead } from "../../query/PublishedResource"
import type { prepareResources } from "./ResourcePlan"
import { sameQueryContract } from "../../query/RouteQuery"
import type { StoreShape } from "../../store/Store"
import type { Owner } from "../session/Owners"
import { shownAs } from "../screen/Parts"
import type { ResourceRead } from "./ResourceReads"
import type { Found, Part } from "../screen/State"

/** One resource of a mounted match: where its answers are delivered. */
export interface Binding {
  readonly found: Found
  readonly url: URL
  /** The screen of the page it belongs to, or none for a layout's. */
  readonly page: Option.Option<ScreenId>
  readonly name: string
  readonly read: ResourceRead
}

export interface BindingUpdate {
  readonly owner: Owner
  readonly apply: (part: Part) => {
    readonly resources: Part["resources"]
    readonly jobs: ReadonlyArray<Effect.Effect<void>>
  }
}

export const sameRead = (current: ResourceRead | undefined, next: ResourceRead) =>
  current?.key === next.key &&
  Option.isSome(current.keyError) === Option.isSome(next.keyError) &&
  current.asked.delivery === next.asked.delivery &&
  sameQueryContract(current.asked.source.definition, next.asked.source.definition)

export const bindingPlan = ({
  store,
  prepare,
  load,
}: {
  readonly store: Pick<StoreShape, "peek" | "retainWhile">
  readonly prepare: ReturnType<typeof prepareResources>
  readonly load: Option.Option<(bindings: Arr.NonEmptyArray<Binding>) => Effect.Effect<void>>
}) => {
  // Encoding query arguments may suspend. Prepare all keys before publishing the
  // data that declares them. Read current resource states only inside the commit.
  return Effect.fnUntraced(function* (owner: Owner, url: URL, page: Option.Option<ScreenId>, data: unknown) {
    const found = owner.found
    const keys = new Set<string>()
    yield* store.retainWhile((key) => keys.has(key))
    const plan = yield* prepare(found, url, data, keys)
    return {
      owner,
      apply(part: Part) {
        const rows = plan.reads.map(({ name, read }) => {
          const same = sameRead(owner.resources.get(name), read)
          const held = Option.match(read.keyError, { onNone: () => store.peek(read.key), onSome: () => Option.none() })
          const shown = Option.filter(Option.fromUndefinedOr(part.resources[name]), () => same)
          return { name, read, same, shown: Option.getOrElse(shown, () => showRead(read, shownAs(held))) }
        })
        // Decide once per destination. If a slot changes to an existing key,
        // both aliases take the new delivery. Other slots keep their live read.
        const groups = Object.values(Arr.groupBy(rows, ({ read }) => read.key))
        const changed = groups.filter((group) => group.some((row) => !row.same))
        const jobs = Option.match(load, {
          onNone: () => [],
          onSome: (start) =>
            changed.map((group) => start(Arr.map(group, ({ name, read }) => ({ found, url, page, name, read })))),
        })
        const unchanged =
          plan.pending.length === 0 &&
          Object.keys(part.resources).length === rows.length &&
          owner.resources.size === rows.length &&
          rows.every(({ same }) => same)
        return Bool.match(unchanged, {
          onTrue: () => ({ resources: part.resources, jobs }),
          onFalse: () => {
            for (const name of owner.resources.keys()) {
              if (!rows.some((row) => row.name === name)) owner.resources.delete(name)
            }
            for (const group of changed) {
              for (const { name, read } of group) owner.resources.set(name, read)
            }
            return {
              resources: Object.fromEntries([
                ...rows.map(({ name, shown }) => [name, shown] as const),
                ...plan.pending.map(showPending),
              ]),
              jobs,
            }
          },
        })
      },
    } satisfies BindingUpdate
  })
}
