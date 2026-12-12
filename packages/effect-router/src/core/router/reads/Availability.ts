import { Boolean as Bool, Context, Effect, Layer, Option } from "effect"
import { fromPorts } from "../../store/Store"
import { dataKeyOf } from "./Addresses"
import { storageCodecOf, contractAt } from "./Queries"
import type * as Shipped from "../firstscreen/Shipped"
import { ShippedAnswers } from "../firstscreen/Shipped"
import type { Found } from "../screen/State"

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

export const make = Effect.fnUntraced(function*(shipped: Shipped.Shipped["first"]) {
  const store = yield* fromPorts

  /** Whether a read of the level finds something to draw without loading: memory (an
   * ordinary loader's too), or the storage its query is kept in. */
  const held = (at: Found, url: URL) => Option.match(at.keyError, {
    onSome: () => Effect.succeed(false),
    onNone: () => store.holds(dataKeyOf(at, url), Option.getOrUndefined(storageCodecOf(at, url))),
  })

  /** Whether a server's render answered the level for the first screen with what it
   * draws as it is: its `no-store` answer, or its failure. */
  const answered = (at: Found, url: URL) => {
    const key = dataKeyOf(at, url)
    return Option.exists(contractAt(at, url), (asked) => Option.isSome(shipped.onceOf(key, asked)) || Option.isSome(shipped.failureOf(key, asked, at.route.id)))
  }

  /** Whether a page keeps what it shows through a reload, and loads behind it. */
  const keepsThroughReload = (page: Found, url: URL) =>
    Bool.match(page.route.persists, { onTrue: () => held(page, url), onFalse: () => Effect.succeed(false) })

  const fromRender = (at: Found, url: URL, first: boolean) => first && Option.exists(contractAt(at, url), (asked) => shipped.wasShipped(dataKeyOf(at, url), asked))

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

  return { held, answered, keepsThroughReload, fromRender, forced, atHand }
})

export type Availability = Effect.Success<ReturnType<typeof make>>

/** What a level has at hand without the network. */
export class LevelAvailability extends Context.Service<LevelAvailability, Availability>()("effect-router/router/Availability") {}

export const layer = Layer.effect(LevelAvailability, Effect.flatMap(ShippedAnswers, (shipped) => make(shipped.first)))
