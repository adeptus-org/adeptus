import { Boolean as Bool, Effect, Option } from "effect"
import type { ScreenId } from "../../Ids"
import type { Resource } from "../../route/Route"
import { boundResource, sameQueryContract } from "../../query/RouteQuery"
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
  readonly apply: (part: Part) => { readonly resources: Part["resources"]; readonly jobs: ReadonlyArray<Effect.Effect<void>> }
}

export const sameRead = (current: ResourceRead | undefined, next: ResourceRead) =>
  current?.key === next.key && Option.isSome(current.keyError) === Option.isSome(next.keyError) &&
    current.asked.delivery === next.asked.delivery && sameQueryContract(current.asked.source.definition, next.asked.source.definition)

export const bindingPlan = ({ store, resourceRead, load }: {
  readonly store: Pick<StoreShape, "peek" | "retainWhile">
  readonly resourceRead: (found: Found, url: URL, name: string, resource: Resource, retained: Set<string>) => Effect.Effect<ResourceRead>
  readonly load: ((binding: Binding, force: boolean) => Effect.Effect<void>) | undefined
}) => {
  // `force` says which keys load again even when bound and fresh.
  // Encoding query arguments may suspend. Prepare all keys before publishing the
  // data that declares them. Read current resource states only inside the commit.
  return Effect.fnUntraced(function*(owner: Owner, url: URL, page: Option.Option<ScreenId>, data: unknown, force: (key: string) => boolean) {
    const found = owner.found
    const keys = new Set<string>()
    yield* store.retainWhile((key) => keys.has(key))
    const entries = Object.entries(found.route.resourcesOf({ data, params: found.params, search: found.search }))
    const plan = yield* Effect.forEach(entries, ([name, resource]) =>
      Effect.map(resourceRead(found, url, name, resource, keys), (read) => ({ name, read })))
    return {
      owner,
      apply(part: Part) {
        const rows = plan.map(({ name, read }) => {
          const same = sameRead(owner.resources.get(name), read)
          const held = Option.match(read.keyError, { onNone: () => store.peek(read.key), onSome: () => Option.none() })
          const shown = Option.filter(Option.fromUndefinedOr(part.resources[name]), () => same)
          return { name, read, same, held, shown: Option.getOrElse(shown, () => boundResource(read.asked, shownAs(held))) }
        })
        const jobs = Option.match(Option.fromUndefinedOr(load), {
          onNone: () => [],
          onSome: start => rows
            .filter(({ read, same, held }) => force(read.key) || (!same && !isFresh(held)))
            .map(({ name, read, held }) => start({ found, url, page, name, read }, force(read.key) || Option.isSome(held))),
        })
        return Bool.match(owner.resources.size === rows.length && rows.every(({ same }) => same), {
          onTrue: () => ({ resources: part.resources, jobs }),
          onFalse: () => {
            owner.resources.clear()
            for (const { name, read } of rows) owner.resources.set(name, read)
            return { resources: Object.fromEntries(rows.map(({ name, shown }) => [name, shown])), jobs }
          },
        })
      },
    } satisfies BindingUpdate
  })
}
