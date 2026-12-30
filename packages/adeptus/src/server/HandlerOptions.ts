import type { Duration, Layer, Option } from "effect"
import type { Cache } from "../core/cache/CachePort"
import type { Loads } from "../core/loads/Loads"
import type { AnyRoute } from "../core/route/Route"
import type { RouterState } from "../core/router/screen/State"
import type { ConfigInput } from "../screen/PublicConfig"
import type { Binding } from "./Actions"
import type { TrailingSlash } from "./TrailingSlash"

/** The HTTP response settings of a handler. The document it writes in is the
 * `DocumentShell` the server provides.
 *
 * @since 0.1.0
 * @category Server
 */
export interface HandlerOptions<Routes extends AnyRoute, CacheError = never, CacheNeeds = Loads, ActionNeeds = never> {
  /** Report route IDs that defer the first screen to the browser because a public loader contract is missing. */
  readonly onClientOnly?: (routes: ReadonlyArray<string>) => void
  /** Response headers. Personalized documents are private and uncached by default.
   * A custom Content-Security-Policy can use the same nonce as the document. */
  readonly headers?: (request: Request, nonce?: string) => HeadersInit
  /** Generate a fresh cryptographically random nonce per document, or use one supplied
   * by trusted server middleware. The default policy is script-src 'nonce-…'.
   * Mark trusted entries in the app's HTML with nonce="__ROUTER_NONCE__". */
  readonly scriptNonce?: boolean | ((request: Request) => string)
  /** The HTTP status of a screen the server loaded (one of routes that read a query),
   * typed by the routes (a failure's own error), or none for the default: 200,
   * Failed 500. An address no route has is 404, one that does not decode 400, and
   * one whose data the server does not load 200, before anything loads. A view that
   * throws while the server draws it answers 500 whatever this says. */
  readonly status?: (state: RouterState<Routes>) => Option.Option<number>
  /** How long, from the first screen, the response waits for its late entries (60
   * seconds by default). One still loading then is not sent: the document ends, and
   * the client loads it. Twice this, the request's scope (its `requestLayer`
   * included) is closed even if nobody reads or cancels the body. */
  readonly streamTimeout?: Duration.Input
  /** How long a document waits for its first screen: its guards, request services
   * and blocking loaders (30 seconds by default). Past it the request answers 504 and
   * everything it started is interrupted and released. Forms and queries have none. */
  readonly firstScreenTimeout?: Duration.Input
  /** Optional server action bindings (`ServerActions.bind`) dispatched automatically on
   * non-GET/HEAD requests using the same `requestLayer` as document renders. */
  readonly actions?: ReadonlyArray<Binding<ActionNeeds>>
  /** The largest form submission an action reads, in bytes (1 MiB by default). A
   * declared or streamed body over it is answered with 413 before it is parsed.
   * Raise it for forms that upload files. */
  readonly maxFormBytes?: number
  /** Whether a document's address ends in a slash: `"never"` or `"always"` answer the
   * other spelling with a 308 to this one; `"ignore"` (the default) serves both. */
  readonly trailingSlash?: TrailingSlash
  /** Typed public configuration shipped inside the SSR payload (`PublicConfig.Service`),
   * either static or derived per `Request`. Decoded on the client with the same `Schema`. */
  readonly config?: ConfigInput | ((request: Request) => ConfigInput)
  /** The cache each request reads through: built anew for every request, over the
   * loads in flight the handler adds (`Loads`, which a cache may need). One that keeps
   * nothing by default; `Cache.memory` of `@adeptus/core/cache` keeps what one request
   * reads for the rest of it. One that fails to be built answers the request with a
   * 500; what else it needs, the handler needs. */
  readonly cache?: Layer.Layer<Cache, CacheError, CacheNeeds>
  /** The MemoMap of the application's services (a `ManagedRuntime`'s `memoMap`). Each
   * request builds its `requestLayer` in a child of it: a Layer the application already
   * built is reused, not built again, and what the request builds is released with it.
   * `createServerEntry` passes the one of its `appLayer`. */
  readonly appMemoMap?: Layer.MemoMap
  /** Include server event timing, routes and outcomes in the devtools timeline.
   * Loader values, errors, stack traces and private keys stay out of the journal sent to the browser. */
  readonly includeJournal?: boolean
  /** Answer a form that asks (`x-adeptus-action-timing: 1`) with the timings of its
   * stages, read from their spans. For a development server that lets only its own
   * loopback requests ask: the plugin's generated entry sets it with `devtools.actions`. */
  readonly actionTimings?: boolean
  /** Report query stages only on a private dev host that filters timing requests. */
  readonly queryTimings?: boolean
}
