import { Effect, Predicate, Schema, Option } from "effect"
import type { Codec } from "../cache/CacheContract"
import type { ResultContract } from "../ResultContract"
import type { Values } from "./Schemas"
import type { Invalidated } from "../query/RouteQuery"
import type { FormRequestError } from "./FormAction"

/** A form's fields, by name, as an action receives them before its own schema.
 *
 * @since 0.1.0
 * @category Actions
 */
export const FormFields = /*#__PURE__*/ Schema.Record(Schema.String, Schema.String)
export type FormFields = typeof FormFields.Type

/** The input codec sees text fields. Files remain available in the original FormData. */
export const formFields = (form: FormData): FormFields =>
  Object.fromEntries(
    Array.from(form).filter(
      (entry): entry is [string, string] => entry[0] !== "intent" && Predicate.isString(entry[1]),
    ),
  )

/** The intent a posted form names, if it names one. */
export const intentOf = (formData: FormData): Option.Option<string> =>
  Option.liftPredicate(formData.get("intent"), Predicate.isString)

/** The form a code-run action posts: its fields and its intent. */
export const formOf = (intent: string, fields: FormFields): FormData => {
  const formData = new FormData()
  for (const [name, value] of Object.entries(fields)) formData.set(name, value)
  formData.set("intent", intent)
  return formData
}

export const contractOf = Symbol("adeptus/FormAction")

/** The shared codecs are also the identity of a native/enhanced form contract. */
export interface FormContract extends ResultContract<Codec, Codec> {
  readonly input: Schema.Codec<unknown, ActionFields>
}
export const formContractOf = (spec: {
  readonly [contractOf]?: FormContract
  readonly input?: unknown
  readonly success?: unknown
  readonly error?: unknown
}): FormContract | undefined => {
  const contract = spec[contractOf]
  return contract && contract.input === spec.input && contract.success === spec.success && contract.error === spec.error
    ? contract
    : undefined
}

/** One field the form's input schema refused: its path (the field's name first) and why. */
export const FieldIssue = /*#__PURE__*/ Schema.Struct({
  path: /*#__PURE__*/ Schema.Array(/*#__PURE__*/ Schema.Union([Schema.String, Schema.Number])),
  message: Schema.String,
})
export type FieldIssue = typeof FieldIssue.Type

/**
 * How a submission of one action went:
 *
 * - `Idle`: none sent from this page.
 * - `Pending`: on its way.
 * - `Succeeded`: made, with the action's decoded `result`.
 * - `Invalid`: the fields did not fit the action's input schema; `issues` lists each
 *   refused field, by its path (the field's name first), and why.
 * - `Refused`: the action ran and refused with its own declared `error`, typed.
 * - `Failed`: anything else (the request did not come back, a guard refused it, a
 *   defect), with only a `message` to tell.
 *
 * Every state but `Idle` has the fields as they were sent in `input`.
 *
 * @since 0.1.0
 * @category Actions
 */
export const ActionStatus = <S extends Schema.Top, E extends Schema.Top>(result: S, error: E) =>
  Schema.TaggedUnion({
    Idle: {},
    Pending: { input: FormFields },
    Succeeded: { input: FormFields, result },
    Invalid: { input: FormFields, issues: Schema.Array(FieldIssue) },
    Refused: { input: FormFields, error },
    Failed: { input: FormFields, message: Schema.String },
  })
/** A submission's status, typed by the action's result `A` and its declared error `E`. */
export type ActionStatus<A, E = unknown> = ReturnType<typeof ActionStatus<Schema.Schema<A>, Schema.Schema<E>>>["Type"]

/** The issues of one field of an invalid submission: the field `name`, or its nested paths. */
export const issuesOf = (issues: ReadonlyArray<FieldIssue>, name: string): ReadonlyArray<FieldIssue> =>
  issues.filter((issue) => issue.path[0] === name)

/**
 * A change the route's page sends, from a native `<form method="post">` whose
 * submitter (or a field) is named `intent` with the action's name as its value.
 * The router hears it in the `navigate` event and runs the action instead of
 * navigating. The URL stays in place unless the action requests a redirect.
 *
 * - `input` decodes the form's fields (all but `intent`) with a schema.
 * - `optimistic` is what the route's data looks like once the change is made: shown
 *   at once over what the screen shows of that key (its page and its layouts), never
 *   written to the store. Taken back alone if the change fails, without undoing
 *   another change made meanwhile; kept once it is made, until the screen loads again.
 * - `run` makes the change: its error is typed, and reaches the view.
 * - `invalidates` names what else the change made old: a query (every entry of it), a
 *   query with its arguments (`Route.query(ProjectById, { id })`, that entry), or by
 *   name a tag that routes and queries give their data (`projects`) or a key. What of it is on
 *   screen is loaded again at once, and only that; the rest is loaded again before it
 *   is drawn next. Omit it to revalidate the screen and the queries read to
 *   build it. Return [] to skip additional invalidation. An optimistic action
 *   always reconciles its own key.
 */
export interface ActionSpec<Params, Data, I, A, E, R, Search = {}> {
  readonly [contractOf]?: FormContract
  /** Decodes the form's fields, which are text: its encoded side is strings by name. */
  readonly input?: Schema.Codec<I, ActionFields> | undefined
  readonly optimistic?: ((context: { readonly input: I; readonly data: Data }) => Data) | undefined
  readonly run: (context: {
    readonly input: I
    readonly params: Params
    readonly search: Search
    readonly formData: FormData
    readonly url: URL
    readonly intent: string
  }) => Effect.Effect<A, E, R>
  /** Omit to revalidate the screen and its nested reads after success.
   * Return targets to expire them and their dependents, or [] to skip
   * additional invalidation. Optimistic updates reconcile their own key. */
  readonly invalidates?:
    | ((context: {
        readonly input: I
        readonly params: Params
        readonly search: Search
        readonly result: A
      }) => ReadonlyArray<Invalidated>)
    | undefined
}

/** A form has been decoded with this action's schema. Its callbacks close over
 * that input, and invalidation also closes over the result of the same run. */
interface PreparedAction<Data, A, E, R> {
  readonly optimistic?: ((data: Data) => Data) | undefined
  /** `invalidates`: None for an action that names nothing (it has none). */
  readonly run: Effect.Effect<
    { readonly result: A; readonly invalidates: () => Option.Option<ReadonlyArray<Invalidated>> },
    E,
    R
  >
}

const prepareAction = Symbol("adeptus/prepareAction")
interface ActionAddress<Params, Search> {
  readonly url: URL
  readonly intent: string
  readonly params: Params
  readonly search: Search
  readonly formData: FormData
  /** Its text fields, one value by name: what a schema-less action receives. */
  readonly fields: FormFields
}

/** Only the action builder can create one. Its route context is checked again
 * if a previously built action is reused on a different route. */
export interface BuiltAction<Params, Data, Search, A, E, R> {
  readonly [contractOf]?: FormContract | undefined
  readonly [prepareAction]: (
    at: ActionAddress<Params, Search>,
  ) => Effect.Effect<PreparedAction<Data, A, E, R>, Schema.SchemaError>
}
interface AnyAction {
  readonly [prepareAction]: (at: never) => Effect.Effect<unknown, Schema.SchemaError>
}
export type Actions = Readonly<Record<string, AnyAction>>
export type ActionsFor<P, D, S> = Readonly<Record<string, BuiltAction<P, D, S, unknown, unknown, unknown>>>

export const prepareFormAction = <A, E, R>(
  action: BuiltAction<Values, unknown, Values, A, E, R>,
  at: ActionAddress<Values, Values>,
) => action[prepareAction](at)

/** What an action's `run` receives: what its schema decodes the form's fields to,
 * or, with no schema, the fields as they came, strings by name. Worked out from the
 * schema alone, so `run` cannot claim the fields are anything else. */
export type ActionInput<S> = S extends Schema.Codec<infer I, infer _Encoded> ? I : FormFields

/** One value a form sends under a name: text, or a file. */
export const FieldValue = /*#__PURE__*/ Schema.Union([Schema.String, Schema.File])
export type FieldValue = typeof FieldValue.Type

/** What an action's schema decodes from: a form's fields, by name. A name sent once
 * holds its value, text or a file; a name sent more than once (checkboxes, a multiple
 * select, a file input with `multiple`) holds them all, in order. `FormAction.many`
 * decodes either as a list.
 *
 * @since 0.1.0
 * @category Actions
 */
export const ActionFields = /*#__PURE__*/ Schema.Record(
  Schema.String,
  /*#__PURE__*/ Schema.UndefinedOr(/*#__PURE__*/ Schema.Union([FieldValue, /*#__PURE__*/ Schema.Array(FieldValue)])),
)
export type ActionFields = typeof ActionFields.Type

/** A posted form's fields, but its `intent`, as an action's schema decodes them. */
export const actionFields = (form: FormData): ActionFields =>
  Object.fromEntries(
    [...new Set(form.keys())]
      .filter((name) => name !== "intent")
      .map((name) => {
        const all = form.getAll(name)
        return [name, all.length === 1 ? all[0] : all]
      }),
  )

export interface ActionBuilder<Params, Data, Search = {}> {
  readonly action: <
    S extends Schema.Codec<unknown, ActionFields> | undefined = undefined,
    A = unknown,
    E = never,
    R = never,
  >(
    spec: ActionSpec<Params, Data, ActionInput<S>, A, E, R, Search> & { readonly input?: S },
  ) => BuiltAction<Params, Data, Search, A, E, R>
}

/** The compiler keeps the input decoder and callbacks together here, before the
 * route goes into the tree's heterogeneous table. */
export function buildAction<
  P,
  D,
  Q,
  S extends Schema.Codec<unknown, ActionFields> | undefined = undefined,
  A = unknown,
  E = never,
  R = never,
>(spec: ActionSpec<P, D, ActionInput<S>, A, E, R, Q> & { readonly input?: S }): BuiltAction<P, D, Q, A, E, R>
export function buildAction<P, D, Q, I, A, E, R>(
  options:
    | (ActionSpec<P, D, I, A, E, R, Q> & { readonly input: Schema.Codec<I, ActionFields> })
    | (ActionSpec<P, D, FormFields, A, E, R, Q> & { readonly input?: undefined }),
): BuiltAction<P, D, Q, A, E, R> {
  const spec = { ...options }
  const bind = <Input>(
    action: ActionSpec<P, D, Input, A, E, R, Q>,
    input: Input,
    at: ActionAddress<P, Q>,
  ): PreparedAction<D, A, E, R> => {
    const { params, search, formData } = at
    const { optimistic } = action
    return {
      optimistic: optimistic && ((data) => optimistic({ input, data })),
      run: Effect.suspend(() => action.run({ input, params, search, formData, url: at.url, intent: at.intent })).pipe(
        Effect.map((result) => ({
          result,
          invalidates: () =>
            Option.map(Option.fromUndefinedOr(action.invalidates), (named) => named({ input, params, search, result })),
        })),
      ),
    }
  }
  const built: BuiltAction<P, D, Q, A, E, R> = {
    [contractOf]: formContractOf(spec),
    [prepareAction]: (at) =>
      spec.input === undefined
        ? Effect.succeed(bind(spec, at.fields, at))
        : Effect.map(Schema.decodeUnknownEffect(spec.input, { errors: "all" })(actionFields(at.formData)), (input) =>
            bind(spec, input, at),
          ),
  }
  return Object.freeze(built)
}

type RunOf<Action> = Action extends AnyAction
  ? Effect.Success<ReturnType<Action[typeof prepareAction]>> extends { readonly run: infer Run }
    ? Run
    : never
  : never
export type ActionServices<Acts> = Effect.Services<RunOf<Acts[keyof Acts]>>
export type ActionErrorOf<Rt> = Rt extends { readonly "~types": { readonly actions: infer Acts } }
  ? Exclude<Effect.Error<RunOf<Acts[keyof Acts]>>, FormRequestError>
  : unknown

/** The actions a route declares, by name.
 *
 * @since 0.1.0
 * @category Actions
 */
export type ActionsOf<Rt> = Rt extends { readonly "~types": { readonly actions: infer Acts } }
  ? Acts
  : ActionsFor<Values, unknown, Values>
/** The names of a route's actions: what a form sends as `intent`.
 *
 * @since 0.1.0
 * @category Actions
 */
export type IntentOf<Rt> = keyof ActionsOf<Rt> & string
/** What one action of a route gives when it is made.
 *
 * @since 0.1.0
 * @category Actions
 */
export type ActionResultOf<Rt, K extends IntentOf<Rt>> =
  Effect.Success<RunOf<ActionsOf<Rt>[K]>> extends { readonly result: infer A } ? A : never
/** What one action of a route refuses with, as its `run` says: its own declared error.
 * A request that does not come back is none of the action's (`ActionRequestFailed`).
 *
 * @since 0.1.0
 * @category Actions
 */
export type ActionFailureOf<Rt, K extends IntentOf<Rt>> = Exclude<
  Effect.Error<RunOf<ActionsOf<Rt>[K]>>,
  FormRequestError
>
