import { Predicate, Schema } from "effect"
import type { ViteDevServer } from "vite"

/** What the plugin asks of `@adeptus/devtools/vite`: its bridge to attach to the dev server. */
const BridgeModule = /*#__PURE__*/ Schema.Struct({
  attachDevtoolsBridge: /*#__PURE__*/ Schema.declare<
    (server: ViteDevServer, options: { readonly headless?: { readonly token: string } | undefined }) => unknown
  >(
    (
      value,
    ): value is (
      server: ViteDevServer,
      options: { readonly headless?: { readonly token: string } | undefined },
    ) => unknown => Predicate.isFunction(value),
  ),
})
export type BridgeModule = typeof BridgeModule.Type

/** Validate the module a dynamic import gave, at the boundary of the Vite process. */
export const bridgeModule = /*#__PURE__*/ Schema.decodeUnknownSync(BridgeModule)

// Typed as any string: the devtools package is the app's own, optional, and built after this
// one, so neither tsc nor the bundler follows it.
const specifier: string = "@adeptus/devtools/vite"

/**
 * The devtools bridge, imported by Node in the Vite process that serves the app. Not
 * through the server environment's module runner: one that runs in another runtime
 * (workerd, with the Cloudflare plugin) cannot load it into this process.
 */
export const loadBridge = async (): Promise<BridgeModule> => bridgeModule(await import(specifier))
