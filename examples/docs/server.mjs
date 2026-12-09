import { fileURLToPath } from "node:url"
import { startSsr } from "effect-router/vite"

const server = await startSsr({
  root: fileURLToPath(new URL(".", import.meta.url)),
  port: Number(process.env.PORT ?? 5178),
})
console.log(`Effect Router docs at http://localhost:${server.port}/`)
