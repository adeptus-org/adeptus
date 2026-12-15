import { Boolean as Bool, Context, Effect, Option, Result } from "effect"
import { fromPorts } from "../../store/Store"
import { dataKeyOf } from "./Addresses"
import { storageCodecOf, contractAt } from "./Queries"
import type * as Shipped from "../firstscreen/Shipped"
import { ShippedAnswers } from "../firstscreen/Shipped"
import type { Found } from "../screen/State"
import * as Wiring from "../../effect/Wiring"

// What a level of a screen has at hand without the network, and which reads an
// activation forces to it: the one criterion the wait for the first screen and each
// decision share, so the router never waits for a screen its decision then loads.

/** What forces a decision's reads to the network: a reload, unless its page keeps
 * what it shows through it (it persists, and its data is held), on the document's
 * first decision or not. */
export interface Activation {
  readonly reloads: boolean
  readonly keeps: boolean
  readonly first: boolean
}

/** What a level has at hand without the network. */
export interface Availability {
  /** Whether a read of the level finds something to draw without loading: memory (an
   * ordinary loader's too), or the storage its query is kept in. */
  readonly held: (at: Found, url: URL) => Effect.Effect<boolean>
  /** Whether a server's render answered the level for the first screen with what it
   * draws as it is: its `no-store` answer, or its failure. */
  readonly answered: (at: Found, url: URL) => boolean
  /** Whether a page keeps what it shows through a reload, and loads behind it. */
  readonly keepsThroughReload: (page: Found, url: URL) => Effect.Effect<boolean>
  /** Whether the document's own render shipped the level's data, on its first screen. */
  readonly fromRender: (at: Found, url: URL, first: boolean) => boolean
  /** Whether the activation forces the level's read to the network. */
  readonly forced: (at: Found, url: URL, activation: Activation) => boolean
  /** Whether the level can be drawn without the network under this activation. */
  readonly atHand: (at: Found, url: URL, activation: Activation) => Effect.Effect<boolean>
}

export const make = /*#__PURE__*/ Effect.fnUntraced(function* (shipped: Shipped.Shipped["first"]) {
  const store = yield* fromPorts

  /** Whether a read of the level finds something to draw without loading: memory (an
   * ordinary loader's too), or the storage its query is kept in. */
  const held = (at: Found, url: URL) =>
    Result.match(at.prepared, {
      onFailure: () => Effect.succeed(false),
      onSuccess: () => store.holds(dataKeyOf(at, url), Option.getOrUndefined(storageCodecOf(at))),
    })

  /** Whether a server's render answered the level for the first screen with what it
   * draws as it is: its `no-store` answer, or its failure. */
  const answered = (at: Found, url: URL) => {
    const key = dataKeyOf(at, url)
    return Option.exists(
      contractAt(at),
      (asked) => Option.isSome(shipped.onceOf(key, asked)) || Option.isSome(shipped.failureOf(key, asked, at.route.id)),
    )
  }

  /** Whether a page keeps what it shows through a reload, and loads behind it. */
  const keepsThroughReload = (page: Found, url: URL) =>
    Bool.match(page.route.persists, { onTrue: () => held(page, url), onFalse: () => Effect.succeed(false) })

  const fromRender = (at: Found, url: URL, first: boolean) =>
    first && Option.exists(contractAt(at), (asked) => shipped.wasShipped(dataKeyOf(at, url), asked))

  /** Whether the activation forces the level's read to the network. Not a level of the
   * document's first screen that its own render shipped: that is the network's answer
   * for this very document, reloaded or not. */
  const forced = (at: Found, url: URL, activation: Activation) =>
    activation.reloads && !activation.keeps && !fromRender(at, url, activation.first)

  /** Whether the level can be drawn without the network under this activation. */
  const atHand = (at: Found, url: URL, activation: Activation) =>
    Bool.match(answered(at, url) || forced(at, url, activation), {
      onTrue: () => Effect.succeed(answered(at, url)),
      onFalse: () => held(at, url),
    })

  return LevelAvailability.of({ held, answered, keepsThroughReload, fromRender, forced, atHand })
})

/** What a level has at hand without the network. */
export class LevelAvailability
  extends /*#__PURE__*/ Context.Service<LevelAvailability, Availability>()("adeptus/router/Availability") {}

export const piece = /*#__PURE__*/ Wiring.piece(
  LevelAvailability,
  /*#__PURE__*/ Effect.flatMap(ShippedAnswers, (shipped) => make(shipped.first)),
)
