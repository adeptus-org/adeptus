import { DatabaseSync } from "node:sqlite"
import { Context, Effect, Layer, Schema } from "effect"
import { Session } from "@adeptus/core"
import { createServerEntry, ServerActions } from "@adeptus/core/server"
import { app, create, edit, Identity, MyNotes, notes, Notes, queries, remove } from "./app"

const db = new DatabaseSync("notes.sqlite")
db.exec("CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY, owner TEXT NOT NULL, title TEXT NOT NULL)")
const list = db.prepare("SELECT id, title FROM notes WHERE owner = ? ORDER BY id")
const insert = db.prepare("INSERT INTO notes (owner, title) VALUES (?, ?)")
const update = db.prepare("UPDATE notes SET title = ? WHERE owner = ? AND id = ?")
const drop = db.prepare("DELETE FROM notes WHERE owner = ? AND id = ?")
const decode = Schema.decodeUnknownSync(Notes)

// The test creates two opaque session cookies and sends only the public account id to the page.
const accounts = new Map([["sid=" + process.env.SESSION_A, "alice"], ["sid=" + process.env.SESSION_B, "bob"]])
const account = (request: Request) => accounts.get(request.headers.get("cookie") ?? "") ?? ""
class Account extends Context.Service<Account, string>()("notes/Account") {}
const write = (change: (user: string) => { changes: number | bigint }) =>
  Effect.flatMap(Account, user => user && change(user).changes ? Effect.succeed(true) : Effect.fail("Denied"))
const forbidden = { errorStatus: () => 403 }

const actions = [
  ServerActions.bind(notes, "create", create, ({ input }) =>
    write(user => insert.run(user, input.title)), { ...forbidden, fields: ["title"] }),
  ServerActions.bind(notes, "edit", edit, ({ input }) =>
    write(user => update.run(input.title, user, input.id)), forbidden),
  ServerActions.bind(notes, "remove", remove, ({ input }) =>
    write(user => drop.run(user, input.id)), forbidden),
]

export const { render, handleRequest, apiPrefixes } = createServerEntry(app, {
  queries, actions,
  scriptNonce: import.meta.env.PROD,
  config: request => Identity.encode(account(request)),
  requestLayer: request => {
    const user = account(request)
    return Layer.mergeAll(
      Session.fixed(user),
      Layer.succeed(Account, user),
      MyNotes.toLayer(() => user ? Effect.succeed(decode(list.all(user))) : Effect.fail("Sign in")),
    )
  },
  queryStatus: () => 401,
})

export const dispose = () => db.close()
