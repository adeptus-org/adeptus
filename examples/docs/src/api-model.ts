import { Schema } from "effect"

/** One export of a package entry point, as `scripts/api-docs.mjs` reads it from the
 * package's type declarations: its declaration, documentation and docgen tags, and
 * the members of a namespace. Empty fields are left out of the JSON. */
export interface ApiSymbol {
  readonly name: string
  readonly kind: string
  readonly path: string
  readonly declaration?: string
  readonly summary?: string
  readonly doc?: string
  readonly since?: string
  readonly category?: string
  readonly deprecated?: string
  readonly examples?: ReadonlyArray<string>
  readonly internal?: boolean
  readonly members?: ReadonlyArray<ApiSymbol>
}

export const ApiSymbol: Schema.Codec<ApiSymbol> = Schema.Struct({
  name: Schema.String,
  kind: Schema.String,
  path: Schema.String,
  declaration: Schema.optionalKey(Schema.String),
  summary: Schema.optionalKey(Schema.String),
  doc: Schema.optionalKey(Schema.String),
  since: Schema.optionalKey(Schema.String),
  category: Schema.optionalKey(Schema.String),
  deprecated: Schema.optionalKey(Schema.String),
  examples: Schema.optionalKey(Schema.Array(Schema.String)),
  internal: Schema.optionalKey(Schema.Boolean),
  members: Schema.optionalKey(Schema.Array(Schema.suspend((): Schema.Codec<ApiSymbol> => ApiSymbol))),
})

/** One entry point: `@adeptus/core/web` is package `core`, module `web`. */
export const ApiModule = Schema.Struct({
  pkg: Schema.String,
  module: Schema.String,
  specifier: Schema.String,
  summary: Schema.String,
  doc: Schema.String,
  symbols: Schema.Array(ApiSymbol),
})
export type ApiModule = typeof ApiModule.Type

/** What the reference's index and search know of each module. */
export const ApiModuleSummary = Schema.Struct({
  pkg: Schema.String,
  module: Schema.String,
  specifier: Schema.String,
  summary: Schema.String,
  symbols: Schema.Number,
})
export type ApiModuleSummary = typeof ApiModuleSummary.Type

export const ApiIndex = Schema.Array(ApiModuleSummary)
export type ApiIndex = typeof ApiIndex.Type

export const packageNames: Readonly<Record<string, string>> = {
  core: "@adeptus/core",
  ui: "@adeptus/ui",
  devtools: "@adeptus/devtools",
}

/** The title of a module's page: its import specifier, or what it catalogues. */
export const moduleTitle = (module: Pick<ApiModuleSummary, "module" | "specifier">) =>
  module.module === "journal-events" ? "Journal events" : module.specifier
