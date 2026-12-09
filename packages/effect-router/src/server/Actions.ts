import { Cause, Effect, Option, Predicate, Schema } from "effect"
import type { Context, Scope } from "effect"
import { InvalidDeclaration, validationIssues } from "../core/errors"
import { actionMediaType } from "../core/FormAction"
import type { Definition } from "../core/FormAction"
import { CurrentTree, nodeOf, rootsOf, addressChain, contractOf, formContractOf, formFields, runGuards } from "../core/Route"
import type { ActionFields, AnyRoute, DecodedMatch, FormContract, GivesOf, GuardServicesOf, IntentOf, ParamsOf, RouteTree, SearchOf } from "../core/Route"
import { runRequest } from "./Request"
import type { Ports } from "../core/Store"
import { escapeAttribute, escapeText } from "../renderer/Html"

type Codec = Schema.Codec<unknown, unknown, never, never>
type Fields = Readonly<Record<string, string>>
interface GuardedAddress {
  readonly match: DecodedMatch
  readonly context: Context.Context<never>
  readonly formData: FormData
  readonly request: Request
}
interface Options<E> {
  /** HTTP status for a declared domain error. Defaults to 422. */
  readonly errorStatus?: (error: E) => number
  /** Destination of a successful native POST. Defaults to this form's URL. */
  readonly redirect?: string
  /** Only these public fields may be echoed on the editable validation page. */
  readonly fields?: ReadonlyArray<string>
}
const execute = Symbol("effect-router/server/dispatchForm")

type Submit<R> = (at: GuardedAddress, enhanced: boolean) => Effect.Effect<Response, never, R>

class Binding<R> {
  readonly #submit: Submit<R>
  readonly #validCodecs: boolean
  readonly contract: object
  static isBinding(value: unknown): boolean { return Predicate.isObject(value) && #submit in value }
  constructor(readonly route: AnyRoute, readonly intent: string, form: FormContract & { readonly [contractOf]: FormContract }, submit: Submit<R>) {
    this.#submit = submit
    this.contract = form[contractOf]
    this.#validCodecs = formContractOf(form) !== undefined
    Object.freeze(this)
  }
  matches(contract: object | undefined): boolean { return this.#validCodecs && this.contract === contract }
  [execute](at: GuardedAddress, enhanced: boolean) { return this.#submit(at, enhanced) }
}
export type { Binding }

// Only dispatch builds this value, from one decoded match after its own guards passed.
// The descriptor witnesses the types of both fields and the services guaranteed on this branch.
function ownedBy<Rt extends AnyRoute>(at: GuardedAddress, route: Rt): at is GuardedAddress & {
  readonly match: { readonly params: ParamsOf<Rt>; readonly search: SearchOf<Rt> }
  readonly context: Context.Context<GivesOf<Rt>>
} {
  return at.match.route.descriptor === route
}

const problem = (message: string, status: number) => new Response(message, {
  status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "private, no-store" },
})
const json = (tag: "Success" | "Failure", value: unknown, status: number) =>
  new Response(JSON.stringify({ _tag: tag, value }), {
    status, headers: { "content-type": actionMediaType, "cache-control": "private, no-store", vary: "Accept, Cookie" },
  })
function redirect(to: string, request: Request) {
  const url = new URL(to, request.url)
  if (url.origin !== new URL(request.url).origin) return problem("Invalid form redirect", 500)
  return new Response(null, { status: 303, headers: { location: (url.pathname.startsWith("//") ? url.href : url.pathname + url.search + url.hash), "cache-control": "private, no-store" } })
}

/** A retryable native form. Only app-declared fields are shown; error text never echoes submitted secrets. */
function invalid(request: Request, intent: string, values: Fields, names: ReadonlyArray<string>, issues: ReadonlyArray<PropertyKey>) {
  const url = new URL(request.url)
  const fields = names.map(name => {
    const invalid = issues.includes(name)
    return `<label>${escapeText(name)} <input name="${escapeAttribute(name)}" value="${escapeAttribute(Object.hasOwn(values, name) ? values[name]! : "")}"${invalid ? ' aria-invalid="true"' : ''}>${invalid ? ' <span>Invalid value.</span>' : ''}</label>`
  }).join("")
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Check the form</title><main><h1>Check the form</h1><p role="alert">The submitted values could not be saved.</p><form method="post" action="${escapeAttribute(url.href)}">${fields}<button name="intent" value="${escapeAttribute(intent)}">Submit</button></form></main></html>`
  return new Response(html, { status: 422, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store" } })
}

export const bind = <Rt extends AnyRoute, I extends Schema.Codec<unknown, ActionFields>, A extends Codec, E extends Codec, R>(
  route: Rt, intent: IntentOf<Rt>, definition: Definition<I, A, E>,
  run: (at: { readonly params: ParamsOf<Rt>; readonly search: SearchOf<Rt>; readonly request: Request;
    readonly formData: FormData; readonly input: I["Type"] }) => Effect.Effect<A["Type"], E["Type"], R>,
  options: Options<E["Type"]> = {},
): Binding<Exclude<R, GivesOf<Rt>>> => {
  const form = { [contractOf]: definition[contractOf], input: definition.input, success: definition.success, error: definition.error }
  return new Binding(route, intent, form,
    Effect.fnUntraced(function*(at: GuardedAddress, enhanced: boolean) {
      if (!ownedBy(at, route)) return problem("Form bound to a different route", 500)
      const values = formFields(at.formData)
      const input = yield* Effect.result(Schema.decodeUnknownEffect(form.input, { errors: "all" })(values))
      if (input._tag === "Failure") {
        if (enhanced) return problem("Invalid form fields", 422)
        const paths = validationIssues(input.failure.issue).flatMap(issue => issue.path.slice(0, 1))
        return invalid(at.request, intent, values, options.fields ?? [], paths)
      }
      const { match: { params, search }, request, formData } = at
      const context: Context.Context<GivesOf<Rt>> = at.context
      const result = yield* Effect.result(Effect.provide(run({ params, search, request, formData, input: input.success }), context))
      if (result._tag === "Failure") {
        const status = options.errorStatus?.(result.failure) ?? 422
        if (!Number.isInteger(status) || status < 400 || status > 599) return problem("Invalid action error status", 500)
        if (!enhanced) return status === 422 ? invalid(at.request, intent, values, options.fields ?? [], []) : problem("Form submission refused", status)
        const value = yield* Schema.encodeUnknownEffect(Schema.toCodecJson(form.error))(result.failure).pipe(Effect.orDie)
        return json("Failure", value, status)
      }
      if (!enhanced) return redirect(options.redirect ?? at.request.url, at.request)
      const value = yield* Schema.encodeUnknownEffect(Schema.toCodecJson(form.success))(result.success).pipe(Effect.orDie)
      return json("Success", value, 200)
    }))
}

/** Native forms carry Origin. A same-origin Fetch Metadata header or Referer also works for hosts that omit it. */
function sameOrigin(request: Request) {
  const url = new URL(request.url)
  const origin = request.headers.get("origin")
  const site = request.headers.get("sec-fetch-site")
  if (site === "cross-site" || (origin !== null && origin !== url.origin)) return false
  if (origin !== null || site === "same-origin") return true
  const referer = request.headers.get("referer")
  return referer !== null && URL.canParse(referer) && new URL(referer).origin === url.origin
}

/** Creates a dispatcher for this app's explicit server bindings, independent of its read-only HTML handler. */
export const handler = <Routes extends AnyRoute, Services, Reads, R>(tree: RouteTree<Routes, Services, Reads>, bindings: ReadonlyArray<Binding<R>>) => {
  const registered = new Map<AnyRoute, Map<string, Binding<R>>>()
  for (const binding of bindings) {
    if (!Binding.isBinding(binding)) throw new InvalidDeclaration({ api: "ServerActions.handler", reason: "not-a-binding", subject: String(Reflect.get(Object(binding), "intent")) })
    const mounted = nodeOf(tree, binding.route)
    if (!Option.isSome(mounted) || !binding.matches(mounted.value.actionsOf[binding.intent]?.[contractOf]))
      throw new InvalidDeclaration({ api: "ServerActions.handler", reason: "contract-mismatch", subject: binding.intent })
    const actions = registered.get(binding.route) ?? new Map<string, Binding<R>>()
    if (actions.has(binding.intent)) throw new InvalidDeclaration({ api: "ServerActions.handler", reason: "duplicate-binding", subject: binding.intent })
    actions.set(binding.intent, binding)
    registered.set(binding.route, actions)
  }
  const dispatch = Effect.fn("ServerActions.dispatch")(function*(request: Request) {
    if (request.method !== "POST") return new Response(null, { status: 405, headers: { allow: "POST" } })
    if (!sameOrigin(request)) return problem("Cross-origin submission refused", 403)
    const url = new URL(request.url)
    const chain = yield* addressChain(rootsOf(tree), url)
    if (Option.isNone(chain)) return problem("Unknown route", 404)
    const { layouts, page } = chain.value
    if (page._tag !== "Decoded") return problem("Invalid address", 400)
    const parsed = yield* Effect.result(Effect.tryPromise({ try: () => request.formData(), catch: () => "Invalid form data" }))
    if (parsed._tag === "Failure") return problem(parsed.failure, 400)
    const formData = parsed.success
    const intent = formData.get("intent")
    const branch = [...layouts, page]
    if (typeof intent !== "string") return problem("Missing action", 400)
    const at = branch.findLast(entry => Object.hasOwn(entry.route.actionsOf, intent))
    const binding = at && registered.get(at.route.descriptor)?.get(intent)
    if (!at || !binding) return problem("Unknown action", 404)
    const context = yield* Effect.context<GuardServicesOf<Routes> | R | Scope.Scope | Ports>()
    // A layout action inherits the same guards and services as its enhanced submission.
    const guarded = yield* runGuards(branch.slice(0, branch.indexOf(at) + 1), url, context)
    const enhanced = request.headers.get("accept")?.split(",").some(type => type.split(";")[0].trim() === actionMediaType) ?? false
    if (guarded._tag === "Redirect") return enhanced ? problem("Authorization required", 403) : redirect(guarded.href, request)
    if (guarded._tag === "Refused") return Option.isSome(Cause.findErrorOption(guarded.cause)) ? problem("Access denied", 403) : problem("Form submission failed", 500)
    return yield* binding[execute]({ match: at, context: guarded.context, formData, request }, enhanced)
  })
  return (request: Request) => runRequest(request, dispatch(request)).pipe(
    Effect.provideService(CurrentTree, Option.some(tree)),
    Effect.catchCause(cause => Cause.hasInterruptsOnly(cause) ? Effect.interrupt : Effect.as(Effect.logError("Form submission failed", cause), problem("Form submission failed", 500))),
  )
}

export const ServerActions = { bind, handler }
