import { spawn } from "node:child_process"
import { once } from "node:events"
import { fileURLToPath } from "node:url"
import { startSsr } from "@adeptus/core/vite"

const root = fileURLToPath(new URL("../../", import.meta.url))

/** The built Node server, `node dist/server/start.mjs`, on an available port. */
async function startBuilt() {
  const child = spawn(process.execPath, ["dist/server/start.mjs"], {
    cwd: root,
    env: { ...process.env, HOST: "127.0.0.1", PORT: "0" },
    stdio: ["ignore", "pipe", "inherit"],
  })
  child.stdout.setEncoding("utf8")
  let printed = ""
  const listening = new Promise((resolve, reject) => {
    child.once("exit", (code) => reject(new Error("The Supply server exited with code " + code)))
    child.stdout.on("data", (chunk) => {
      printed += chunk
      const url = printed.match(/listening on port \d+: (\S+)/)?.[1]
      if (url) resolve(new URL(url).origin)
    })
  })
  const origin = await listening
  return {
    origin,
    async close() {
      if (child.exitCode !== null) return
      const exited = once(child, "exit")
      child.kill("SIGTERM")
      await exited
    },
  }
}

/** The shop on the standard hosts: the built server, or the source through Vite. */
export async function startSupply({ production = false } = {}) {
  if (production) return startBuilt()
  // The product images belong to the entry, as in `vp dev`, before Vite's public files.
  const server = await startSsr({ root, port: 0, host: "127.0.0.1", apiPrefixes: ["/api", "/_data", "/art"] })
  return { origin: "http://127.0.0.1:" + server.port, close: server.close }
}
