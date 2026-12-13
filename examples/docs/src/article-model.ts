import { Schema } from "effect"

export const groups = ["Start here", "Guides", "Production", "Reference"] as const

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
      code: Schema.optional(Schema.String),
      file: Schema.optional(Schema.String),
    }),
  ),
})

export type Article = typeof Article.Type
