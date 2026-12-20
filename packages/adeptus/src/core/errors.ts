import { Boolean as Bool, Cause, Match, Option, Predicate, Schema, SchemaIssue } from "effect"
import { RouteId } from "./Ids"

/**
 * The router's errors, as schemas: each is a `Schema.TaggedError`, so it can be
 * yielded, matched by `_tag`, encoded and decoded.
 *
 * The ones that carry what a loader or an action failed with keep that value's own
 * type through a type parameter, and only where it is known: the router builds them
 * with the loader's own error, and the constructor takes nothing but a value of the
 * type it names. Decoded from outside (`Schema.decodeUnknown(LoadFailed)`), the
 * payload is `unknown`, since no schema of the router's can know the app's.
 */

// The status a declared error answers with, typed where Effect's HttpApi types it.
// Declared here, with the errors every app's types load, so the key is typed without
// importing effect/http-api; read by ./ErrorStatus.
declare module "effect/Schema" {
  namespace Annotations {
    interface Augment {
      /**
       * The HTTP status a value of this schema answers with. On a declared error
       * (a query's, a route's or a form action's `error`), Adeptus answers the
       * document, the query endpoint and the action with it; it must be an integer
       * from 400 to 599. Without it, a declared error answers 422. The same key
       * Effect's `HttpApiSchema.status` sets.
       */
      readonly httpApiStatus?: number | undefined
    }
  }
}

/** No route matches the address. Only seen on the first load: a link to an
 * unknown address is left to the browser, which loads it as a document.
 *
 * @since 0.1.0
 * @category Errors
 */
export class RouteNotFound
  extends /*#__PURE__*/ Schema.TaggedError<RouteNotFound>()("RouteNotFound", {
    href: Schema.String,
  })
{
  override get message() {
    return "Page not found."
  }
}

/** The routes cannot make a router: an intent declared by a route and by one under
 * it. An action is found by its intent among the routes of an address (a form names
 * no route), and its state is told by address and intent: two of one name on one
 * branch would be one to both.
 *
 * @since 0.1.0
 * @category Errors
 */
export class InvalidRoutes
  extends /*#__PURE__*/ Schema.TaggedError<InvalidRoutes>()("InvalidRoutes", {
    /** Each intent declared twice on one branch, with the ids of the routes that declare it. */
    intents: /*#__PURE__*/ Schema.Array(
      /*#__PURE__*/ Schema.Struct({ intent: Schema.String, routeIds: /*#__PURE__*/ Schema.Array(RouteId) }),
    ),
    /** Route ids that would make the published screen ambiguous. */
    shared: /*#__PURE__*/ Schema.optional(/*#__PURE__*/ Schema.Array(RouteId)),
  })
{
  override get message() {
    const said = this.intents.map(({ intent, routeIds }) => `"${intent}" (${routeIds.join(", ")})`)
    return [
      ...(said.length
        ? [`An intent can be declared by only one route of each branch. Repeated: ${said.join("; ")}.`]
        : []),
      ...(this.shared?.length ? [`Several routes share an id: ${this.shared.join(", ")}.`] : []),
    ].join(" ")
  }
}

/** A query's fetcher was used after the Layer that made it had closed: what it
 * acquired is released, so it is not run. The Layer must live as long as whatever
 * reads the query (the router, or the request's `requestLayer` on a server).
 *
 * @since 0.1.0
 * @category Errors
 */
export class QueryLayerClosed
  extends /*#__PURE__*/ Schema.TaggedError<QueryLayerClosed>()("QueryLayerClosed", {
    query: Schema.String,
  })
{
  override get message() {
    return `The Layer of query ${this.query} is already closed: it must live as long as whatever reads it.`
  }
}

/** A route's resource was read when no part of the screen showing that route owns
 * it any more: a defect of the router, never of the app.
 *
 * @since 0.1.0
 * @category Errors
 */
export class ResourceWithoutOwner
  extends /*#__PURE__*/ Schema.TaggedError<ResourceWithoutOwner>()("ResourceWithoutOwner", {
    routeId: Schema.String,
    name: Schema.String,
  })
{
  override get message() {
    return `No active owner for resource ${this.routeId}.${this.name}`
  }
}

/** A query was asked with arguments its `args` schema does not encode (a check
 * its type cannot say, as a number out of range): they name no entry, so nothing
 * of the store is read, written or made old.
 *
 * @since 0.1.0
 * @category Errors
 */
export class InvalidQueryArgs
  extends /*#__PURE__*/ Schema.TaggedError<InvalidQueryArgs>()("InvalidQueryArgs", {
    query: Schema.String,
    issue: Schema.String,
  })
{
  override get message() {
    return `The arguments of ${this.query} are not valid: ${this.issue}`
  }
}

/** A synchronous cache-key lookup encountered an asynchronous query encoder.
 *
 * @since 0.1.0
 * @category Errors
 */
export class AsyncQueryKey
  extends /*#__PURE__*/ Schema.TaggedError<AsyncQueryKey>()("AsyncQueryKey", {
    routeId: RouteId,
  })
{
  override get message() {
    return `The cache key for ${this.routeId} needs an asynchronous encoder. Use route.cacheKeyEffect().`
  }
}

/** A route's guards led round: one redirect after another, more than the router
 * follows, or one to the address it guards. A bug of the app's guards, so it is the
 * defect of a `LoadDefect`, where it can be told apart by its tag.
 *
 * @since 0.1.0
 * @category Errors
 */
export class RedirectLoop
  extends /*#__PURE__*/ Schema.TaggedError<RedirectLoop>()("RedirectLoop", {
    href: Schema.String,
    /** How many redirects in a row had been followed when it was given up. */
    redirects: Schema.Number,
  })
{
  override get message() {
    return `Redirect loop at ${this.href}`
  }
}

/** A query's key could not be worked out because its codec died: a bug of the app's
 * schema, not arguments it refuses. The cause is kept whole.
 *
 * @since 0.1.0
 * @category Errors
 */
export class QueryKeyDefect
  extends /*#__PURE__*/ Schema.TaggedError<QueryKeyDefect>()("QueryKeyDefect", {
    routeId: RouteId,
    cause: /*#__PURE__*/ Schema.Cause(Schema.Unknown, Schema.Unknown),
  })
{
  override get message() {
    return `The cache key for ${this.routeId} could not be worked out: its encoder died.`
  }
}

/** A route's own `key` named its data with a prefix the framework keeps for other
 * names (`query:`, `query-family:`, `tag:`, `route:`): it would be read as a query's entry, a tag or
 * another route's address. A bug of the app's; the router dies with it.
 *
 * @since 0.2.0
 * @category Errors
 */
export class ReservedDataKey
  extends /*#__PURE__*/ Schema.TaggedError<ReservedDataKey>()("ReservedDataKey", {
    routeId: RouteId,
    key: Schema.String,
    space: Schema.String,
  })
{
  override get message() {
    return `The key "${this.key}" of ${this.routeId} starts with "${this.space}", which names other data. Name the route's data without it.`
  }
}

/** A route's resource is not a `Route.query`: what its types rule out, so a bug of
 * the app's. The router dies with it.
 *
 * @since 0.1.0
 * @category Errors
 */
export class ResourceNotAQuery
  extends /*#__PURE__*/ Schema.TaggedError<ResourceNotAQuery>()("ResourceNotAQuery", {
    routeId: RouteId,
    resource: Schema.String,
  })
{
  override get message() {
    return `Resource ${this.resource} of ${this.routeId} is not a Route.query`
  }
}

const ValidationIssues = /*#__PURE__*/ Schema.Array(
  /*#__PURE__*/ Schema.Struct({
    path: /*#__PURE__*/ Schema.Array(/*#__PURE__*/ Schema.Union([Schema.String, Schema.Number])),
    message: Schema.String,
  }),
)

const formatIssues = /*#__PURE__*/ SchemaIssue.makeFormatterStandardSchemaV1()

/** A step of an issue's path as it is said: a number as it is, anything else as text.
 * A step may come as its key alone or in a segment that holds it. */
const stepOf: (part: PropertyKey | { readonly key: PropertyKey }) => string | number = (part) =>
  Match.value(
    Match.value(part).pipe(
      Match.when(Predicate.isObject, (segment) => segment.key),
      Match.orElse((key) => key),
    ),
  ).pipe(
    Match.when(Match.number, (index): string | number => index),
    Match.orElse((key): string | number => String(key)),
  )

/** One word for one, another for many. */
const counted = (count: number, one: string, many: string): string =>
  Bool.match(count === 1, { onTrue: () => one, onFalse: () => many })

/** The issues of a schema's refusal, one per refused value: its path, as keys and
 * indexes, and the schema's message. What `InvalidActionInput`, `InvalidRouteParams`
 * and `InvalidSearch` carry as `issues`.
 *
 * @since 0.1.0
 * @category Errors
 */
export const validationIssues = (issue: SchemaIssue.Issue): typeof ValidationIssues.Type =>
  formatIssues(issue).issues.map((item) => ({
    path: (item.path ?? []).map(stepOf),
    message: item.message,
  }))

/** A synchronous address builder could not run the encoder to completion.
 *
 * @since 0.1.0
 * @category Errors
 */
export class HrefEncoderError
  extends /*#__PURE__*/ Schema.TaggedError<HrefEncoderError>()("HrefEncoderError", {
    path: Schema.String,
    asynchronous: Schema.Boolean,
  })
{
  override get message() {
    return Bool.match(this.asynchronous, {
      onTrue: () => "This address needs an asynchronous encoder. Use route.link().",
      onFalse: () => "The address encoder failed.",
    })
  }
}

/** A link asked for a route the app's tree does not mount: one of another app, or none.
 *
 * @since 0.1.0
 * @category Errors
 */
export class RouteNotMounted
  extends /*#__PURE__*/ Schema.TaggedError<RouteNotMounted>()("RouteNotMounted", {
    routeId: /*#__PURE__*/ Schema.UndefinedOr(RouteId),
  })
{
  override get message() {
    return `Route ${this.routeId ?? "(unnamed)"} is not in this app's tree: it has no address.`
  }
}

/** The app's tree cannot be made: two pages claim the same URLs, a path's params are
 * not its route's, or a route is mounted twice. Each is said with the routes and the
 * paths it is about.
 *
 * @since 0.1.0
 * @category Errors
 */
export class InvalidTree
  extends /*#__PURE__*/ Schema.TaggedError<InvalidTree>()("InvalidTree", {
    /** Pages whose paths claim the same URLs, whatever their params are named. */
    collisions: /*#__PURE__*/ Schema.Array(
      /*#__PURE__*/ Schema.Struct({
        routeIds: /*#__PURE__*/ Schema.Array(Schema.String),
        paths: /*#__PURE__*/ Schema.Array(Schema.String),
      }),
    ),
    /** Routes whose path names other params than their schema. */
    params: /*#__PURE__*/ Schema.Array(
      /*#__PURE__*/ Schema.Struct({
        routeId: Schema.String,
        path: Schema.String,
        pathParams: /*#__PURE__*/ Schema.Array(Schema.String),
        routeParams: /*#__PURE__*/ Schema.Array(Schema.String),
      }),
    ),
    /** Routes mounted more than once: a link to one could not say where. */
    repeated: /*#__PURE__*/ Schema.Array(Schema.String),
    /** A single query field cannot be encoded by two different codecs on a branch. */
    search: /*#__PURE__*/ Schema.optionalKey(
      /*#__PURE__*/ Schema.Struct({ field: Schema.String, layout: RouteId, route: RouteId }),
    ),
  })
{
  override get message() {
    const said = [
      ...this.collisions.map(
        ({ paths, routeIds }) => `${routeIds.join(" and ")} claim the same URLs (${paths.join(", ")})`,
      ),
      ...this.params.map(
        ({ path, pathParams, routeId, routeParams }) =>
          `${routeId} is at ${path}, which names [${pathParams.join(", ")}], and its schema names [${routeParams.join(", ")}]`,
      ),
      ...this.repeated.map((routeId) => `${routeId} is mounted more than once`),
      ...(this.search
        ? [`${this.search.layout} and ${this.search.route} must share the same search codec for ${this.search.field}`]
        : []),
    ]
    return `The route tree is not valid: ${said.join("; ")}.`
  }
}

/** A route matched, but its params schema refused the segments.
 *
 * @since 0.1.0
 * @category Errors
 */
export class InvalidRouteParams
  extends /*#__PURE__*/ Schema.TaggedError<InvalidRouteParams>()("InvalidRouteParams", {
    path: Schema.String,
    fields: /*#__PURE__*/ Schema.Array(Schema.String),
    issues: /*#__PURE__*/ Schema.optional(ValidationIssues),
  })
{
  override get message() {
    const noun = counted(this.fields.length, "parameter", "parameters")
    return `The URL is not valid. Check the ${noun} ${this.fields.join(", ")}.`
  }
}

/** A route matched, but its `search` schema refused the query. Drawn like
 * `InvalidRouteParams`, in the route's error view: the address is not one the route has.
 *
 * @since 0.1.0
 * @category Errors
 */
export class InvalidSearch
  extends /*#__PURE__*/ Schema.TaggedError<InvalidSearch>()("InvalidSearch", {
    path: Schema.String,
    fields: /*#__PURE__*/ Schema.Array(Schema.String),
    issues: /*#__PURE__*/ Schema.optional(ValidationIssues),
  })
{
  override get message() {
    const noun = counted(this.fields.length, "field", "fields")
    return `The URL's query is not valid. Check the ${noun} ${this.fields.join(", ")}.`
  }
}

const messageOf = (error: unknown): string =>
  Option.match(Option.liftPredicate(error, Predicate.hasProperty("message")), {
    onSome: (said) => String(said.message),
    onNone: () => String(error),
  })

/** A route's loader failed with an error it declared, kept as `error`. The
 * constructor preserves the error's type; decoded at the schema boundary, it is `unknown`.
 *
 * @since 0.1.0
 * @category Errors
 */
export class LoadFailed<E = unknown>
  extends /*#__PURE__*/ Schema.TaggedError<LoadFailed<unknown>>()("LoadFailed", {
    routeId: RouteId,
    error: Schema.Unknown,
  })
{
  declare readonly error: E

  constructor(
    props: { readonly _tag?: "LoadFailed"; readonly routeId: RouteId; readonly error: E },
    options?: Schema.MakeOptions,
  ) {
    super(props, options)
  }

  override get message() {
    return messageOf(this.error)
  }
}

export { LoadFailed as LoadFailedSchema }

/** The loader died: a bug, not an expected failure. The cause is kept whole, and only
 * a real `Cause` decodes as one.
 *
 * @since 0.1.0
 * @category Errors
 */
export class LoadDefect
  extends /*#__PURE__*/ Schema.TaggedError<LoadDefect>()("LoadDefect", {
    routeId: RouteId,
    cause: /*#__PURE__*/ Schema.Cause(Schema.Unknown, Schema.Unknown),
  })
{
  /** The public defect represented by a server payload's bare Defect marker. */
  static fromServer(routeId: RouteId): LoadDefect {
    return new LoadDefect({ routeId, cause: Cause.die("The server could not load this screen.") })
  }

  override get message() {
    return "Something went wrong loading this page."
  }
}

/** Why a load failed, as a schema: what decodes it, its expected error `unknown`.
 *
 * @since 0.1.0
 * @category Errors
 */
export const LoadError = /*#__PURE__*/ Schema.Union([LoadFailed, LoadDefect])
/** Why a load failed, with the loader's own error type: the schema's type, typed by
 * the route (a schema cannot carry the app's type parameter).
 *
 * @since 0.1.0
 * @category Errors
 */
export type LoadError<E> = LoadFailed<E> | LoadDefect

/** What a renderer needed to draw a route could not be had (a view's module that
 * did not load). Kept at the origin like a load error when the navigation can wait:
 * the URL does not move, and a retry finds whatever data is still fresh. One that
 * cannot (Back, a reload, an `immediate` commit) takes the screen as a failure.
 *
 * @since 0.1.0
 * @category Errors
 */
export class ViewUnavailable
  extends /*#__PURE__*/ Schema.TaggedError<ViewUnavailable>()("ViewUnavailable", {
    routeId: RouteId,
    /** Why, as the renderer said it. */
    reason: Schema.String,
    /** What the import failed with, as it came: kept to tell what went wrong. */
    cause: /*#__PURE__*/ Schema.optional(/*#__PURE__*/ Schema.Defect()),
  })
{
  override get message() {
    return "This page could not be prepared."
  }
}

/** A navigation started with `router.navigate` that never took the screen:
 * another navigation replaced it, or the browser stopped it.
 *
 * @since 0.1.0
 * @category Errors
 */
export class NavigationAborted
  extends /*#__PURE__*/ Schema.TaggedError<NavigationAborted>()("NavigationAborted", {
    href: Schema.String,
    /** `blocked`: a blocker (`router.block`) refused it before it started. */
    reason: /*#__PURE__*/ Schema.optionalKey(/*#__PURE__*/ Schema.Literals(["blocked"])),
  })
{
  override get message() {
    return this.reason === "blocked"
      ? `The navigation to ${this.href} was refused by a blocker before it started.`
      : `The navigation to ${this.href} was aborted before its screen was committed.`
  }
}

/** `router.navigate` was given something that is no address, even read against the
 * current one.
 *
 * @since 0.2.0
 * @category Errors
 */
export class InvalidHref
  extends /*#__PURE__*/ Schema.TaggedError<InvalidHref>()("InvalidHref", {
    href: Schema.String,
  })
{
  override get message() {
    return `${this.href} is not an address the router can navigate to.`
  }
}

/** An action failed with an error it declared, kept as `error`. The constructor
 * preserves the error's type; decoded at the schema boundary, it is `unknown`.
 *
 * @since 0.1.0
 * @category Errors
 */
export class ActionFailed<E = unknown>
  extends /*#__PURE__*/ Schema.TaggedError<ActionFailed<unknown>>()("ActionFailed", {
    intent: Schema.String,
    error: Schema.Unknown,
  })
{
  declare readonly error: E

  constructor(
    props: { readonly _tag?: "ActionFailed"; readonly intent: string; readonly error: E },
    options?: Schema.MakeOptions,
  ) {
    super(props, options)
  }

  override get message() {
    return messageOf(this.error)
  }
}

export { ActionFailed as ActionFailedSchema }

const branchFailure = {
  intent: Schema.String,
  routeId: RouteId,
  error: Schema.Unknown,
}

/** A guard of the action or an enclosing layout refused the submitted operation.
 *
 * @since 0.1.0
 * @category Errors
 */
export class ActionGuardFailed
  extends /*#__PURE__*/ Schema.TaggedError<ActionGuardFailed>()("ActionGuardFailed", branchFailure)
{
  override get message() {
    return messageOf(this.error)
  }
}

/** Access was granted but a required route Layer could not be acquired.
 *
 * @since 0.1.0
 * @category Errors
 */
export class ActionProviderFailed
  extends /*#__PURE__*/ Schema.TaggedError<ActionProviderFailed>()("ActionProviderFailed", branchFailure)
{
  override get message() {
    return messageOf(this.error)
  }
}

/** A guard of the action's branch redirected it: the action did not run, and the
 * router navigates to `href` instead.
 *
 * @since 0.1.0
 * @category Errors
 */
export class ActionRedirected
  extends /*#__PURE__*/ Schema.TaggedError<ActionRedirected>()("ActionRedirected", {
    intent: Schema.String,
    href: Schema.String,
  })
{
  override get message() {
    return this.href
  }
}

/** The form's fields did not fit the action's input schema: each refused field, by path.
 *
 * @since 0.1.0
 * @category Errors
 */
export class InvalidActionInput
  extends /*#__PURE__*/ Schema.TaggedError<InvalidActionInput>()("InvalidActionInput", {
    issues: ValidationIssues,
    intent: Schema.String,
    issue: Schema.String,
  })
{
  override get message() {
    return `The form is not valid: ${this.issue}`
  }
}

/** The request that carried the submission to the server did not come back with an
 * answer the form declared: the network failed, or the server answered otherwise.
 *
 * @since 0.2.0
 * @category Errors
 */
export class ActionRequestFailed
  extends /*#__PURE__*/ Schema.TaggedError<ActionRequestFailed>()("ActionRequestFailed", {
    intent: Schema.String,
    /** The HTTP status, or 0 when no response came. */
    status: Schema.Number,
    message: Schema.String,
  }) {}

/** The action died: a bug, not an expected failure.
 *
 * @since 0.1.0
 * @category Errors
 */
export class ActionDefect
  extends /*#__PURE__*/ Schema.TaggedError<ActionDefect>()("ActionDefect", {
    intent: Schema.String,
    cause: /*#__PURE__*/ Schema.Cause(Schema.Unknown, Schema.Unknown),
  })
{
  override get message() {
    return "Something went wrong saving the change."
  }
}

/** Why an action failed, as a schema: what decodes it, its expected error `unknown`.
 *
 * @since 0.1.0
 * @category Errors
 */
export const ActionError = /*#__PURE__*/ Schema.Union([
  ActionFailed,
  InvalidActionInput,
  ActionRequestFailed,
  ActionDefect,
  ActionGuardFailed,
  ActionProviderFailed,
  ActionRedirected,
])
/** Why an action failed, with its own error type: the schema's, typed by the action.
 *
 * @since 0.1.0
 * @category Errors
 */
export type ActionError<E> = ActionFailed<E> | Exclude<typeof ActionError.Type, ActionFailed<unknown>>

/**
 * A declaration TypeScript accepted but the framework cannot use. Declaration
 * APIs run synchronously and throw this tagged error where the app declares it.
 *
 * @since 0.1.0
 * @category Errors
 */
export class InvalidDeclaration
  extends /*#__PURE__*/ Schema.TaggedError<InvalidDeclaration>()("InvalidDeclaration", {
    /** What was declared: the API that refused it. */
    api: /*#__PURE__*/ Schema.Literals([
      "Route.define",
      "Route.tree",
      "App.layout",
      "Query.define",
      "Query.Service",
      "Query.endpoint",
      "FormAction.define",
      "ServerActions.bind",
      "ServerActions.forPage",
      "ServerActions.service",
      "ServerActions.handler",
    ]),
    /** What is wrong with it. */
    reason: /*#__PURE__*/ Schema.Literals([
      "not-a-route",
      "not-a-tree",
      "outside-layout",
      "empty-child-path",
      "incompatible-param",
      "empty-layout",
      "path-not-same-origin",
      "path-not-static",
      "redacted-schema",
      "not-a-binding",
      "no-forms",
      "unknown-intent",
      "missing-handler",
      "contract-mismatch",
      "duplicate-binding",
      "not-a-service",
      "invalid-error-status",
    ]),
    /** What it is about: a path, an intent, a route's id. */
    subject: Schema.String,
  })
{
  override get message() {
    const said = {
      "not-a-route": "is not the descriptor Route.define returns",
      "not-a-tree": "is not a tree made with Route.tree",
      "outside-layout": "must use the layout path or a path below it",
      "empty-child-path": "adds an empty segment. Use the exact layout path for its index",
      "incompatible-param": "must reuse the layout's parameter schema",
      "empty-layout": "must contain at least one page",
      "path-not-same-origin": "needs an absolute same-origin path",
      "path-not-static": "needs a static path without route parameters or wildcards",
      "redacted-schema": "cannot send a Redacted schema",
      "not-a-binding": "is not a binding made with ServerActions.bind",
      "no-forms": "needs form contracts declared in the page's actions object",
      "unknown-intent": "is not a form declared on this page",
      "missing-handler": "needs a server handler",
      "contract-mismatch": "does not match the contract its route declares",
      "duplicate-binding": "has more than one binding",
      "not-a-service":
        "is not an endpoint of a Query.Service, so the browser has no layer to read it with. Export only Query.Service endpoints as queries",
      "invalid-error-status":
        "annotates an error with an httpApiStatus that is not an integer from 400 to 599. A declared error answers with a client or server error status",
    }[this.reason]
    return `${this.api}: ${this.subject} ${said}.`
  }
}
