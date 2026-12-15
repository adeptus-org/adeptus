import { Boolean as Bool, Effect, Option } from "effect"
import type { ScreenId } from "../../Ids"
import { showPending, showRead } from "../../query/PublishedResource"
import type { prepareResources } from "./ResourcePlan"
import { sameQueryContract } from "../../query/RouteQuery"
import type { StoreShape } from "../../store/Store"
import type { Owner } from "../session/Owners"
import { isFresh, shownAs } from "../screen/Parts"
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
  readonly load: Option.Option<(binding: Binding, force: boolean) => Effect.Effect<void>>
}) => {
  // `force` says which keys load again even when bound and fresh.
  // Encoding query arguments may suspend. Prepare all keys before publishing the
  // data that declares them. Read current resource states only inside the commit.
  return Effect.fnUntraced(function* (
    owner: Owner,
    url: URL,
    page: Option.Option<ScreenId>,
    data: unknown,
    force: (key: string) => boolean,
  ) {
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
          return { name, read, same, held, shown: Option.getOrElse(shown, () => showRead(read, shownAs(held))) }
        })
        const jobs = Option.match(load, {
          onNone: () => [],
          onSome: (start) =>
            rows
              .filter(({ read, same, held }) => force(read.key) || (!same && !isFresh(held)))
              .map(({ name, read, held }) =>
                start({ found, url, page, name, read }, force(read.key) || Option.isSome(held)),
              ),
        })
        const unchanged =
          plan.pending.length === 0 &&
          Object.keys(part.resources).length === rows.length &&
          owner.resources.size === rows.length &&
          rows.every(({ same }) => same)
        return Bool.match(unchanged, {
          onTrue: () => ({ resources: part.resources, jobs }),
          onFalse: () => {
            owner.resources.clear()
            for (const { name, read } of rows) owner.resources.set(name, read)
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
