import { Schema } from "effect"

export const Article = Schema.Struct({
  slug: Schema.String,
  title: Schema.String,
  summary: Schema.String,
  group: Schema.Literals(["Start here", "Guides", "Reference"]),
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
