import * as Cloudflare from "@alchemy.run/cloudflare"
import { Effect, Layer, Schema } from "effect"
import { HttpServerRequest, HttpServerResponse } from "effect/http"
import { Query, Route, Session } from "@adeptus/core"
import { App, Page } from "@adeptus/core/web"
import { DocumentShell, ServerRouter } from "@adeptus/core/server"
import * as Templates from "@adeptus/core/renderer/template"
import { compatibilityDate } from "./config.ts"

export const database = Cloudflare.D1.Database("Catalog", { migrations: "./migrations" })

class Revision extends Query.Service<Revision>()("catalog/Revision", {
  success: Schema.String,
  error: Schema.String,
}) {}

const revision = Page.define({
  path: "/",
  query: () => Route.query(Revision, {}),
  view: (page, { el }) => el("h1", {}, "D1 · " + page.data),
})
const app = App.define({ pages: [revision] })
const platform = Layer.mergeAll(
  Session.anonymous,
  Templates.layer,
  DocumentShell.layer(
    '<!doctype html><html lang="en"><head><title>Catalog</title></head><body><main><!--router-view--></main><!--router-tail--></body></html>',
  ),
)

/** This Worker renders a single HTML document directly in Alchemy's Effect runtime. */
export default class Native extends Cloudflare.Worker<Native>()(
  "Native",
  { main: import.meta.url, compatibility: { date: compatibilityDate } },
  Effect.gen(function* () {
    const db = yield* Cloudflare.D1.QueryDatabase(database)
    const handle = ServerRouter.handler(app, {
      requestLayer: () =>
        Revision.toLayer(() =>
          db
            .prepare("SELECT revision FROM catalog_revision")
            .first("revision")
            .pipe(
              Effect.flatMap(Schema.decodeUnknownEffect(Schema.String)),
              Effect.mapError(() => "Missing catalog revision"),
            ),
        ),
    })
    return {
      fetch: Effect.gen(function* () {
        const request = yield* HttpServerRequest.toWeb(yield* HttpServerRequest.HttpServerRequest)
        return HttpServerResponse.fromWeb(yield* handle(request))
      }).pipe(Effect.provide(platform), Effect.orDie),
    }
  }).pipe(Effect.provide(Cloudflare.D1.QueryDatabaseBinding)),
) {}
