import { Effect, Layer, Option } from "effect"
import { SignedSession, signedCookieSession } from "@adeptus/core/server"
import { MyTasks, TaskById } from "./queries"
import { Accounts, demoTasks, SessionSecret, TaskStore } from "./store.server"
import { TasksUnavailable } from "./tasks"
import { signedIn, Viewer } from "./viewer"

// Server-only services. This module never reaches the browser.

/** Built once per server entry: the task store, the accounts and the signing key. */
export const appLayer = Layer.mergeAll(TaskStore.memory(demoTasks), Accounts.demo, SessionSecret.layer)

/** The account of the request's signed cookie, or none for a visitor. */
const viewer = Layer.effect(
  Viewer,
  Effect.map(SignedSession, (session) => ({ current: Effect.succeed(session.identity) })),
)

/** Reads answer for the signed-in account only. The endpoints are authorized first
 * (`options.authorizeQuery`); a page's guard runs before its query on a document. */
const owner = Effect.flatMap(signedIn, (who) => Effect.mapError(Effect.fromOption(who), () => new TasksUnavailable()))
const reads = Layer.mergeAll(
  MyTasks.toLayer(Effect.map(TaskStore, (store) => () => Effect.flatMap(owner, store.list))),
  TaskById.toLayer(
    Effect.map(
      TaskStore,
      (store) =>
        ({ id }) =>
          Effect.flatMap(owner, (who) => store.find(who, id)),
    ),
  ),
)

/** Built for each request: its signed session, who it is, and the reads for that account. */
export const services = Layer.unwrap(
  Effect.map(SessionSecret, (secret) =>
    reads.pipe(
      Layer.provideMerge(viewer),
      Layer.provideMerge(signedCookieSession({ name: "tasks_session", secret, maxAge: "7 days" })),
    ),
  ),
)

export const options = {
  /** A query endpoint has no route, so no guard: refuse a visitor with 403 here. */
  authorizeQuery: () =>
    Effect.flatMap(
      signedIn,
      Option.match({
        onNone: () => Effect.fail("Sign in to read tasks."),
        onSome: () => Effect.void,
      }),
    ),
}
