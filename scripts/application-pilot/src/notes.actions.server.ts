import { Effect } from "effect"
import { ServerActions } from "@adeptus/core/server"
import { notes } from "./app"
import { Account, drop, insert, update } from "./store.server"

const write = (change: (user: string) => { changes: number | bigint }) =>
  Effect.flatMap(Account, (user) =>
    user
      ? ServerActions.measure(
          "database",
          Effect.sync(() => change(user)),
        ).pipe(Effect.flatMap((result) => (result.changes ? Effect.succeed(true) : Effect.fail("Denied"))))
      : Effect.fail("Denied"),
  )

const forbidden = { errorStatus: () => 403 }

export default ServerActions.forPage(
  notes,
  {
    create: ({ input }) => write((user) => insert.run(user, input.title)),
    edit: ({ input }) => write((user) => update.run(input.title, user, input.id)),
    remove: ({ input }) => write((user) => drop.run(user, input.id)),
  },
  {
    create: { ...forbidden, fields: ["title"] },
    edit: forbidden,
    remove: { ...forbidden, redirect: "/account/notes?deleted=1" },
  },
)
