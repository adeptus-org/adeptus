import { apiOrigin, wireResponse } from "../../test/support/coinbase.ts"

export async function fixtures(page, override = () => undefined) {
  const calls = []
  await page.route(apiOrigin + "/**", async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    calls.push(url.pathname)
    const response = await override(url)
    await route.fulfill({
      json: wireResponse(url),
      headers: { "cache-control": "public, max-age=120", "access-control-allow-origin": "*" },
      ...response,
    })
  })
  return calls
}
