// The plugin's options are typed by output: a combination it cannot build does not compile.
import { adeptus, startSsr } from "../../src/vite"

adeptus()
adeptus({ devtools: { queries: true } })
// @ts-expect-error The bridge and MCP endpoint are local-only.
adeptus({ devtools: { remoteBridge: true } })
adeptus({ adapter: "cloudflare", devtools: true, scriptNonce: false })
adeptus({ output: "static", prerender: ["/"], hydrate: false, sitemap: { origin: "https://trails.test" } })
adeptus({ output: "spa", devtools: true, spaDev: true })

// @ts-expect-error A static site has no Worker.
adeptus({ output: "static", adapter: "cloudflare" })
// @ts-expect-error Only a static site is prerendered.
adeptus({ prerender: ["/"] })
// @ts-expect-error Only a static site has a sitemap.
adeptus({ output: "spa", sitemap: { origin: "https://trails.test" } })
// @ts-expect-error A server always hydrates its pages.
adeptus({ hydrate: false })
// @ts-expect-error A static site's documents carry no request nonce.
adeptus({ output: "static", scriptNonce: true })

// `startSsr` listens on every interface unless given the host its clients dial.
export const servers = () => [
  startSsr({ root: "/app", port: 0 }),
  startSsr({ root: "/app", port: 0, host: "127.0.0.1" }),
  // @ts-expect-error A host is an address, not a port.
  startSsr({ root: "/app", port: 0, host: 5173 }),
]
