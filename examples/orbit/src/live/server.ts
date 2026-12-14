import type { Server } from "node:http"
import type { Http2SecureServer } from "node:http2"
import type { Plugin, PreviewServer, ViteDevServer } from "vite"
import { operations } from "./operations"

/** The operations notebook's WebSocket upgrades: a socket is not a request a server
 * entry answers. Upgrade requests for other paths, including the Vite and DevTools
 * channels, pass through. The telemetry feed is a route of the server entry. */
export const attachOrbitLive = (server: Server | Http2SecureServer) => {
  const ws = operations()
  const close = () => {
    server.off("upgrade", ws.upgrade)
    server.off("close", close)
    ws.close()
  }
  server.on("upgrade", ws.upgrade)
  server.once("close", close)
  return { close }
}

export const orbitLivePlugin = (): Plugin => {
  let live: ReturnType<typeof attachOrbitLive> | undefined
  const install = (server: ViteDevServer | PreviewServer) => {
    if (server.httpServer) live = attachOrbitLive(server.httpServer)
  }
  return {
    name: "orbit-live",
    configureServer: install,
    configurePreviewServer: install,
    closeServer: () => live?.close(),
    closePreviewServer: () => live?.close(),
  }
}
