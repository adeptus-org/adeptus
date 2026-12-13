import { Array as Arr, Boolean as Bool, Cause, Effect, Match, Option, Predicate, Record as Rec, Result, Schema } from "effect"
import type { Context, Scope } from "effect"
import { InvalidDeclaration, validationIssues } from "../core/errors"
import { actionMediaType } from "../core/route/FormAction"
import type { Definition } from "../core/route/FormAction"
import { validateRoutes } from "../core/route/Nodes"
import { CurrentTree, nodeOf, rootsOf, addressChain, contractOf, formContractOf, formFields, isDecoded, runGuards } from "../core/route/Route"
import { intentOf } from "../core/route/Actions"
import type { ActionFields, AnyRoute, DecodedAddress, FormContract, FormFields, GivenAt, GivesOf, GuardServicesOf, IntentOf, ParamsOf, RouteTree, SearchOf } from "../core/route/Route"
import { runRequest, unlessInterrupted } from "./Request"
import { Accept, listed } from "./HeaderLists"
import type { Ports } from "../core/store/Store"
import { escapeAttribute, escapeText } from "../renderer/Html"

type Codec = Schema.Codec<unknown, unknown, never, never>
interface GuardedAddress {
  readonly match: DecodedAddress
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
const execute = Symbol("adeptus/server/dispatchForm")

type Submit<R> = (at: GuardedAddress, enhanced: boolean) => Effect.Effect<Response, never, R>

class Binding<R, Owner extends AnyRoute = AnyRoute> {
  readonly #submit: Submit<R>
  readonly #validCodecs: boolean
  readonly contract: object
  static isBinding(value: unknown): boolean { return Predicate.isObject(value) && #submit in value }
  constructor(readonly route: Owner, readonly intent: string, form: FormContract & { readonly [contractOf]: FormContract }, submit: Submit<R>) {
    this.#submit = submit
    this.contract = form[contractOf]
    this.#validCodecs = formContractOf(form) !== undefined
    Object.freeze(this)
  }
  matches(contract: object | undefined): boolean { return this.#validCodecs && this.contract === contract }
  [execute](at: GuardedAddress, enhanced: boolean) { return this.#submit(at, enhanced) }
}
export type { Binding }

/** Each binding runs after the guards of its own branch. For a widened tree
 * without placement information, keep the conservative set of guard inputs. */
type BranchGuards<Routes, Id, At = Extract<Routes, { readonly id: Id }>> =
  [At] extends [never] ? GuardServicesOf<Routes>
    : "~branchGuards" extends keyof At ? At extends { readonly "~branchGuards"?: () => infer Needs } ? Needs : never
    : GuardServicesOf<Routes>

/** Distribute over bindings before subtracting services. A layout above one
 * binding cannot satisfy the requirements of an action on another branch. */
export type ActionNeeds<Routes, B> = B extends Binding<infer R, infer Owner>
  ? BranchGuards<Routes, Owner["id"]> | Exclude<R, GivenAt<Routes, Owner["id"]>>
  : never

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
  const location = Bool.match(url.pathname.startsWith("//"), { onTrue: () => url.href, onFalse: () => url.pathname + url.search + url.hash })
  return Bool.match(url.origin === new URL(request.url).origin, {
    onTrue: () => new Response(null, { status: 303, headers: { location, "cache-control": "private, no-store" } }),
    onFalse: () => problem("Invalid form redirect", 500),
  })
}

/** A retryable native form. Only app-declared fields are shown; error text never echoes submitted secrets. */
function invalid(request: Request, intent: string, values: FormFields, names: ReadonlyArray<string>, issues: ReadonlyArray<PropertyKey>) {
  const url = new URL(request.url)
  const fields = names.map(name => {
    const invalid = issues.includes(name)
    return `<label>${escapeText(name)} <input name="${escapeAttribute(name)}" value="${escapeAttribute(Option.getOrElse(Rec.get(values, name), () => ""))}"${invalid ? ' aria-invalid="true"' : ''}>${invalid ? ' <span>Invalid value.</span>' : ''}</label>`
  }).join("")
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Check the form</title><main><h1>Check the form</h1><p role="alert">The submitted values could not be saved.</p><form method="post" action="${escapeAttribute(url.href)}">${fields}<button name="intent" value="${escapeAttribute(intent)}">Submit</button></form></main></html>`
  return new Response(html, { status: 422, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store" } })
}

export const bind = <Rt extends AnyRoute, I extends Schema.Codec<unknown, ActionFields>, A extends Codec, E extends Codec, R>(
  route: Rt, intent: IntentOf<Rt>, definition: Definition<I, A, E>,
  run: (at: { readonly params: ParamsOf<Rt>; readonly search: SearchOf<Rt>; readonly request: Request;
    readonly formData: FormData; readonly input: I["Type"] }) => Effect.Effect<A["Type"], E["Type"], R>,
  options: Options<E["Type"]> = {},
): Binding<Exclude<R, GivesOf<Rt>>, Rt> => {
  const form = { [contractOf]: definition[contractOf], input: definition.input, success: definition.success, error: definition.error }
  return new Binding(route, intent, form,
    Effect.fnUntraced(function*(at: GuardedAddress, enhanced: boolean) {
      if (!ownedBy(at, route)) return problem("Form bound to a different route", 500)
      const values = formFields(at.formData)
      const fields = options.fields ?? []
      const decoded = yield* Effect.result(Schema.decodeUnknownEffect(form.input, { errors: "all" })(values))
      if (Result.isFailure(decoded)) {
        return Bool.match(enhanced, {
          onTrue: () => problem("Invalid form fields", 422),
          onFalse: () => invalid(at.request, intent, values, fields, validationIssues(decoded.failure.issue).flatMap((issue) => issue.path.slice(0, 1))),
        })
      }
      const { match: { params, search }, request, formData } = at
      const context: Context.Context<GivesOf<Rt>> = at.context
      // The action's own error, as the response a refused submission gets.
      const refusal = (error: E["Type"]): Effect.Effect<Response> => {
        const status = options.errorStatus?.(error) ?? 422
        return Match.value({ valid: Number.isInteger(status) && status >= 400 && status <= 599, enhanced, unprocessable: status === 422 }).pipe(
          Match.when({ valid: false }, () => Effect.succeed(problem("Invalid action error status", 500))),
          Match.when({ enhanced: false, unprocessable: true }, () => Effect.succeed(invalid(request, intent, values, fields, []))),
          Match.when({ enhanced: false }, () => Effect.succeed(problem("Form submission refused", status))),
          Match.orElse(() => Effect.map(Schema.encodeUnknownEffect(Schema.toCodecJson(form.error))(error).pipe(Effect.orDie), (value) => json("Failure", value, status))),
        )
      }
      const outcome = yield* Effect.result(Effect.provide(run({ params, search, request, formData, input: decoded.success }), context))
      if (Result.isFailure(outcome)) return yield* refusal(outcome.failure)
      return yield* Bool.match(enhanced, {
        onTrue: () => Effect.map(Schema.encodeUnknownEffect(Schema.toCodecJson(form.success))(outcome.success).pipe(Effect.orDie), (value) => json("Success", value, 200)),
        onFalse: () => Effect.succeed(redirect(options.redirect ?? request.url, request)),
      })
    }))
}

/** Native forms carry Origin. A same-origin Fetch Metadata header or Referer also works for hosts that omit it. */
function sameOrigin(request: Request) {
  const url = new URL(request.url)
  const origin = Option.fromNullOr(request.headers.get("origin"))
  const site = request.headers.get("sec-fetch-site")
  const referer = Option.filter(Option.fromNullOr(request.headers.get("referer")), URL.canParse)
  return Match.value({ site, origin }).pipe(
    Match.when({ site: "cross-site" }, () => false),
    Match.when(({ origin }) => Option.isSome(origin), ({ origin }) => Option.contains(origin, url.origin)),
    Match.when({ site: "same-origin" }, () => true),
    Match.orElse(() => Option.exists(referer, (from) => new URL(from).origin === url.origin)),
  )
}

/** The caller owns the store and scope. Registration checks the exact descriptor
 * before its placed guards can supply the services counted by ActionNeeds. */
export function dispatcher<Routes extends AnyRoute, Services, Reads, const B extends ReadonlyArray<Binding<unknown>>>(
  tree: RouteTree<Routes, Services, Reads>, bindings: B,
): (request: Request) => Effect.Effect<Response, never, ActionNeeds<Routes, B[number]> | Scope.Scope | Ports>
export function dispatcher<Routes extends AnyRoute, Services, Reads, R>(tree: RouteTree<Routes, Services, Reads>, bindings: ReadonlyArray<Binding<R>>) {
  Result.getOrThrow(validateRoutes(rootsOf(tree)))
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
    if (!isDecoded(page)) return problem("Invalid address", 400)
    const body = yield* Effect.result(Effect.tryPromise({ try: () => request.formData(), catch: () => undefined }))
    if (Result.isFailure(body)) return problem("Invalid form data", 400)
    const formData = body.success
    const intentOpt = intentOf(formData)
    if (Option.isNone(intentOpt)) return problem("Missing action", 400)
    const intent = intentOpt.value
    const branch = [...layouts, page]
    const found = Arr.findLast(branch, (entry) => Object.hasOwn(entry.route.actionsOf, intent))
    if (Option.isNone(found)) return problem("Unknown action", 404)
    const at = found.value
    const binding = registered.get(at.route.descriptor)?.get(intent)
    if (binding === undefined) return problem("Unknown action", 404)
    const context = yield* Effect.context<GuardServicesOf<Routes> | R | Scope.Scope | Ports>()
    // A layout action inherits the same guards and services as its enhanced submission.
    const { outcome: guarded } = yield* runGuards(branch.slice(0, branch.indexOf(at) + 1), url, context)
    const enhanced = listed(Accept, request.headers.get("accept")).includes(actionMediaType)
    return yield* Match.valueTags(guarded, {
      Redirect: ({ href }) => Effect.succeed(Bool.match(enhanced, { onTrue: () => problem("Authorization required", 403), onFalse: () => redirect(href, request) })),
      Refused: ({ cause }) => Effect.succeed(Option.match(Cause.findErrorOption(cause), {
        onSome: () => problem("Access denied", 403),
        onNone: () => problem("Form submission failed", 500),
      })),
      Open: ({ context }) => binding[execute]({ match: at, context, formData, request }, enhanced),
    })
  })
  return (request: Request) => Effect.provideService(dispatch(request), CurrentTree, Option.some(tree))
}

/** Standalone form handler. Only this entry point needs a fresh default store.
 * The integrated handler supplies its request's configured store instead. */
export const handler = <Routes extends AnyRoute, Services, Reads, const B extends ReadonlyArray<Binding<unknown>>>(
  tree: RouteTree<Routes, Services, Reads>, bindings: B,
) => {
  const dispatch = dispatcher(tree, bindings)
  return (request: Request) => runRequest(request, dispatch(request)).pipe(
    Effect.catchCause(unlessInterrupted(cause =>
      Effect.as(Effect.logError("Form submission failed", cause), problem("Form submission failed", 500)))),
  )
}

export const ServerActions = { bind, handler }
