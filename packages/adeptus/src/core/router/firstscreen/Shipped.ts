import { Scope, Array as Arr, Boolean as Bool, Context, Effect, Match, Option } from "effect"
import type { Stream } from "effect"
import { JournalWriter } from "../../journal/Writer"
import type { InitialDatum, ReceivedLate, ServerPayload, ShippedAction, ShippedEntry } from "../../ServerPayload"
import { fromPorts } from "../../store/Store"
import * as Adoption from "./Adoption"
import { firstRead, missing, type LateDecision } from "./Arrival"
import * as InitialAnswers from "./InitialAnswers"
import * as Reservations from "./ShippedReservations"
import * as Wiring from "../../effect/Wiring"

/** What a server's render shipped for the page (`ServerPayload`), as the router is given it. */
export interface Hydrate {
  readonly identity: string
  readonly entries: ReadonlyArray<ShippedEntry>
  /** When the page received them, by the clock the router runs on: their lifetimes
   * count from then, not from when the router starts. From the start without it. */
  readonly receivedAt?: number
  /** The render they came from: a late entry of another is never adopted. */
  readonly render?: string
  /** Entries the server is still loading, sent later in `late`: the screen waits for
   * them instead of asking for them, until `late` ends. */
  readonly pending?: ServerPayload["pending"]
  /** Each with when it arrived, if the page said: from when the router took it otherwise. */
  readonly late?: Stream.Stream<ReceivedLate>
  /** The `no-store` answers the server drew the first screen with
   * (`ServerPayload.initialData`): each answers its key for the first decision only,
   * for every level that reads it, and is never kept (not in the store, its storage
   * or the history entry). One that does not decode is loaded as any other. */
  readonly initialData?: ReadonlyArray<InitialDatum>
  /** The native form the page was drawn in answer to, when its action did not save it
   * (`ServerPayload.action`): its action's latest run until the page sends another. */
  readonly action?: ShippedAction
}

/** A reservation only makes sense for an identifiable stream with work to do.
 * An incomplete handoff leaves the corresponding reads to the client. */
export const lateDelivery = ({ render, pending, late }: Hydrate) =>
  Option.all({
    render: Option.fromUndefinedOr(render),
    pending: Option.filter(Option.fromUndefinedOr(pending), Arr.isReadonlyArrayNonEmpty),
    late: Option.fromUndefinedOr(late),
  })
export type LateDelivery = Option.Option.Value<ReturnType<typeof lateDelivery>>

/** What a server's render shipped, as the engine asks it: the first screen's answers,
 * and the entries reserved until they come. */
export interface Shipped extends InitialAnswers.InitialAnswers, Reservations.Reservations {}

/** What a server's render shipped, as this router takes it: the entries reserved until
 * they come, and the first screen's answers, failures and `no-store` values. */
export const make = /*#__PURE__*/ Effect.fnUntraced(function* () {
  const scope = yield* Scope.Scope
  const store = yield* fromPorts
  const journal = yield* Effect.serviceOption(JournalWriter)
  const adoption = yield* Adoption.make(store)
  const initial = yield* InitialAnswers.make(store, adoption)
  const take: Reservations.Take = ({ key, asked, received, reservation, current, active }) => {
    const { entry } = received
    return Match.valueTags(entry.result, {
      Omitted: () => Effect.succeed(missing),
      Defect: () => Effect.succeed(missing),
      Once: (datum) =>
        Effect.map(
          adoption.once(key, asked, datum, reservation, active),
          Option.match({
            onNone: () => missing,
            onSome: (value): LateDecision => ({ _tag: "Once", value }),
          }),
        ),
      Failure: ({ error }) =>
        Effect.map(
          adoption.failure(key, asked, error, reservation, current),
          Option.match({
            onNone: () => missing,
            onSome: (error): LateDecision => ({ _tag: "Failed", error }),
          }),
        ),
      Success: ({ value }) =>
        Effect.map(
          adoption.retain(key, asked, received, value, reservation, current),
          Option.match({
            onNone: () => missing,
            onSome: (taken): LateDecision =>
              Bool.match(taken.kept, {
                onTrue: () => ({ _tag: "Adopted", ...firstRead(entry) }),
                onFalse: () => ({
                  _tag: "Delivered",
                  value: taken.value,
                  lifetime: entry.lifetime,
                  at: taken.at,
                  ...firstRead(entry),
                }),
              }),
          }),
        ),
    })
  }
  return ShippedAnswers.of({
    ...initial,
    ...Reservations.make(scope, store, take, (info) =>
      Option.match(journal, {
        onNone: () => Effect.void,
        onSome: (writer) => writer.write({ _tag: "LateEntrySettled", ...info }),
      }),
    ),
  })
})

/** What a server's render shipped, as the engine asks it. */
export class ShippedAnswers
  extends /*#__PURE__*/ Context.Service<ShippedAnswers, Shipped>()("adeptus/router/ShippedAnswers") {}

export const piece = /*#__PURE__*/ Wiring.piece(ShippedAnswers, make())
