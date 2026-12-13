import type { Server } from "node:http"
import type { Http2SecureServer } from "node:http2"
import type { Plugin, PreviewServer, ViteDevServer } from "vite"
import { telemetryFeed } from "./feed"
import { operations } from "./operations"

/** Call handle before SSR middleware and close before the host server. Upgrade
 * requests for other paths, including the Vite and DevTools channels, pass through. */
export const attachOrbitLive = (server: Server | Http2SecureServer) => {
  const sse = telemetryFeed()
  const ws = operations()
  const close = () => {
    server.off("upgrade", ws.upgrade)
    server.off("close", close)
    sse.close()
    ws.close()
  }
  server.on("upgrade", ws.upgrade)
  server.once("close", close)
  return { handle: sse.handle, close }
}

export const orbitLivePlugin = (): Plugin => {
  let live: ReturnType<typeof attachOrbitLive> | undefined
  const install = (server: ViteDevServer | PreviewServer) => {
    if (!server.httpServer) return
    const hub = attachOrbitLive(server.httpServer)
    live = hub
    server.middlewares.use((req, res, next) => {
      if (!hub.handle(req, res)) next()
    })
  }
  return {
    name: "orbit-live",
    configureServer: install,
    configurePreviewServer: install,
    closeServer: () => live?.close(),
    closePreviewServer: () => live?.close(),
  }
}
