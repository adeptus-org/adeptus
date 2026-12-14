import { DatabaseSync } from "node:sqlite"
import { Context, Schema } from "effect"
import { Notes } from "./app"

const db = new DatabaseSync("notes.sqlite")
db.exec("CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY, owner TEXT NOT NULL, title TEXT NOT NULL)")
export const list = db.prepare("SELECT id, title FROM notes WHERE owner = ? ORDER BY id")
export const insert = db.prepare("INSERT INTO notes (owner, title) VALUES (?, ?)")
export const update = db.prepare("UPDATE notes SET title = ? WHERE owner = ? AND id = ?")
export const drop = db.prepare("DELETE FROM notes WHERE owner = ? AND id = ?")
export const decode = Schema.decodeUnknownSync(Notes)

export class Account extends Context.Service<Account, string>()("notes/Account") {}
export const dispose = () => db.close()
