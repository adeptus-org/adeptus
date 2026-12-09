import { matchesEtag } from "./etag"
export type ActivityStats = { full: number; notModified: number }

/** The feed changes every five seconds and supports conditional requests. */
export async function activityApi(request: Request, served: ActivityStats): Promise<Response> {
  if (new URL(request.url).pathname === "/api/stats") {
    return Response.json(served, { headers: { "cache-control": "no-store" } })
  }
  const bucket = Math.floor(Date.now() / 5000)
  const etag = `"activity-${bucket}"`
  const headers = { "cache-control": "max-age=3, stale-while-revalidate=20", etag }
  await new Promise<void>(done => setTimeout(done, 600))
  if (matchesEtag(request.headers.get("if-none-match"), etag)) {
    served.notModified++
    return new Response(null, { status: 304, headers })
  }
  served.full++
  const at = new Date(bucket * 5000)
  const when = at.toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit", second: "2-digit" })
  return Response.json({
    generatedAt: when,
    items: [
      { when: `Hoy, ${when}`, what: "Órbita: nueva versión del cartel principal" },
      { when: "Ayer, 18:05", what: "Atlas: pruebas de color del tercer recorrido" },
      { when: "Martes", what: "Prisma: sesión de fotos con fondos translúcidos" },
    ],
  }, { headers })
}
