import { Schema } from "effect"
import { NavigationId, RouteId, RunId } from "../Ids"
import { NavigationKind } from "../../navigation/Navigation"

/**
 * What the router tells a journal, one event at a time: each is a Schema, so a sink can
 * encode it to send it elsewhere (a devtools panel, a file) and decode it back.
 *
 * Every event carries `seq`, numbered by the router that wrote it from 1 up, and `at`,
 * the time of its `Clock` in milliseconds: a test clock gives a journal that reads the
 * same on every run.
 */
const told = {
  seq: Schema.Int,
  at: Schema.Number,
  /** The span it happened in, if any: where a trace shows it. */
  traceId: Schema.optionalKey(Schema.String),
  spanId: Schema.optionalKey(Schema.String),
}

/** Who asked for a navigation: the reader or the app (`user`: a link, Back,
 * `router.navigate`), a guard's redirect, the router itself (the URL's screen drawn
 * again), or the document's first screen. Only a `user` one is an input to replay. */
export const NavigationBy = Schema.Literals(["user", "redirect", "router", "initial"])
export type NavigationBy = typeof NavigationBy.Type

/** A navigation the router started to decide: a link, a form, Back, a reload. */
export const NavigationStarted = Schema.TaggedStruct("NavigationStarted", {
  ...told,
  navigation: NavigationId,
  href: Schema.String,
  kind: NavigationKind,
  by: NavigationBy,
})

/** How a navigation ended: its screen drawn (`committed`), another's drawn in its place
 * (`superseded`), cancelled before the URL moved, never committed by the history
 * (`abandoned`), stopped while it was decided or drawn (`interrupted`), or failed. */
export const NavigationOutcome = Schema.Literals(["committed", "superseded", "cancelled", "abandoned", "interrupted", "failed"])
export type NavigationOutcome = typeof NavigationOutcome.Type

export const NavigationEnded = Schema.TaggedStruct("NavigationEnded", {
  ...told,
  navigation: NavigationId,
  outcome: NavigationOutcome,
  /** The screen drawn, by its tag (`Ready`, `Failed`, `NotFound`…), once committed. */
  screen: Schema.optionalKey(Schema.String),
})

/** How a load or a run ended. */
export const Outcome = Schema.Literals(["success", "failure", "interrupted"])
export type Outcome = typeof Outcome.Type

/** A route's loader was called: the store had no answer it could give. */
export const LoaderStarted = Schema.TaggedStruct("LoaderStarted", {
  ...told,
  route: RouteId,
  key: Schema.String,
})

export const LoaderEnded = Schema.TaggedStruct("LoaderEnded", {
  ...told,
  route: RouteId,
  key: Schema.String,
  outcome: Outcome,
  millis: Schema.Number,
  /** What it answered, encoded to JSON by the route's schema (or as it was, if it was
   * JSON already): what a replay answers with. Absent if it could not be encoded. */
  data: Schema.optionalKey(Schema.Json),
  /** What it failed with, if that was JSON. */
  error: Schema.optionalKey(Schema.Json),
})

/** What an action's run is: pending, saved, failed, or forgotten (interrupted before it saved). */
export const RunStatus = Schema.Literals(["pending", "done", "error", "forgotten"])
export type RunStatus = typeof RunStatus.Type

/** An action's run, each time its status changes. */
export const ActionRun = Schema.TaggedStruct("ActionRun", {
  ...told,
  run: RunId,
  route: RouteId,
  intent: Schema.String,
  href: Schema.String,
  status: RunStatus,
  /** The form's text fields, as it was sent: what a replay sends again. Told as it starts. */
  fields: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
})

/** Keys the store made old together: by name (`explicit`) or through what they were built from. */
export const KeysExpired = Schema.TaggedStruct("KeysExpired", {
  ...told,
  cause: Schema.Literals(["explicit", "dependency"]),
  keys: Schema.Array(Schema.String),
})

export const RouterEvent = Schema.Union([NavigationStarted, NavigationEnded, LoaderStarted, LoaderEnded, ActionRun, KeysExpired])
export type RouterEvent = typeof RouterEvent.Type

/** An event as a piece of the router writes it: the writer numbers and times it. */
export type EventBody = RouterEvent extends infer E ? E extends RouterEvent ? Omit<E, "seq" | "at"> : never : never
