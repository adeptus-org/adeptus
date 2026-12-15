import { Effect, Schema } from "effect"
import { expectTypeOf } from "vitest"
import { FormAction, Query, Route } from "../../src"
import { ServerActions } from "../../src/server"
import { Page } from "../../src/web"

// The status of a declared error is a typed annotation of its schema, the key Effect's
// HttpApi reads: a number, on a class or on any schema.
expectTypeOf<Schema.Annotations.Augment["httpApiStatus"]>().toEqualTypeOf<number | undefined>()

class NotFound extends Schema.TaggedError<NotFound>()("NotFound", { id: Schema.String }, { httpApiStatus: 404 }) {}
const Taken = Schema.Literal("taken").annotate({ httpApiStatus: 409 })

// @ts-expect-error A status is a number.
Schema.String.annotate({ httpApiStatus: "404" })
// @ts-expect-error A class's status is a number too.
export class Wrong extends Schema.TaggedError<Wrong>()("Wrong", {}, { httpApiStatus: "404" }) {}

// An annotated schema keeps its type: it is the error a query, route or form declares.
const Lookup = Query.define("types/error-status", {
  args: { id: Schema.String },
  success: Schema.String,
  error: Schema.Union([NotFound, Taken]),
  fetch: ({ id }) => (id ? Effect.succeed(id) : Effect.fail(new NotFound({ id }))),
})
expectTypeOf(Lookup.error.Type).toEqualTypeOf<NotFound | "taken">()
const rename = FormAction.define({
  input: Schema.Struct({ title: Schema.String }),
  success: Schema.String,
  error: Taken,
})
expectTypeOf(rename.error.Type).toEqualTypeOf<"taken">()

// The status is the schema's: no route, page or binding maps it.
Route.define({
  id: "types/no-route-status",
  query: () => Route.query(Lookup, { id: "" }),
  // @ts-expect-error A route has no errorStatus.
  errorStatus: () => 404,
})
const editor = Page.define({
  path: "/types/error-status",
  actions: { rename },
  // @ts-expect-error A page has no errorStatus.
  errorStatus: () => 404,
  view: (page, ui) => ui.el("button", page.intent("rename")),
})
// @ts-expect-error A binding has no errorStatus.
ServerActions.bind(editor, "rename", () => Effect.fail("taken" as const), { errorStatus: () => 409 })
