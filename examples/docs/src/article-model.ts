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

export const Callout = Schema.Struct({
  kind: Schema.Literals(["note", "tip", "warning"]),
  body: Schema.String,
})

export const ReferenceTable = Schema.Struct({
  headers: Schema.optional(Schema.Tuple([Schema.String, Schema.String])),
  rows: Schema.Array(Schema.Tuple([Schema.String, Schema.String])),
})

/** A file the snippet check compiles with an article's snippets without showing it:
 * a server module the guide only names, say. */
export const PreludeFile = Schema.Struct({ file: Schema.String, code: Schema.String })

export const Article = Schema.Struct({
  slug: Schema.String,
  title: Schema.String,
  summary: Schema.String,
  group: Schema.Literals(groups),
  /** Articles that build one app together, in reading order: the snippet check
   * compiles the files of each article on top of the earlier ones. Defaults to the
   * article's own slug. */
  project: Schema.optional(Schema.String),
  /** The article whose app this one starts from, when it is not the previous article
   * of its project: a guide that says "start from a fresh copy of …". */
  startsFrom: Schema.optional(Schema.String),
  prelude: Schema.optional(Schema.Array(PreludeFile)),
  sections: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      title: Schema.String,
      body: Schema.String,
      subsection: Schema.optional(Schema.Boolean),
      note: Schema.optional(Schema.String),
      callout: Schema.optional(Callout),
      table: Schema.optional(ReferenceTable),
      list: Schema.optional(Schema.Array(Schema.String)),
      demo: Schema.optional(Schema.Literal("route")),
      code: Schema.optional(Schema.String),
      file: Schema.optional(Schema.String),
      /** Whether `scripts/check-docs-snippets.mjs` compiles `code`. A whole TypeScript
       * file (`file` is a path like `src/app.ts`) compiles by default; an excerpt
       * (`src/app.ts · append`) does not unless it says `compile`. */
      check: Schema.optional(Schema.Literals(["compile", "skip"])),
    }),
  ),
})

export type Article = typeof Article.Type
