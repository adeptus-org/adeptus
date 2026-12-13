import { fileURLToPath } from "node:url"
import { startSsr as serve } from "@adeptus/core/vite"

const root = fileURLToPath(new URL(".", import.meta.url))
export const startSsr = (port) => serve({ root, port })

if (import.meta.main) {
  const server = await startSsr(Number(process.env.PORT ?? 5174))
  console.log(`http://localhost:${server.port}/`)
}
