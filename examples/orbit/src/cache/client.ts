import { Effect, Match, Option, Schema } from "effect"
import type { Page } from "effect-router/web"
import { Language, Mode, Operation, Policy, ProxyMode, Report, Sample, Target, prefix } from "./catalog"

const Settings = Schema.Struct({ policy: Policy, mode: Mode, directive: ProxyMode, target: Target, language: Language })
export type Settings = typeof Settings.Type
const Action = Schema.Literals(["once", "twice", ...Operation.literals])
type Action = typeof Action.Type

class ProbeError extends Schema.TaggedError<ProbeError>()("ProbeError", { message: Schema.String }) {}

const request = (url: string, options: RequestInit) =>
  Effect.tryPromise({
    try: (signal) => fetch(url, { ...options, signal, mode: "same-origin" }),
    catch: () =>
      new ProbeError({
        message:
          options.cache === "only-if-cached"
            ? "Sin copia disponible o modo incompatible con este navegador."
            : "Falló la conexión con el laboratorio.",
      }),
  })

const read = <A>(response: Response, schema: Schema.Codec<A>) =>
  Effect.tryPromise((signal) =>
    response.json().then((body: unknown) => {
      signal.throwIfAborted()
      return body
    }),
  ).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(schema)),
    Effect.mapError(() => new ProbeError({ message: "El laboratorio devolvió una respuesta inesperada." })),
  )

const control = Effect.fn("Orbit.cache.control")(function* (path: string, method: "POST" | "GET") {
  const response = yield* request(prefix + path, { method, cache: "no-store" })
  if (!response.ok) return yield* new ProbeError({ message: "La sesión expiró. Reinicia la prueba para crear otra." })
  return yield* read(response, Report)
})

const trace = Effect.fn("Orbit.cache.read")(function* (before: Report, settings: Settings) {
  const { target, policy, mode, language, directive } = settings
  const url = `${prefix}/${before.id}/${target}/${policy}`
  const start = performance.now()
  const response = yield* request(url, {
    cache: target === "browser" ? mode : "default",
    headers: {
      "accept-language": language,
      ...(target === "proxy" && directive !== "default" ? { "cache-control": directive } : {}),
    },
  })
  const body = response.status === 200 ? yield* read(response, Sample) : null
  const duration = performance.now() - start
  // Observe the origin separately. Browsers may expose HTTP 200 for a 304 or
  // return a stale body while a later background validation hits the server.
  if (target === "browser" && policy === "stale-while-revalidate") yield* Effect.sleep("120 millis")
  const report = yield* control("/" + before.id, "GET")
  const origin = report.reads > before.reads && report.last?.policy === policy ? report.last : null
  const outcome =
    response.headers.get("x-orbit-proxy") ??
    Match.value(origin?.status).pipe(
      Match.when(304, () => "Revalidada"),
      Match.when(503, () => (response.status === 200 ? "Copia anterior" : "Fallo")),
      Match.when(200, () =>
        body && body.version !== report.version && policy !== "immutable" ? "Copia anterior" : "Red",
      ),
      Match.orElse(() => (response.ok ? "Sin lectura" : "Sin respuesta")),
    )
  const headers = Array.from(response.headers.entries()).filter(([name]) =>
    [
      "age",
      "cache-control",
      "etag",
      "last-modified",
      "expires",
      "vary",
      "x-orbit-proxy",
      "x-orbit-policy",
      "x-orbit-request",
    ].includes(name),
  )
  return {
    report,
    item: { ...settings, body, url, headers, origin, outcome, status: response.status, duration },
  }
})

type Observation = Effect.Success<ReturnType<typeof trace>>["item"] & { readonly number: number }
export interface Model extends Settings {
  readonly report: Report | null
  readonly busy: boolean
  readonly error: string
  readonly history: ReadonlyArray<Observation>
  readonly focus: number
}

export const initial = (): Model => ({
  policy: "no-cache",
  mode: "default",
  directive: "default",
  target: "browser",
  language: "es",
  report: null,
  busy: false,
  error: "",
  history: [],
  focus: 0,
})

export const run = (state: Page.LocalState<Model>, action: Action) =>
  Effect.gen(function* () {
    const model = state.value
    yield* state.update((current) => ({ ...current, busy: true, error: "" }))
    const start = yield* Option.match(Option.fromNullishOr(model.report), {
      onNone: () => control("", "POST"),
      onSome: (report) => Effect.succeed(report),
    })
    if (Schema.is(Operation)(action)) {
      const report = yield* control(`/${start.id}/${action}`, "POST")
      return yield* state.update((current) => ({ ...current, report }))
    }
    let before = start
    for (let index = 0; index < (action === "once" ? 1 : 2); index++) {
      const { report, item } = yield* trace(before, model)
      yield* state.update((current) => {
        const number = (current.history[0]?.number ?? 0) + 1
        return { ...current, report, history: [{ ...item, number }, ...current.history].slice(0, 30), focus: number }
      })
      before = report
    }
  }).pipe(
    Effect.catchTag("ProbeError", (error) => state.update((current) => ({ ...current, error: error.message }))),
    Effect.ensuring(state.update((current) => ({ ...current, busy: false }))),
  )
