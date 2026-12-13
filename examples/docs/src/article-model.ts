import { Schema } from "effect"

export const groups = [
  "Getting started",
  "Architecture",
  "Routing",
  "Data and forms",
  "User interface",
  "Server and HTTP",
  "Development",
  "Reference",
] as const

export const Article = Schema.Struct({
  slug: Schema.String,
  title: Schema.String,
  summary: Schema.String,
  group: Schema.Literals(groups),
  sections: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      title: Schema.String,
      body: Schema.String,
      subsection: Schema.optional(Schema.Boolean),
      note: Schema.optional(Schema.String),
      demo: Schema.optional(Schema.Literal("route")),
      code: Schema.optional(Schema.String),
      file: Schema.optional(Schema.String),
    }),
  ),
})

export type Article = typeof Article.Type
