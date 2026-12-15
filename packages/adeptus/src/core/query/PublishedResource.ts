import { Match, Option } from "effect"
import { constVoid } from "effect/Function"
import type { DataKey } from "../Ids"
import type { ResourceState } from "../ResourceState"
import type { AnyRouteQuery } from "./RouteQuery"

type Shown = ResourceState<unknown, unknown>

/** A renderer needs the exact codecs and prepared address used by this snapshot.
 * Keep them off the serializable state. This index owns no fibers or scopes.
 *
 * Why an index by identity and not a field: a resource's state is data that is sent
 * (the first screen's payload, the journal, a devtool) and compared by value, and its
 * binding holds a query and its codecs, which must never be. Each state is published
 * once and frozen, so the very snapshot names its binding; one decoded from the wire,
 * equal as data, has none. Weak: the binding goes with the snapshot. */
interface Binding {
  readonly query: AnyRouteQuery
  readonly key: Option.Option<DataKey>
}
const published = new WeakMap<Shown, Binding>()

const freezeError = /*#__PURE__*/ Match.type<Shown>().pipe(
  /*#__PURE__*/ Match.tag("Failed", ({ error }) => Object.freeze(error)),
  /*#__PURE__*/ Match.orElse(constVoid),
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
