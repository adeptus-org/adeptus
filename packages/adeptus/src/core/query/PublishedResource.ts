import { Match, Option } from "effect"
import { constVoid } from "effect/Function"
import type { DataKey } from "../Ids"
import type { ResourceState } from "../ResourceState"
import type { AnyRouteQuery } from "./RouteQuery"

type Shown = ResourceState<unknown, unknown>

/** A renderer needs the exact codecs and prepared address used by this snapshot.
 * Keep them off the serializable state. This index owns no fibers or scopes. */
interface Binding {
  readonly query: AnyRouteQuery
  readonly key: Option.Option<DataKey>
}
const published = new WeakMap<Shown, Binding>()

const freezeError = Match.type<Shown>().pipe(
  Match.tag("Failed", ({ error }) => Object.freeze(error)),
  Match.orElse(constVoid),
)

export const publish = (binding: Binding, state: Shown): Shown => {
  freezeError(state)
  published.set(state, binding)
  return Object.freeze(state)
}

/** A failed encoding has a diagnostic label but never a shippable key. */
export const showRead = (
  read: { readonly asked: AnyRouteQuery; readonly key: DataKey; readonly keyError: Option.Option<unknown> },
  state: Shown,
) => publish({ query: read.asked, key: Option.liftPredicate(read.key, () => Option.isNone(read.keyError)) }, state)

export const showPending = ([name, query]: readonly [string, AnyRouteQuery]) =>
  [name, publish({ query, key: Option.none() }, { _tag: "Loading" })] as const

export const bindingOf = (state: Shown) => Option.fromUndefinedOr(published.get(state))
