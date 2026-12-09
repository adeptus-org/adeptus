import { fileURLToPath } from "node:url"
import { startSsr as serve } from "effect-router/vite"

const root = fileURLToPath(new URL(".", import.meta.url))
export const startSsr = (port) => serve({ root, port })

if (import.meta.main) {
  const server = await startSsr(Number(process.env.PORT ?? 5176))
  console.log(`http://localhost:${server.port}/public-demo/`)
}
