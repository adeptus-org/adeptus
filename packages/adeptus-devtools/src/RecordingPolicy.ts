import { Array as Arr, Boolean as Bool, Option, Schema } from "effect"
import { Journal } from "@adeptus/core"
import type { TimelineEntry } from "./Timeline"
import { journalEvents } from "./TimelineGroups"

export const Rule = Schema.Struct({
  field: Schema.NonEmptyString,
  value: Schema.Union([Schema.String, Schema.Number, Schema.Boolean]),
})
export type Rule = typeof Rule.Type
export interface Policy {
  readonly hidden: ReadonlyArray<Rule>
  readonly muted: ReadonlyArray<Rule>
  readonly only?: Rule | undefined
  readonly chain?: Journal.RouterEvent | undefined
}
export const initialPolicy: Policy = { hidden: [], muted: [] }

export const ruleLabel = ({ field, value }: Rule) =>
  Bool.match(field === "_tag", {
    onTrue: () => String(value),
    onFalse: () => `${field} = ${value}`,
  })
export const sameRule = (a: Rule, b: Rule) => a.field === b.field && a.value === b.value
export const addRule = (rules: ReadonlyArray<Rule>, rule: Rule) =>
  Arr.append(
    rules.filter((r) => !sameRule(r, rule)),
    rule,
  )

const scalar = Schema.is(Rule.fields.value)
export const choices = (event: Journal.RouterEvent): ReadonlyArray<Rule> => {
  const fields = Object.entries(event).flatMap(([field, value]) =>
    Option.toArray(Option.map(Option.liftPredicate(value, scalar), (value) => ({ field, value }))),
  )
  const keys = Option.match(
    Option.liftPredicate(event, (e) => e._tag === "KeysExpired"),
    {
      onSome: (e) => e.keys.map((value) => ({ field: "key", value })),
      onNone: () => [],
    },
  )
  const priority = ["phase", "_tag", "key", "query", "route", "resource", "source", "transport"]
  const order = (rule: Rule) => priority.indexOf(rule.field) + 1 || 99
  return fields.concat(keys).sort((a, b) => order(a) - order(b))
}
const fieldOf = (event: Readonly<Record<string, unknown>>, field: string) => event[field]
const matches = (event: Journal.RouterEvent, { field, value }: Rule) =>
  (field === "key" && event._tag === "KeysExpired" && typeof value === "string" && event.keys.includes(value)) ||
  (Object.hasOwn(event, field) && fieldOf(event, field) === value)
export const accepts = (policy: Policy, event: Journal.RouterEvent) =>
  !policy.muted.some((rule) => matches(event, rule))

/** The rows causally linked to `raw`: read only when there is one to link. */
export const linked = (
  entries: Iterable<TimelineEntry>,
  raw?: TimelineEntry["raw"],
): ReadonlySet<TimelineEntry["raw"]> =>
  Option.match(
    Option.filter(Option.fromUndefinedOr(raw), (e) => "_tag" in e),
    {
      onNone: () => new Set<TimelineEntry["raw"]>(),
      onSome: (event) => new Set<TimelineEntry["raw"]>(Journal.causalChain(journalEvents(entries), event)),
    },
  )

export const visibleByPolicy = (policy: Policy, entries: Iterable<TimelineEntry>) => {
  const isolated = linked(entries, policy.chain)
  return ({ raw }: TimelineEntry) =>
    (policy.chain === undefined || isolated.has(raw)) &&
    (policy.only === undefined || ("_tag" in raw && matches(raw, policy.only))) &&
    !(policy.hidden.length && "_tag" in raw && policy.hidden.some((rule) => matches(raw, rule)))
}
