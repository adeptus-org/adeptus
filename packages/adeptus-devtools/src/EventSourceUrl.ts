import { Context, Effect } from "effect"

export const StreamId = Context.Reference<string | undefined>("adeptus/devtools/StreamId", {
  defaultValue: () => undefined,
})

/** Opt one root-relative EventSource URL into this tab's Vite chaos rules. Call once
 * per native EventSource. Without a browser bridge the path passes through unchanged.
 *
 * @since 0.6.1
 * @category DevTools
 */
export const eventSourceUrl = (path: string): Effect.Effect<string> =>
  Effect.map(StreamId, (id) => {
    if (!id || !/^\/(?![\\/])/.test(path) || /[\r\n\t#]/.test(path) || path.includes("__adeptus_sse")) return path
    // Keep the original query bytes, including repeated keys and escapes. Native retries reuse this URL.
    return `${path}${path.includes("?") ? "&" : "?"}__adeptus_sse=${id}.${crypto.randomUUID()}`
  })
