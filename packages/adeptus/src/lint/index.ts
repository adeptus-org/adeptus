import { rules } from "./rules"

/** The plugin as `lint.jsPlugins` loads it. Its rules are Oxlint's to type: an application
 * without Vite+ can still compile this entry. */
interface AppLint {
  readonly meta: { readonly name: "adeptus-app" }
  readonly rules: Readonly<Record<string, object>>
}

/**
 * Every rule of `@adeptus/core/lint` as an error, for `rules` of `lint.overrides`. An update of
 * the framework can add rules to it.
 *
 * @example
 *   import { recommended } from "@adeptus/core/lint"
 *   import { defineConfig } from "vite-plus"
 *
 *   export default defineConfig({
 *     lint: {
 *       jsPlugins: ["@adeptus/core/lint"],
 *       overrides: [{ files: ["src/**"], rules: recommended }],
 *     },
 *   })
 *
 * @since 0.8.0
 * @category Lint
 */
export const recommended = {
  "adeptus-app/no-built-href": "error",
  "adeptus-app/no-browser-navigation": "error",
  "adeptus-app/no-fetch-in-view": "error",
  "adeptus-app/no-browser-in-loader": "error",
  "adeptus-app/no-run-in-view": "error",
  "adeptus-app/no-module-state": "error",
  "adeptus-app/no-tag-chain": "error",
  "adeptus-app/no-random-id": "error",
  "adeptus-app/data-before-view": "error",
} as const satisfies Record<`adeptus-app/${keyof typeof rules}`, "error">

/**
 * The lint rules that keep an application on the framework's practices: typed links, reads in
 * loaders, state in services and Effects the framework runs. Name this module in
 * `lint.jsPlugins` of `vite.config.ts` and turn the rules on with {@link recommended}.
 *
 * @since 0.8.0
 * @category Lint
 */
const plugin: AppLint = { meta: { name: "adeptus-app" }, rules }

export default plugin
