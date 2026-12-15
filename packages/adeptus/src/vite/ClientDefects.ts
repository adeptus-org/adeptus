import type { ErrorPayload } from "vite"
import { Option, Schema } from "effect"
import { ClientDefect, event } from "../web/DevDefects"

const decode = /*#__PURE__*/ Schema.decodeUnknownOption(ClientDefect)

/** What of Vite's dev server the listener uses. */
export interface DefectChannel {
  readonly ws: {
    readonly on: (
      event: string,
      listener: (data: unknown, client: { readonly send: (payload: ErrorPayload) => void }) => void,
    ) => void
  }
  readonly config: {
    readonly logger: { readonly error: (message: string, options?: { readonly timestamp?: boolean }) => void }
  }
}

/** Prints each loader defect a development client reports, and shows it in that
 * client's Vite error overlay (unless `server.hmr.overlay` is off). */
export const listenForClientDefects = (vite: DefectChannel) => {
  vite.ws.on(event, (data, client) => {
    const defect = decode(data)
    if (Option.isSome(defect)) {
      const { routeId, href, cause } = defect.value
      const message = `Adeptus could not load route ${routeId} at ${href} in the browser`
      vite.config.logger.error(`${message}\n${cause}`, { timestamp: true })
      client.send({ type: "error", err: { message, stack: cause, plugin: "adeptus", id: href } })
    }
  })
}
