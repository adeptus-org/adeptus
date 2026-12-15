/**
 * What a link to an address shows: under way while a navigation to it is, failed
 * when the last one did, idle otherwise. A pure function of the state's pending
 * navigation and last link failure.
 */
import { Boolean as Bool, Option } from "effect"
import { address } from "../reads/Addresses"
import type { LinkFailure, LinkState, Pending } from "./State"

export const linkState =
  (base: () => URL) =>
  <E>(
    state: { readonly pending: Pending | null; readonly linkFailure: LinkFailure<E> | null },
    raw: string,
    key?: string,
  ): LinkState<E> => {
    const href = address(new URL(raw, base()))
    const same = (pending: Pick<Pending, "href" | "key">) =>
      pending.href === href && (key === undefined || pending.key === key)
    // Under way wins: a link being followed again says so, not how it went before.
    return Bool.match(Option.exists(Option.fromNullOr(state.pending), same), {
      onTrue: () => ({ _tag: "Loading", href }) as const,
      onFalse: () =>
        Option.match(Option.filter(Option.fromNullOr(state.linkFailure), same), {
          onNone: () => ({ _tag: "Idle", href }) as const,
          onSome: ({ error }) => ({ _tag: "Failed", href, error }) as const,
        }),
    })
  }
