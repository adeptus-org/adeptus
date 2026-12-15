import { createServer } from "node:http"
import { once } from "node:events"
import { wireResponse } from "../test/support/coinbase.ts"

// The application server makes the REST calls. Keep their log independent of
// the browser and serve exactly the same controlled responses as the real API.
export async function startProvider() {
  let calls, override
  function fixtures(respond = () => undefined) {
    calls = []
    override = respond
    return calls
  }
  fixtures()
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://fixture.local")
    calls.push(url.pathname)
    try {
      const result = await override(url)
      res.writeHead(result?.status ?? 200, {
        "content-type": "application/json",
        "cache-control": "public, max-age=120",
      })
      res.end(JSON.stringify(result?.json ?? wireResponse(url)))
    } catch (error) {
      res.writeHead(500).end(String(error))
    }
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  return {
    origin: "http://127.0.0.1:" + server.address().port,
    fixtures,
    close() {
      const closed = new Promise((resolve) => server.close(resolve))
      server.closeAllConnections()
      return closed
    },
  }
}
