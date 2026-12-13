import { Boolean as Bool, Effect, Match, Option, Schema } from "effect"
import { Http } from "@adeptus/devtools"
import { cacheLab } from "../routes"
import { evidence } from "./evidence"
import type { Page } from "@adeptus/core/web"
import { Language, Mode, Operation, Policy, ProxyMode, Report, Sample, Target, attemptHeader, prefix } from "./catalog"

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

const control = Effect.fn("Orbit.cache.control")(function* (path: string, options: RequestInit) {
  const response = yield* request(prefix + path, { ...options, cache: "no-store" })
  return yield* Bool.match(response.ok, {
    onTrue: () => read(response, Report),
    onFalse: () => Effect.fail(new ProbeError({ message: "La sesión expiró. Reinicia la prueba para crear otra." })),
  })
})

const trace = Effect.fn("Orbit.cache.read")(function* (before: Report, settings: Settings) {
  const { target, policy, mode, language, directive } = settings
  const url = `${prefix}/${before.id}/${target}/${policy}`
  const attempt = { [attemptHeader]: crypto.randomUUID() }
  const start = performance.now()
  const response = yield* request(url, {
    cache: Bool.match(target === "browser", { onTrue: () => mode, onFalse: () => "default" }),
    headers: {
      ...attempt,
      "accept-language": language,
      ...(target === "proxy" && directive !== "default" && { "cache-control": directive }),
    },
  })
  const body = yield* Bool.match(response.status === 200, {
    onTrue: () => read(response, Sample),
    onFalse: () => Effect.succeed(null),
  })
  const duration = performance.now() - start
  // Observe the origin separately. Browsers may expose HTTP 200 for a 304 or
  // return a stale body while a later background validation hits the server.
  yield* Effect.when(
    Effect.sleep("120 millis"),
    Effect.succeed(target === "browser" && policy === "stale-while-revalidate"),
  )
  const observed = yield* Effect.option(control("/" + before.id, { method: "GET", headers: attempt }))
  const report = Option.getOrElse(
    Option.filter(observed, (report) => report.id === before.id),
    () => ({
      ...before,
      receipt: null,
    }),
  )
  const { origin, representation } = evidence(settings, before, report, response)
  const observation =
    import.meta.env.DEV &&
    Http.record({
      route: cacheLab.id,
      cacheLayer: target,
      fetchStatus: response.status,
      originStatus: origin?.status ?? null,
      representation,
    })
  yield* observation || Effect.void
  const outcome =
    response.headers.get("x-orbit-proxy") ??
    Match.value(representation).pipe(
      Match.when(
        () => !response.ok,
        () => "Fallo",
      ),
      Match.when(
        () => origin?.status === 304,
        () => "Revalidada",
      ),
      Match.when("reused", () => "Reutilizada"),
      Match.when("new", () => "Nueva"),
      Match.when("unobserved", () => "Sin evidencia"),
      Match.exhaustive,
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
    item: {
      target,
      policy,
      mode,
      language,
      directive,
      body,
      url,
      headers,
      origin,
      representation,
      outcome,
      status: response.status,
      duration,
    },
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
      onNone: () => control("", { method: "POST" }),
      onSome: (report) => Effect.succeed(report),
    })
    if (Schema.is(Operation)(action)) {
      const report = yield* control(`/${start.id}/${action}`, { method: "POST" })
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
