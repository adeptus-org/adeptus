import { Schema } from "effect"

export const Policy = Schema.Literals([
  "public",
  "private",
  "no-cache",
  "no-store",
  "s-maxage",
  "must-revalidate",
  "proxy-revalidate",
  "stale-while-revalidate",
  "stale-if-error",
  "immutable",
  "vary",
  "modified",
  "expires",
  "heuristic",
  "must-understand",
])
export type Policy = typeof Policy.Type

/** Shared by the policy picker and the origin so the two cannot drift. */
export const policies = {
  public: {
    label: "Public",
    control: "public, max-age=20, no-transform",
    hint: "Consulta dos veces. Durante 20 s la misma respuesta puede atender nuevas lecturas, incluso si publicas otra versión.",
  },
  private: {
    label: "Private",
    control: "private, max-age=20",
    hint: "Compara dos lecturas en cada destino. El navegador puede reutilizar la muestra durante 20 s. El proxy debe volver al origen.",
  },
  "no-cache": {
    label: "No-cache",
    control: "no-cache",
    hint: "Repite la consulta para validar el ETag. Si el origen devuelve 304, la caché entrega el cuerpo guardado con estado 200.",
  },
  "no-store": {
    label: "No-store",
    control: "no-store",
    hint: "Cada lectura requiere una nueva respuesta. El origen tampoco envía validadores para esta muestra.",
  },
  "s-maxage": {
    label: "S-maxage",
    control: "public, max-age=0, s-maxage=30",
    hint: "El navegador revalida enseguida. El proxy puede servir su copia durante 30 s. Publica un cambio y compara las versiones.",
  },
  "must-revalidate": {
    label: "Must-revalidate",
    control: "max-age=0, must-revalidate",
    hint: "La muestra vence de inmediato. Simula un fallo y vuelve a consultar para comprobar si la caché exige una validación.",
  },
  "proxy-revalidate": {
    label: "Proxy-revalidate",
    control: "public, max-age=0, proxy-revalidate",
    hint: "La obligación de validar una copia vencida se aplica al proxy. Prueba el fallo en cada destino.",
  },
  "stale-while-revalidate": {
    label: "Stale-while-revalidate",
    control: "public, max-age=1, stale-while-revalidate=30",
    hint: "Consulta, publica un cambio y espera 2 s. El proxy entrega la copia anterior mientras actualiza la siguiente. El soporte del navegador varía.",
  },
  "stale-if-error": {
    label: "Stale-if-error",
    control: "public, max-age=1, stale-if-error=30",
    hint: "Consulta, espera 2 s y activa el fallo. Si el origen devuelve 503, el proxy puede reutilizar la muestra durante 30 s más.",
  },
  immutable: {
    label: "Immutable",
    control: "public, max-age=60, immutable",
    hint: "Esta URL fija la captura inicial v1. Una publicación cambia los demás recursos y conserva esta imagen de referencia.",
  },
  vary: {
    label: "Vary",
    control: "public, max-age=30",
    hint: "Alterna ES y EN. La misma URL mantiene dos representaciones independientes según el encabezado Accept-Language.",
  },
  modified: {
    label: "Last-Modified",
    control: "no-cache",
    hint: "Esta lectura usa solo la fecha como validador. Prueba dos lecturas y publica una nueva versión para observar el cambio.",
  },
  expires: {
    label: "Expires",
    control: "",
    hint: "El origen fija una fecha de vencimiento a 15 s. Prueba una lectura antes y otra después de esa fecha.",
  },
  heuristic: {
    label: "Heurística",
    control: "",
    hint: "La muestra inicial tiene dos minutos de antigüedad y carece de vencimiento explícito. El proxy deriva 12 s de frescura. Cada navegador decide su propio plazo.",
  },
  "must-understand": {
    label: "Must-understand",
    control: "must-understand, no-store",
    hint: "Solo una caché que entienda las reglas del estado HTTP puede ignorar no-store. El proxy de este laboratorio conserva la restricción.",
  },
} satisfies Record<Policy, { label: string; control: string; hint: string }>

export const Language = Schema.Literals(["es", "en"])
export const Target = Schema.Literals(["browser", "proxy"])
export const Mode = Schema.Literals(["default", "no-cache", "no-store", "reload", "force-cache", "only-if-cached"])
export const ProxyMode = Schema.Literals([
  "default",
  "min-fresh=30",
  "max-age=0",
  "max-stale=60",
  "no-cache",
  "no-store",
  "only-if-cached",
])
export const Operation = Schema.Literals(["publish", "fail", "recover"])
export const Id = Schema.String.check(Schema.isUUID())
export const Sample = Schema.Struct({
  version: Schema.Int,
  station: Schema.String,
  signal: Schema.Int,
})
export type Sample = typeof Sample.Type

// The attempt token travels only in request headers, never in URLs, Vary,
// stored representations or the model. A receipt is scoped to its experiment.
export const attemptHeader = "x-orbit-attempt"
export const issuedHeader = "x-orbit-issued"
export const Receipt = Schema.Struct({
  read: Schema.Natural,
  target: Target,
  policy: Policy,
  language: Language,
  status: Schema.Literals([200, 304, 503]),
  tag: Schema.String,
  modified: Schema.String,
})
export type Receipt = typeof Receipt.Type
export const Report = Schema.Struct({
  id: Id,
  version: Schema.Int,
  failed: Schema.Boolean,
  reads: Schema.Natural,
  receipt: Schema.NullOr(Receipt),
})
export type Report = typeof Report.Type

export const prefix = "/lab-api/cache"
