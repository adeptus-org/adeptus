import {
  Array as Arr,
  Boolean as Bool,
  Context,
  Data,
  Effect,
  Match,
  Option,
  Predicate,
  Record as Rec,
  Result,
  Schema,
} from "effect"
import type { Scope, Types } from "effect"
import { ActionFailed, InvalidDeclaration, validationIssues } from "../core/errors"
import {
  actionMediaType,
  formDestination,
  pageForms,
  type Definition,
  type Definitions,
  type WithForms,
} from "../core/route/FormAction"
import { validateRoutes } from "../core/route/Nodes"
import {
  CurrentTree,
  nodeOf,
  rootsOf,
  addressChain,
  actionFields,
  contractOf,
  formContractOf,
  formFields,
  isDecoded,
  openRequestBranch,
} from "../core/route/Route"
import { intentOf, issuesOf, type ActionStatus, type FieldIssue } from "../core/route/Actions"
import type {
  ActionFields,
  AnyRoute,
  DecodedAddress,
  FormContract,
  FormFields,
  GivenAt,
  GivesOf,
  IdOf,
  LevelServicesOf,
  IntentOf,
  ParamsOf,
  RouteTree,
  SearchOf,
} from "../core/route/Route"
import { accessDenied, runRequest, unlessInterrupted } from "./Request"
import { Accept, listed } from "./HeaderLists"
import { errorStatus } from "./http/ErrorStatus"
import type { Ports } from "../core/store/Store"
import { escapeAttribute, escapeText } from "../renderer/Html"
import { measure, stage } from "./ActionTiming"
import { DEFAULT_MAX_FORM_BYTES, readForm } from "./FormBody"
import { make as collectHeaders, ResponseHeaders } from "./ResponseHeaders"
import type { Submitted } from "../renderer/view/NavigationServices"
import type { ShippedAction } from "../core/ServerPayload"

type Codec = Schema.Codec<unknown, unknown, never, never>
interface GuardedAddress {
  readonly match: DecodedAddress
  readonly context: Context.Context<never>
  readonly formData: FormData
  readonly request: Request
}
type Destination<A> = string | ((result: A) => string)
interface Redirects<A> {
  /** Same-origin destination after success. Without it native forms return to
   * their URL and enhanced forms stay in place and revalidate. */
  readonly redirect?: Destination<A>
  /** Override the destination for native forms only, e.g. a cart page when
   * JavaScript would otherwise open a drawer on the current screen. */
  readonly nativeRedirect?: Destination<A>
}
interface Options<E, A> extends Redirects<A> {
  /** HTTP status for a declared domain error. Defaults to 422. */
  readonly errorStatus?: (error: E) => number
  /** Only these public fields may be echoed on the editable validation page. */
  readonly fields?: ReadonlyArray<string>
}
const execute = Symbol("adeptus/server/dispatchForm")

/** How much a form submission may weigh before it is parsed. */
export interface FormLimits {
  readonly maxFormBytes: number
}

type Submit<R> = (at: GuardedAddress, enhanced: boolean) => Effect.Effect<Answer, never, R>

class Binding<R, Owner extends AnyRoute = AnyRoute> {
  readonly #submit: Submit<R>
  readonly #validCodecs: boolean
  readonly contract: object
  static isBinding(value: unknown): boolean {
    return Predicate.isObject(value) && #submit in value
  }
  constructor(
    readonly route: Owner,
    readonly intent: string,
    form: FormContract & { readonly [contractOf]: FormContract },
    submit: Submit<R>,
  ) {
    this.#submit = submit
    this.contract = form[contractOf]
    this.#validCodecs = formContractOf(form) !== undefined
    Object.freeze(this)
  }
  matches(contract: object | undefined): boolean {
    return this.#validCodecs && this.contract === contract
  }
  [execute](at: GuardedAddress, enhanced: boolean) {
    return this.#submit(at, enhanced)
  }
}
export type { Binding }

/** A binding opens its own branch. Without placement information, keep
 * the conservative set of inputs for all guards and Layers. */
type BranchNeeds<Routes, At> = [At] extends [never]
  ? LevelServicesOf<Routes>
  : "~branchNeeds" extends keyof At
    ? At extends { readonly "~branchNeeds"?: () => infer Needs }
      ? Needs
      : never
    : LevelServicesOf<Routes>

/** Distribute over bindings before subtracting services. A layout above one
 * binding cannot satisfy the requirements of an action on another branch. */
export type ActionNeeds<Routes, B> =
  B extends Binding<infer R, infer Owner>
    ? Extract<Routes, Owner> extends infer At
      ? BranchNeeds<Routes, At> | Exclude<R, GivenAt<At, IdOf<At>>>
      : never
    : never

// Only dispatch builds this value, from one decoded match after its own guards passed.
// The descriptor witnesses the types of both fields and the services guaranteed on this branch.
function ownedBy<Rt extends AnyRoute>(
  at: GuardedAddress,
  route: Rt,
): at is GuardedAddress & {
  readonly match: { readonly params: ParamsOf<Rt>; readonly search: SearchOf<Rt> }
  readonly context: Context.Context<GivesOf<Rt>>
} {
  return at.match.route.descriptor === route
}

const problem = (message: string, status: number) =>
  new Response(message, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "private, no-store" },
  })
const json = (tag: "Success" | "Failure", value: unknown, status: number, location?: string) =>
  new Response(JSON.stringify({ _tag: tag, value }), {
    status,
    headers: {
      "content-type": actionMediaType,
      "cache-control": "private, no-store",
      vary: "Accept, Cookie",
      ...(location && { location }),
    },
  })

// A path starting with // would be interpreted as another host.
const locationOf = (to: string, request: Request) =>
  Option.map(formDestination(to, new URL(request.url)), (url) =>
    Bool.match(url.pathname.startsWith("//"), {
      onTrue: () => url.href,
      onFalse: () => url.pathname + url.search + url.hash,
    }),
  )
const invalidRedirect = () => problem("Invalid form redirect", 500)
const redirect = (location: Option.Option<string>) =>
  Option.match(location, {
    onNone: invalidRedirect,
    onSome: (location) =>
      new Response(null, { status: 303, headers: { location, "cache-control": "private, no-store" } }),
  })

// Static destinations are checked against a stand-in origin when they are bound.
const anyOrigin = new URL("http://adeptus.invalid/")

/** A fixed destination must be a path of this app, before any submission can commit a write. */
function checkDestinations(api: BindApi, options: Redirects<never>) {
  for (const to of [options.redirect, options.nativeRedirect]) {
    if (Predicate.isString(to) && Option.isNone(formDestination(to, anyOrigin))) {
      throw new InvalidDeclaration({ api, reason: "path-not-same-origin", subject: to })
    }
  }
}

/** Native forms always navigate. An enhanced reply carries a destination only when requested.
 * A destination chosen from the result is known only after the write: one that leaves this
 * origin is dropped with a warning, and the saved submission answers as if it had none. */
function afterSave<A>(
  request: Request,
  enhanced: boolean,
  options: Redirects<A>,
  result: A,
  codec: Schema.Codec<A, unknown>,
) {
  const location = (destination: Destination<A>) => {
    const href = Predicate.isFunction(destination) ? destination(result) : destination
    return Option.match(locationOf(href, request), {
      onSome: Effect.succeedSome,
      onNone: () =>
        Effect.as(
          Effect.logWarning(
            `A form redirect left this origin and was dropped after the action saved: ${JSON.stringify(href)}`,
          ),
          Option.none<string>(),
        ),
    })
  }
  const send = (location: Option.Option<string>) =>
    Effect.map(Schema.encodeEffect(Schema.toCodecJson(codec))(result).pipe(Effect.orDie), (value) =>
      json("Success", value, 200, Option.getOrUndefined(location)),
    )
  const here = locationOf(request.url, request)
  return Bool.match(enhanced, {
    onFalse: () =>
      Effect.map(location(options.nativeRedirect ?? options.redirect ?? request.url), (to) =>
        redirect(Option.orElse(to, () => here)),
      ),
    onTrue: () =>
      Option.match(Option.fromUndefinedOr(options.redirect), {
        onNone: () => send(Option.none()),
        onSome: (to) => Effect.flatMap(location(to), send),
      }),
  })
}

/** What a refused native form says above its fields: the input schema's count of
 * issues in fields it does not echo, or the action's own refusal. */
type Said =
  | { readonly _tag: "Invalid"; readonly issues: ReadonlyArray<FieldIssue> }
  | { readonly _tag: "Refused"; readonly message: string }

/** The page a refused native form answers with when the app's own page cannot be drawn
 * here (a standalone handler, a parsed shell, a page the client loads): the form again.
 * Only app-declared fields are shown, with the issues the input schema found in them.
 * Issues of other fields are counted, never echoed: they may hold submitted secrets. */
function formPage(
  request: Request,
  intent: string,
  values: FormFields,
  names: ReadonlyArray<string>,
  said: Said,
  status: number,
) {
  const url = new URL(request.url)
  const issues = said._tag === "Invalid" ? said.issues : []
  const fields = names
    .map((name, index) => {
      const own = issuesOf(issues, name)
      const id = "field-" + index
      const described = own.length > 0 ? ` aria-invalid="true" aria-describedby="${id}-issues"` : ""
      const told =
        own.length > 0
          ? `<span id="${id}-issues">${own.map((issue) => escapeText(issue.message)).join(" ")}</span>`
          : ""
      return `<p><label for="${id}">${escapeText(name)}</label> <input id="${id}" name="${escapeAttribute(name)}" value="${escapeAttribute(Option.getOrElse(Rec.get(values, name), () => ""))}"${described}> ${told}</p>`
    })
    .join("")
  const summary = Match.valueTags(said, {
    Invalid: () => {
      const hidden = issues.filter((issue) => !names.some((name) => issue.path[0] === name)).length
      return hidden > 0 ? ` ${hidden} other ${hidden === 1 ? "value was" : "values were"} not valid.` : ""
    },
    Refused: ({ message }) => " " + escapeText(message),
  })
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Check the form</title><main><h1>Check the form</h1><p role="alert">The submitted values could not be saved.${summary}</p><form method="post" action="${escapeAttribute(url.href)}">${fields}<button name="intent" value="${escapeAttribute(intent)}">Submit</button></form></main></html>`
  return new Response(html, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store" },
  })
}

/**
 * What the dispatcher answers a submission with: a response, or, for a native form
 * the action did not save (its fields refused, or the action refused them), what
 * became of it. The integrated handler draws the page it was posted from with that
 * status (`RouterStatus.action`); `fallback` is the form page for when it cannot.
 */
export type Answer = Data.TaggedEnum<{
  Answered: { readonly response: Response }
  Rejected: {
    readonly submitted: Submitted
    /** The same status as the page's payload carries it to the client, which takes it on
     * hydration: its error encoded with the contract's codec. */
    readonly shipped: ShippedAction
    readonly status: number
    readonly fallback: Response
  }
}>
export const Answer = /*#__PURE__*/ Data.taggedEnum<Answer>()
export type Rejected = Data.TaggedEnum.Value<Answer, "Rejected">
const answered = (response: Response): Answer => Answer.Answered({ response })
/** The response an answer is when no page is drawn for it: a rejected form's form page. */
export const responseOf = Answer.$match({ Answered: ({ response }) => response, Rejected: ({ fallback }) => fallback })

type Run<Rt extends AnyRoute, F extends FormContract, R> = (at: {
  readonly params: ParamsOf<Rt>
  readonly search: SearchOf<Rt>
  readonly request: Request
  readonly formData: FormData
  readonly input: F["input"]["Type"]
}) => Effect.Effect<F["success"]["Type"], F["error"]["Type"], R>

// A union would let a handler return one form's result for a different contract.
type SingleIntent<K, Form> = true extends Types.IsUnion<K> | Types.IsUnion<Form>
  ? { readonly "narrow the intent to a single form before binding": K }
  : unknown

/** Binds the server's handler of one form of a page, by its intent: its codecs inferred
 * from the form the page declares in `actions`, or given as the `FormAction` contract
 * of an action built with the callback. The handler runs with the services it reads,
 * less what the page's Layer provides.
 *
 * @since 0.1.0
 * @category Actions
 */
export function bind<Rt extends AnyRoute & WithForms<Definitions>, K extends keyof Rt[typeof pageForms] & string, R>(
  route: Rt,
  intent: K & SingleIntent<K, Rt[typeof pageForms][K]>,
  run: Run<Rt, Rt[typeof pageForms][K], R>,
  options?: Options<Rt[typeof pageForms][K]["error"]["Type"], Rt[typeof pageForms][K]["success"]["Type"]>,
): Binding<Exclude<R, GivesOf<Rt>>, Rt>
/** Custom actions built with the action callback supply the shared contract explicitly. */
export function bind<
  Rt extends AnyRoute,
  I extends Schema.Codec<unknown, ActionFields>,
  A extends Codec,
  E extends Codec,
  R,
>(
  route: Rt,
  intent: IntentOf<Rt>,
  definition: Definition<I, A, E>,
  run: Run<Rt, Definition<I, A, E>, R>,
  options?: Options<E["Type"], A["Type"]>,
): Binding<Exclude<R, GivesOf<Rt>>, Rt>
export function bind<Rt extends AnyRoute & Partial<WithForms<Definitions>>, R>(
  route: Rt,
  intent: string,
  formOrRun: Definitions[string] | Run<Rt, Definitions[string], R>,
  runOrOptions?: Run<Rt, Definitions[string], R> | Options<unknown, unknown>,
  options?: Options<unknown, unknown>,
) {
  if (Predicate.isFunction(formOrRun)) {
    const form = Option.flatMap(Option.fromUndefinedOr(route[pageForms]), Rec.get(intent))
    if (Option.isSome(form) && !Predicate.isFunction(runOrOptions)) {
      return bindForm("ServerActions.bind", route, intent, form.value, formOrRun, runOrOptions)
    }
  } else if (Predicate.isFunction(runOrOptions)) {
    return bindForm("ServerActions.bind", route, intent, formOrRun, runOrOptions, options)
  }
  throw new InvalidDeclaration({ api: "ServerActions.bind", reason: "contract-mismatch", subject: intent })
}

function bindForm<
  Rt extends AnyRoute,
  I extends Schema.Codec<unknown, ActionFields>,
  A extends Codec,
  E extends Codec,
  R,
>(
  api: BindApi,
  route: Rt,
  intent: string,
  definition: Definition<I, A, E>,
  run: Run<Rt, Definition<I, A, E>, R>,
  options: Options<E["Type"], A["Type"]> = {},
): Binding<Exclude<R, GivesOf<Rt>>, Rt> {
  checkDestinations(api, options)
  const form = {
    [contractOf]: definition[contractOf],
    input: definition.input,
    success: definition.success,
    error: definition.error,
  }
  return new Binding(
    route,
    intent,
    form,
    Effect.fnUntraced(function* (at: GuardedAddress, enhanced: boolean) {
      if (!ownedBy(at, route)) return answered(problem("Form bound to a different route", 500))
      const values = formFields(at.formData)
      const fields = options.fields ?? []
      // Of what was sent, only the fields the binding lets be echoed go back to the page,
      // drawn or shipped: any other may hold a secret.
      const echoed = Rec.filter(values, (_, name) => fields.includes(name))
      // A native form the action did not save: the page it came from, drawn again with
      // what became of it, or the form page.
      const rejected = (
        status: ActionStatus<unknown, unknown>,
        outcome: ShippedAction["outcome"],
        said: Said,
        code: number,
      ) =>
        Answer.Rejected({
          submitted: { route, intent, contract: definition[contractOf], status },
          shipped: { routeId: at.match.route.id, intent, input: echoed, outcome },
          status: code,
          fallback: formPage(at.request, intent, values, fields, said, code),
        })
      const decoded = yield* Effect.result(
        stage("validation", Schema.decodeUnknownEffect(form.input, { errors: "all" })(actionFields(at.formData))),
      )
      if (Result.isFailure(decoded)) {
        if (enhanced) return answered(problem("Invalid form fields", 422))
        const issues = validationIssues(decoded.failure.issue)
        return rejected(
          { _tag: "Invalid", input: echoed, issues },
          { _tag: "Invalid", issues },
          { _tag: "Invalid", issues },
          422,
        )
      }
      const {
        match: { params, search },
        request,
        formData,
      } = at
      const context: Context.Context<GivesOf<Rt>> = at.context
      // The action's own error, as the answer a refused submission gets.
      const refusal = (error: E["Type"]): Effect.Effect<Answer> => {
        const status = options.errorStatus?.(error) ?? 422
        const encoded = Schema.encodeUnknownEffect(Schema.toCodecJson(form.error))(error).pipe(Effect.orDie)
        return Match.value({ valid: Option.isSome(errorStatus(status)), enhanced }).pipe(
          Match.when({ valid: false }, () => Effect.succeed(answered(problem("Invalid action error status", 500)))),
          Match.when({ enhanced: false }, () =>
            Effect.map(encoded, (value) =>
              rejected(
                { _tag: "Refused", input: echoed, error },
                { _tag: "Refused", error: value },
                { _tag: "Refused", message: new ActionFailed({ intent, error }).message },
                status,
              ),
            ),
          ),
          Match.orElse(() => Effect.map(encoded, (value) => answered(json("Failure", value, status)))),
        )
      }
      const outcome = yield* Effect.result(
        stage(
          "handler",
          Effect.suspend(() =>
            Effect.provide(run({ params, search, request, formData, input: decoded.success }), context),
          ),
        ),
      )
      return yield* stage(
        "encode",
        Effect.suspend(() =>
          Result.match(outcome, {
            onFailure: refusal,
            onSuccess: (result) => Effect.map(afterSave(request, enhanced, options, result, form.success), answered),
          }),
        ),
      )
    }),
  )
}

const loopbackNames = new Set(["localhost", "127.0.0.1", "[::1]"])

/** The same listener, by name: on a loopback address, `localhost`, `127.0.0.1` and
 * `[::1]` with the same scheme and port all reach this server. Anywhere else the
 * origin must be exact. */
const sameListener = (from: URL, to: URL) =>
  from.origin === to.origin ||
  (loopbackNames.has(from.hostname) &&
    loopbackNames.has(to.hostname) &&
    from.protocol === to.protocol &&
    from.port === to.port)

const originOf = (value: string) => Option.fromNullOr(URL.parse(value))

/** Native forms carry Origin. A same-origin Fetch Metadata header or Referer also works for hosts that omit it. */
function sameOrigin(request: Request) {
  const url = new URL(request.url)
  const origin = Option.fromNullOr(request.headers.get("origin"))
  const site = request.headers.get("sec-fetch-site")
  const referer = Option.flatMap(Option.fromNullOr(request.headers.get("referer")), originOf)
  return Match.value({ site, origin }).pipe(
    Match.when({ site: "cross-site" }, () => false),
    Match.when(
      ({ origin }) => Option.isSome(origin),
      ({ origin }) => Option.exists(Option.flatMap(origin, originOf), (from) => sameListener(from, url)),
    ),
    Match.when({ site: "same-origin" }, () => true),
    Match.orElse(() => Option.exists(referer, (from) => sameListener(from, url))),
  )
}

/** Refused with what an operator needs: the origin this server expected. */
const crossOrigin = (request: Request) =>
  problem(
    `Cross-origin submission refused. This server expects forms from ${new URL(request.url).origin}; set ORIGIN to the app's public origin when it runs behind a proxy.`,
    403,
  )

/** The caller owns the store and scope. Registration checks the exact descriptor
 * before its branch Layers can supply the services counted by ActionNeeds. */
export function dispatcher<Routes extends AnyRoute, Services, Reads, const B extends ReadonlyArray<Binding<unknown>>>(
  tree: RouteTree<Routes, Services, Reads>,
  bindings: B,
  limits: FormLimits,
): (request: Request) => Effect.Effect<Answer, never, ActionNeeds<Routes, B[number]> | Scope.Scope | Ports>
export function dispatcher<Routes extends AnyRoute, Services, Reads, R>(
  tree: RouteTree<Routes, Services, Reads>,
  bindings: ReadonlyArray<Binding<R>>,
  limits: FormLimits,
) {
  Result.getOrThrow(validateRoutes(rootsOf(tree)))
  const registered = new Map<AnyRoute, Map<string, Binding<R>>>()
  for (const binding of bindings) {
    if (!Binding.isBinding(binding))
      throw new InvalidDeclaration({
        api: "ServerActions.handler",
        reason: "not-a-binding",
        subject: String(Reflect.get(Object(binding), "intent")),
      })
    const mounted = nodeOf(tree, binding.route)
    if (!Option.isSome(mounted) || !binding.matches(mounted.value.actionsOf[binding.intent]?.[contractOf]))
      throw new InvalidDeclaration({
        api: "ServerActions.handler",
        reason: "contract-mismatch",
        subject: binding.intent,
      })
    const actions = registered.get(binding.route) ?? new Map<string, Binding<R>>()
    if (actions.has(binding.intent))
      throw new InvalidDeclaration({
        api: "ServerActions.handler",
        reason: "duplicate-binding",
        subject: binding.intent,
      })
    actions.set(binding.intent, binding)
    registered.set(binding.route, actions)
  }
  const dispatch = Effect.fn("ServerActions.dispatch")(function* (request: Request) {
    if (request.method !== "POST") return answered(new Response(null, { status: 405, headers: { allow: "POST" } }))
    if (!sameOrigin(request)) return answered(crossOrigin(request))
    const url = new URL(request.url)
    const chain = yield* stage("match", addressChain(rootsOf(tree), url))
    if (Option.isNone(chain)) return answered(problem("Unknown route", 404))
    const { layouts, page } = chain.value
    if (!isDecoded(page)) return answered(problem("Invalid address", 400))
    const body = yield* Effect.result(stage("body", readForm(request, limits.maxFormBytes)))
    if (Result.isFailure(body)) {
      return answered(
        Match.valueTags(body.failure, {
          FormTooLarge: ({ limit }) => problem(`Form submission larger than ${limit} bytes`, 413),
          UnreadableForm: () => problem("Invalid form data", 400),
        }),
      )
    }
    const formData = body.success
    const intentOpt = intentOf(formData)
    if (Option.isNone(intentOpt)) return answered(problem("Missing action", 400))
    const intent = intentOpt.value
    const branch = [...layouts, page]
    const found = Arr.findLast(branch, (entry) => Object.hasOwn(entry.route.actionsOf, intent))
    if (Option.isNone(found)) return answered(problem("Unknown action", 404))
    const at = found.value
    const binding = registered.get(at.route.descriptor)?.get(intent)
    if (binding === undefined) return answered(problem("Unknown action", 404))
    const context = yield* Effect.context<LevelServicesOf<Routes> | R | Scope.Scope | Ports>()
    // A layout action inherits the same guards and services as its enhanced submission.
    const { outcome } = yield* stage("guard", openRequestBranch(branch.slice(0, branch.indexOf(at) + 1), url, context))
    const enhanced = listed(Accept, request.headers.get("accept")).includes(actionMediaType)
    return yield* Match.valueTags(outcome, {
      Redirect: ({ href }) =>
        Effect.succeed(
          answered(
            Bool.match(enhanced, {
              onTrue: () => problem("Authorization required", 403),
              onFalse: () => redirect(locationOf(href, request)),
            }),
          ),
        ),
      Refused: (failure) =>
        Effect.succeed(
          answered(
            Bool.match(accessDenied(failure), {
              onTrue: () => problem("Access denied", 403),
              onFalse: () => problem("Form submission failed", 500),
            }),
          ),
        ),
      Open: ({ context }) => binding[execute]({ match: at, context, formData, request }, enhanced),
    })
  })
  return (request: Request) => Effect.provideService(dispatch(request), CurrentTree, Option.some(tree))
}

interface Placed {
  readonly descriptor: AnyRoute & Partial<WithForms<Definitions>>
  readonly path: string
  readonly children: ReadonlyArray<Placed>
}

/** Refuse a tree with a form no binding serves: a native POST to it would be a 404.
 * A form is one declared in a page's `actions` object (`FormAction.define`). */
export function requireEveryForm(
  tree: { readonly mounted: ReadonlyArray<Placed> },
  bindings: ReadonlyArray<Binding<unknown>>,
): void {
  const visit = (placed: Placed): void => {
    for (const intent of Object.keys(placed.descriptor[pageForms] ?? {})) {
      if (!bindings.some((binding) => binding.route === placed.descriptor && binding.intent === intent)) {
        throw new InvalidDeclaration({
          api: "ServerActions.handler",
          reason: "missing-handler",
          subject: `the form ${intent} of ${placed.path}`,
        })
      }
    }
    placed.children.forEach(visit)
  }
  tree.mounted.forEach(visit)
}

/** Standalone form handler. Only this entry point needs a fresh default store.
 * The integrated handler supplies its request's configured store instead.
 * Submissions over `maxFormBytes` (1 MiB by default) are answered with 413.
 *
 * @since 0.1.0
 * @category Actions
 */
export const handler = <Routes extends AnyRoute, Services, Reads, const B extends ReadonlyArray<Binding<unknown>>>(
  tree: RouteTree<Routes, Services, Reads>,
  bindings: B,
  limits: FormLimits = { maxFormBytes: DEFAULT_MAX_FORM_BYTES },
) => {
  const dispatch = dispatcher(tree, bindings, limits)
  return (request: Request) =>
    Effect.gen(function* () {
      const headers = yield* collectHeaders
      const response = yield* runRequest(
        request,
        Effect.map(Effect.provideService(dispatch(request), ResponseHeaders, headers.service), responseOf),
      )
      yield* headers.writeTo(response.headers)
      return response
    }).pipe(
      Effect.catchCause(
        unlessInterrupted((cause) =>
          Effect.as(Effect.logError("Form submission failed", cause), problem("Form submission failed", 500)),
        ),
      ),
    )
}

type FormPage = AnyRoute & WithForms<Definitions>
type Names<P extends FormPage> = keyof P[typeof pageForms] & string
type Writers<P extends FormPage, R> = {
  readonly [K in Names<P>]: Run<P, P[typeof pageForms][K], R>
}
type Settings<P extends FormPage> = {
  readonly [K in Names<P>]?: Options<P[typeof pageForms][K]["error"]["Type"], P[typeof pageForms][K]["success"]["Type"]>
}

// A group covers every declared form. Each key must select exactly one contract.
type Ambiguous<P extends FormPage> = {
  [K in Names<P>]: Types.IsUnion<P[typeof pageForms][K]>
}[Names<P>]
/** What a page with no form in its `actions` object is told: its forms, if it has any, are
 * spread into an action callback, where only `ServerActions.bind` can see them. */
interface NoFormsToGroup {
  readonly "This page declares no form in an actions object: bind a FormAction spread into an action callback with ServerActions.bind(page, intent, form, run)": never
}
type Groupable<P extends FormPage> = [Names<P>] extends [never]
  ? NoFormsToGroup
  : string extends Names<P>
    ? never
    : true extends Types.IsUnion<P> | Types.IsUnion<P[typeof pageForms]> | Ambiguous<P>
      ? never
      : unknown

type GroupApi = "ServerActions.forPage" | "ServerActions.service"
type BindApi = GroupApi | "ServerActions.bind"
function intents(api: GroupApi, page: FormPage, settings: Settings<FormPage>, handlers?: Writers<FormPage, unknown>) {
  const forms = page[pageForms]
  const named = Object.entries(forms ?? {})
  if (!named.length) throw new InvalidDeclaration({ api, reason: "no-forms", subject: String(page.id) })
  for (const name of [...Object.keys(settings), ...Object.keys(handlers ?? {})]) {
    if (!Object.hasOwn(forms, name)) throw new InvalidDeclaration({ api, reason: "unknown-intent", subject: name })
  }
  return named
}

function writer(api: GroupApi, handlers: Writers<FormPage, unknown>, name: string) {
  if (!Object.hasOwn(handlers, name) || !Predicate.isFunction(handlers[name])) {
    throw new InvalidDeclaration({ api, reason: "missing-handler", subject: name })
  }
  return handlers[name]
}

/** Implement every form on a page. Each writer can require its own Effect services.
 * Use `bind` to expose only a subset, or for actions built with a callback. Throws
 * `InvalidDeclaration` for a page that declares no forms, or a writer missing or
 * named for no form.
 *
 * @example
 * ```ts
 * import { FormAction } from "@adeptus/core"
 * import { ServerActions } from "@adeptus/core/server"
 * import { Page } from "@adeptus/core/web"
 * import { Effect, Schema } from "effect"
 *
 * const rename = FormAction.define({
 *   input: Schema.Struct({ title: Schema.String }),
 *   success: Schema.String,
 *   error: Schema.String,
 * })
 * const editor = Page.define({
 *   path: "/",
 *   actions: { rename },
 *   view: (page, { el }) => el("form", { method: "post" }, el("button", page.intent("rename"), "Rename")),
 * })
 *
 * export default ServerActions.forPage(editor, {
 *   rename: ({ input }) => Effect.succeed(input.title),
 * })
 * ```
 *
 * @since 0.1.0
 * @category Actions
 */
export function forPage<P extends FormPage, const H extends Writers<NoInfer<P>, unknown>>(
  page: P & Groupable<P>,
  handlers: H & Record<Exclude<keyof H, Names<P>>, never>,
  settings?: Settings<NoInfer<P>>,
): ReadonlyArray<Binding<Exclude<Effect.Services<ReturnType<H[Names<P>]>>, GivesOf<P>>, P>>
export function forPage(
  page: FormPage,
  handlers: Writers<FormPage, unknown>,
  settings: Settings<FormPage> = {},
): unknown {
  const api = "ServerActions.forPage"
  return intents(api, page, settings, handlers).map(([name, form]) =>
    bindForm(api, page, name, form, writer(api, handlers, name), Option.getOrUndefined(Rec.get(settings, name))),
  )
}

declare const writerPage: unique symbol
type Provider<P> = { readonly [writerPage]: P }

// Effect identifies services by string key. Independent applications may both
// mount "/edit". Share the key only when both calls hold the same descriptor: the WeakMap
// only remembers the key a descriptor was given.
const keys = new WeakMap<FormPage, Context.Service<Provider<FormPage>, Writers<FormPage, never>>>()
function keyFor(page: FormPage) {
  const existing = keys.get(page)
  if (existing) return existing
  // Named by the page, so a missing writer says whose it is; made unique by a random
  // suffix, so two pages at the same path never share one, with no counter to keep.
  const key = Context.Service<Provider<FormPage>, Writers<FormPage, never>>(
    "adeptus/server/actions:" + String(page.id) + "#" + crypto.randomUUID(),
  )
  keys.set(page, key)
  return key
}

/** Register `bindings` once. Supply the page's writers with `Layer.succeed(Key, ...)`
 * or build them from per-request services in `Layer.effect`.
 *
 * @since 0.1.0
 * @category Actions
 */
export function service<P extends FormPage>(
  page: P & Groupable<P>,
  settings?: Settings<NoInfer<P>>,
): {
  readonly Key: Context.Service<Provider<P>, Writers<P, GivesOf<P>>>
  readonly bindings: ReadonlyArray<Binding<Provider<P>, P>>
}
export function service(page: FormPage, settings: Settings<FormPage> = {}): unknown {
  const api = "ServerActions.service"
  const named = intents(api, page, settings)
  const Key = keyFor(page)
  const bindings = named.map(([name, form]) =>
    bindForm(
      api,
      page,
      name,
      form,
      (at) => Key.use((handlers) => writer(api, handlers, name)(at)),
      Option.getOrUndefined(Rec.get(settings, name)),
    ),
  )
  return { Key, bindings }
}

/**
 * A page's forms on the server: `bind` one form, `forPage` every form of a page,
 * `service` a page's writers given by a Layer, `handler` a standalone handler of the
 * bindings, and `measure` to time a step of an action.
 *
 * @since 0.1.0
 * @category Actions
 */
export const ServerActions = { bind, forPage, service, handler, measure }
