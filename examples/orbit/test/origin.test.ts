import { Clock, Duration, Effect, Schema } from "effect"
import { HttpRouter } from "effect/http"
import { expect, it } from "vite-plus/test"
import { delays, spectrumPolicy } from "../src/timing/delays"
import { TraceReport } from "../src/timing/model"
import { createTraces, measure, silent } from "../src/timing/server"

const template = "<html><head></head><body></body></html>"
const documentRequest = new Request("http://orbit.test/streaming?mode=reverse&run=97")

const lab = () => {
  const traces = createTraces()
  const router = HttpRouter.toWebHandler(traces.route, { disableLogger: true })
  const get = (id: string) => router.handler(new Request("http://orbit.test/lab-api/trace/" + id))
  const open = Effect.map(traces.document(documentRequest, template), ({ template, layer }) => ({
    id: Schema.decodeUnknownSync(Schema.String.check(Schema.isUUID()))(
      template.match(/name="orbit-trace" content="([^"]+)"/)?.[1],
    ),
    layer,
  }))
  return { open, get, dispose: router.dispose, document: traces.document }
}

it("isolates simultaneous SSR documents and excludes follow-up GETs, values and error contents", async ({
  onTestFinished,
}) => {
  const { open, get, dispose, document } = lab()
  onTestFinished(dispose)
  const monitor = await Effect.runPromise(document(new Request("http://orbit.test/"), template))
  expect(monitor.template).toBe(template)
  const [a, b] = await Promise.all([Effect.runPromise(open), Effect.runPromise(open)])
  expect(a.id).not.toBe(b.id)
  await Effect.runPromise(
    Effect.all(
      [
        Effect.succeed("sensitive value").pipe(measure("spectrum"), Effect.provide(a.layer)),
        Effect.fail("sensitive error").pipe(measure("thermal"), Effect.provide(b.layer), Effect.ignore),
        Effect.succeed("client read").pipe(measure("attitude"), Effect.provide(silent)),
      ],
      { concurrency: "unbounded" },
    ),
  )
  for (const [doc, sensor, outcome] of [
    [a, "spectrum", "success"],
    [b, "thermal", "failure"],
  ] as const) {
    const response = await get(doc.id)
    expect(response.status).toBe(200)
    expect(response.headers.get("cache-control")).toBe("private, no-store")
    const json: unknown = await response.json()
    const report = Schema.decodeUnknownSync(TraceReport)(json)
    expect(json).toEqual({ reads: [{ sensor, start: expect.any(Number), end: expect.any(Number), outcome }] })
    expect(report.reads[0].end).toBeGreaterThanOrEqual(report.reads[0].start)
  }
  expect((await get("not-an-id")).status).toBe(404)
  expect((await get(crypto.randomUUID())).status).toBe(404)
})

it("expires old measurements and bounds the number of retained documents", async ({ onTestFinished }) => {
  const { open, get, dispose } = lab()
  onTestFinished(dispose)
  const old = await Effect.runPromise(
    Clock.clockWith((clock) =>
      Effect.provideService(open, Clock.Clock, {
        currentTimeMillis: clock.currentTimeMillis,
        currentTimeMillisUnsafe: () => clock.currentTimeMillisUnsafe(),
        currentTimeNanos: clock.currentTimeNanos,
        currentTimeNanosUnsafe: () => clock.currentTimeNanosUnsafe(),
        sleep: (duration) => clock.sleep(duration),
        monotonicTimeNanosUnsafe: () => clock.monotonicTimeNanosUnsafe() - Duration.toNanosUnsafe("121 seconds"),
        monotonicTimeNanos: Effect.map(clock.monotonicTimeNanos, (now) => now - Duration.toNanosUnsafe("121 seconds")),
      }),
    ),
  )
  expect((await get(old.id)).status).toBe(404)

  const entries = await Effect.runPromise(Effect.all(Array.from({ length: 129 }, () => open)))
  expect((await get(entries[0].id)).status).toBe(404)
  expect((await get(entries[1].id)).status).toBe(200)
  expect((await get(entries[128].id)).status).toBe(200)
})

it("keeps sensor delays fixed while varying Spectrum delivery and freshness and makes jitter repeatable", () => {
  const profile = [1650, 940, 260]
  for (const mode of ["reverse", "cacheable", "zero", "client", "once"] as const)
    expect(delays(mode, "1")).toEqual(profile)
  for (const mode of ["reverse", "once", "client"] as const) expect(spectrumPolicy(mode)).toBe("no-store")
  expect(spectrumPolicy("zero")).toBe("private, max-age=0, must-revalidate")
  expect(spectrumPolicy("cacheable")).toBe("private, max-age=8, must-revalidate")
  expect(delays("random", "7")).toEqual(delays("random", "7"))
  expect(delays("random", "7")).not.toEqual(delays("random", "8"))
})
