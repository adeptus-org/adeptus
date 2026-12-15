import { Effect } from "effect"
import { ServerActions } from "@adeptus/core/server"
import { detail, list } from "./app"
import { TaskStore } from "./store.server"
import { createTask, removeTask, toggleTask } from "./tasks"
import { signedIn } from "./viewer"

// The writes of the task pages. The list's actions show their change before the server
// answers, so the page builds them in the browser from the shared contracts: they are
// bound here one by one. The detail page declares its contracts directly, so
// `ServerActions.forPage` binds them together.

/** The pages' guard signs visitors out before any action runs: an action always has an owner. */
const owner = Effect.orDie(Effect.flatMap(signedIn, Effect.fromOption))
const withStore = Effect.fnUntraced(function* <A, E>(
  write: (store: TaskStore["Service"], owner: string) => Effect.Effect<A, E>,
) {
  const store = yield* TaskStore
  return yield* write(store, yield* owner)
})
const notFound = { errorStatus: () => 404 }

export default [
  ServerActions.bind(list, "create", createTask, ({ input }) => withStore((store, who) => store.create(who, input)), {
    fields: ["title", "due"],
  }),
  ServerActions.bind(
    list,
    "toggle",
    toggleTask,
    ({ input }) => withStore((store, who) => store.update(who, input.id, { done: input.done })),
    notFound,
  ),
  ServerActions.bind(
    list,
    "remove",
    removeTask,
    ({ input }) => withStore((store, who) => store.remove(who, input.id)),
    notFound,
  ),
  ...ServerActions.forPage(
    detail,
    {
      edit: ({ params, input }) => withStore((store, who) => store.update(who, params.id, input)),
      remove: ({ params }) => withStore((store, who) => store.remove(who, params.id)),
    },
    {
      edit: { ...notFound, fields: ["title", "notes", "due"] },
      remove: { ...notFound, redirect: "/tasks" },
    },
  ),
]
