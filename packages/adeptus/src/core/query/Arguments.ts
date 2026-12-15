import { Schema } from "effect"
import type { NoServices } from "./Types"

type Arguments = NoServices | Readonly<Record<PropertyKey, NoServices>>
const isCodec = (args: Arguments): args is NoServices => Schema.isSchema(args)

/** Query and tag keys accept the same shorthand for a struct of fields. */
export const argumentCodec = (args: Arguments = {}): NoServices => (isCodec(args) ? args : Schema.Struct(args))
