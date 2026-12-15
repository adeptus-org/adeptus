import { Array as Arr, Effect, Match, Option, Schema } from "effect"
import { ActionFailed, InvalidActionInput } from "../../errors"
import type { ActionError } from "../../errors"
import { RunId } from "../../Ids"
import { contractOf } from "../../route/Route"
import type { Chain } from "../../route/Route"
import type { ShippedAction } from "../../ServerPayload"
import { SessionIdentity } from "../../Session"
import { actionKeyOf, address } from "../reads/Addresses"
import { Lifetimes } from "../session/Generations"
import type { ActionRunData } from "../screen/State"
import { ActionRuns } from "./Runs"

// A native form the server did not save, as the page it drew in answer says it: taken
// by the router as that action's latest run, so the page goes on showing it.

/** Before any run of the page's own: each of those is numbered after it. */
const adoptedRun = RunId.make(0)

/** What the server's status says, as the router tells a run that ended in error: the
 * refusal decoded with the action's own error codec. None when the address's chain has
 * no such action, or its error does not decode with it. */
const errorOf = (chain: Chain, shipped: ShippedAction): Effect.Effect<Option.Option<ActionError<unknown>>> =>
  Option.match(
    Arr.findFirst([...chain.layouts, chain.page], ({ route }) => route.id === shipped.routeId).pipe(
      Option.flatMap(({ route }) => Option.fromUndefinedOr(route.actionsOf[shipped.intent])),
    ),
    {
      onNone: () => Effect.succeedNone,
      onSome: (action) =>
        Match.valueTags(shipped.outcome, {
          Invalid: ({ issues }) =>
            Effect.succeedSome<ActionError<unknown>>(
              new InvalidActionInput({
                intent: shipped.intent,
                issue: issues.map((issue) => issue.message).join("\n"),
                issues,
              }),
            ),
          Refused: ({ error }) =>
            Option.match(Option.fromUndefinedOr(action[contractOf]), {
              onNone: () => Effect.succeedNone,
              onSome: (contract) =>
                Effect.option(
                  Effect.map(
                    Schema.decodeUnknownEffect(Schema.toCodecJson(contract.error))(error),
                    (decoded): ActionError<unknown> => new ActionFailed({ intent: shipped.intent, error: decoded }),
                  ),
                ),
            }),
        }),
    },
  )

/**
 * Takes the status a server's render shipped (`ServerPayload.action`) as its action's
 * latest run on the page at `url`, for the session the render was for: a later run of
 * the same intent is told after it, and replaces it once it ends.
 */
export const adopt = /*#__PURE__*/ Effect.fnUntraced(function* (
  chain: Chain,
  url: URL,
  shipped: ShippedAction,
  identity: string,
) {
  const session = yield* SessionIdentity
  const { identity: current, generation } = yield* Lifetimes
  if ((yield* session.current) !== identity || current() !== identity) return
  const error = yield* errorOf(chain, shipped)
  if (Option.isNone(error)) return
  const run: ActionRunData = {
    id: adoptedRun,
    routeId: shipped.routeId,
    source: null,
    intent: shipped.intent,
    href: address(url),
    status: "error",
    input: shipped.input,
    error: error.value,
  }
  const owner = generation()
  const runs = yield* ActionRuns
  yield* runs.ofSession(() => generation() === owner).tell(actionKeyOf(url, shipped.intent), Option.none(), run)
})
