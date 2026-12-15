import { Array as Arr, Boolean as Bool, Filter, Option, Record } from "effect"
import { queryNameOfKey, tagOf } from "../../core/query/Key"
import type { InitialDatum, ServerPayload, ShippedEntry } from "../../core/ServerPayload"

/** Exact keys known to be in the first payload even if a view cannot be drawn. */
export const disclosedKeys = (payload: Pick<ServerPayload, "entries" | "pending">) =>
  new Set<string>([...payload.entries, ...payload.pending].map(({ key }) => key))

/** Only arguments already visible in this document can cross the wire. */
export const observations = (
  inputs: ReadonlyArray<string>,
  disclosed: ReadonlySet<string>,
): Pick<InitialDatum, "observes"> => {
  const [keys, hidden] = Arr.partition(
    inputs,
    Filter.fromPredicate((key: string) => disclosed.has(key)),
  )
  const queries = Arr.dedupe(Arr.getSomes(hidden.map(queryNameOfKey)))
  const observes = Record.filter({ keys, queries }, Arr.isArrayNonEmpty)
  return Bool.match(Record.isEmptyRecord(observes), {
    onTrue: () => ({}),
    onFalse: () => ({ observes }),
  })
}

/** A reusable entry observes exact public keys and query families for
 * undisclosed arguments. Apply the same projection to inline and late data. */
export const publicEntry = (entry: ShippedEntry, disclosed: ReadonlySet<string>): ShippedEntry =>
  Option.match(Option.fromUndefinedOr(entry.builtFrom), {
    onNone: () => entry,
    onSome: (inputs) => ({
      ...entry,
      // Explicit store keys are already identifiers. Only query keys
      // embed encoded arguments and need projection to their family.
      builtFrom: Arr.dedupe(
        inputs.map((key) =>
          Option.match(
            Option.filter(queryNameOfKey(key), () => !disclosed.has(key)),
            { onNone: () => key, onSome: tagOf },
          ),
        ),
      ),
    }),
  })
