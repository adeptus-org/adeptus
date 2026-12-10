import { Array as Arr, Boolean as Bool, Cause, Data, Effect, Match, Option, Predicate, Record as Rec, Schema } from "effect"
import type { Context, Scope } from "effect"
import { InvalidDeclaration, validationIssues } from "../core/errors"
import { actionMediaType } from "../core/route/FormAction"
import type { Definition } from "../core/route/FormAction"
import { CurrentTree, nodeOf, rootsOf, addressChain, contractOf, formContractOf, formFields, isDecoded, runGuards } from "../core/route/Route"
import { intentOf } from "../core/router/actions/Actions"
import type { ActionFields, AnyRoute, DecodedMatch, FormContract, GivesOf, GuardServicesOf, IntentOf, ParamsOf, RouteTree, SearchOf } from "../core/route/Route"
import { runRequest } from "./Request"
import { Accept, listed } from "./HeaderLists"
import type { Ports } from "../core/store/Store"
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

/** A submission answered before its action gives an answer of its own: the response it ends with. */
class Answered extends Data.TaggedError("Answered")<{ readonly response: Response }> {}
const answered = (response: Response) => new Answered({ response })
const refuse = (message: string, status: number) => answered(problem(message, status))
/** Goes on when `ok`; otherwise the submission ends with `answer`. */
const require = (ok: boolean, answer: () => Answered): Effect.Effect<void, Answered> =>
  Bool.match(ok, { onTrue: () => Effect.void, onFalse: () => Effect.fail(answer()) })
/** The response a submission ends with, answered early or not. */
const settled = <R>(submission: Effect.Effect<Response, Answered, R>): Effect.Effect<Response, never, R> =>
  Effect.catchTag(submission, "Answered", ({ response }) => Effect.succeed(response))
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
function invalid(request: Request, intent: string, values: Fields, names: ReadonlyArray<string>, issues: ReadonlyArray<PropertyKey>) {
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
): Binding<Exclude<R, GivesOf<Rt>>> => {
  const form = { [contractOf]: definition[contractOf], input: definition.input, success: definition.success, error: definition.error }
  return new Binding(route, intent, form,
    (at: GuardedAddress, enhanced: boolean) => settled(Effect.gen(function*() {
      const owned = yield* Effect.fromOption(
        Option.liftPredicate(at, (candidate) => ownedBy(candidate, route)),
        () => refuse("Form bound to a different route", 500),
      )
      const values = formFields(owned.formData)
      const fields = options.fields ?? []
      const input = yield* Schema.decodeUnknownEffect(form.input, { errors: "all" })(values).pipe(
        Effect.mapError((failure) => answered(Bool.match(enhanced, {
          onTrue: () => problem("Invalid form fields", 422),
          onFalse: () => invalid(owned.request, intent, values, fields, validationIssues(failure.issue).flatMap((issue) => issue.path.slice(0, 1))),
        }))),
      )
      const { match: { params, search }, request, formData } = owned
      const context: Context.Context<GivesOf<Rt>> = owned.context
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
      const success = yield* Effect.provide(run({ params, search, request, formData, input }), context).pipe(
        Effect.catch((error) => Effect.flatMap(refusal(error), (response) => Effect.fail(answered(response)))),
      )
      return yield* Bool.match(enhanced, {
        onTrue: () => Effect.map(Schema.encodeUnknownEffect(Schema.toCodecJson(form.success))(success).pipe(Effect.orDie), (value) => json("Success", value, 200)),
        onFalse: () => Effect.succeed(redirect(options.redirect ?? request.url, request)),
      })
    })))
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
  const dispatch = (request: Request) => settled(Effect.gen(function*() {
    yield* require(request.method === "POST", () => answered(new Response(null, { status: 405, headers: { allow: "POST" } })))
    yield* require(sameOrigin(request), () => refuse("Cross-origin submission refused", 403))
    const url = new URL(request.url)
    const { layouts, page } = yield* Effect.fromOption(yield* addressChain(rootsOf(tree), url), () => refuse("Unknown route", 404))
    const decoded = yield* Effect.fromOption(Option.liftPredicate(page, isDecoded), () => refuse("Invalid address", 400))
    const formData = yield* Effect.tryPromise({ try: () => request.formData(), catch: () => refuse("Invalid form data", 400) })
    const intent = yield* Effect.fromOption(intentOf(formData), () => refuse("Missing action", 400))
    const branch = [...layouts, decoded]
    const at = yield* Effect.fromOption(Arr.findLast(branch, (entry) => Object.hasOwn(entry.route.actionsOf, intent)), () => refuse("Unknown action", 404))
    const binding = yield* Effect.fromOption(Option.fromNullishOr(registered.get(at.route.descriptor)?.get(intent)), () => refuse("Unknown action", 404))
    const context = yield* Effect.context<GuardServicesOf<Routes> | R | Scope.Scope | Ports>()
    // A layout action inherits the same guards and services as its enhanced submission.
    const guarded = yield* runGuards(branch.slice(0, branch.indexOf(at) + 1), url, context)
    const enhanced = listed(Accept, request.headers.get("accept")).includes(actionMediaType)
    return yield* Match.valueTags(guarded, {
      Redirect: ({ href }) => Effect.succeed(Bool.match(enhanced, { onTrue: () => problem("Authorization required", 403), onFalse: () => redirect(href, request) })),
      Refused: ({ cause }) => Effect.succeed(Option.match(Cause.findErrorOption(cause), {
        onSome: () => problem("Access denied", 403),
        onNone: () => problem("Form submission failed", 500),
      })),
      Open: ({ context }) => binding[execute]({ match: at, context, formData, request }, enhanced),
    })
  })).pipe(Effect.withSpan("ServerActions.dispatch"))
  return (request: Request) => runRequest(request, dispatch(request)).pipe(
    Effect.provideService(CurrentTree, Option.some(tree)),
    Effect.catchCause(cause => Bool.match(Cause.hasInterruptsOnly(cause), {
      onTrue: () => Effect.interrupt,
      onFalse: () => Effect.as(Effect.logError("Form submission failed", cause), problem("Form submission failed", 500)),
    })),
  )
}

export const ServerActions = { bind, handler }
