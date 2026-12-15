// @vitest-environment happy-dom
// C18: Typed server-to-client public configuration backed by an Effect Schema.
import { Effect, Exit, Layer, Schema, Scope } from "effect"
import { expect, it } from "vitest"
import { Query, Route } from "../../src"
import * as Navigation from "../../src/navigation"
import * as Caches from "../../src/cache"
import { ServerRouter } from "../../src/server"
import { InvalidPublicConfig, Page, PublicConfig, WebRouter } from "../../src/web"
import { testCache } from "../support/defaults"
import { headless } from "../support/headless"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"

class AppConfig extends PublicConfig.Service<AppConfig>()(
  "test/public-config/AppConfig",
  Schema.Struct({
    apiOrigin: Schema.String,
    region: Schema.Literals(["us", "eu"]),
  }),
) {}

class FeatureFlags extends PublicConfig.Service<FeatureFlags>()(
  "test/public-config/FeatureFlags",
  Schema.Struct({
    beta: Schema.Boolean,
  }),
) {}

const built = <A, E>(layer: Layer.Layer<A, E>) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make()
    const context = yield* Layer.buildWithScope(layer, scope)
    return { context, close: Scope.close(scope, Exit.void) }
  })

it("ships Schema-encoded config in SSR payload and provides it as a Layer on the client", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const labelQ = Query.define("test/public-config/label", {
        success: Schema.String,
        fetch: () => Effect.succeed("ok"),
      })
      const home = Route.define({ id: "home", query: () => Route.query(labelQ, {}) })

      const OriginBadge = Page.component(
        { uses: { config: AppConfig, flags: FeatureFlags } },
        (_props: {}, { config, flags }, ui) =>
          ui.el(
            "span",
            { "data-origin": config.apiOrigin, "data-beta": String(flags.beta) },
            `${config.region}:${config.apiOrigin}`,
          ),
      )

      const site = WebRouter.define({
        router: routerOf([{ path: "/", route: home }]),
        pages: {
          home: { views: { ready: Page.template(home, (_page, ui) => ui.el("div", {}, OriginBadge(ui, {}))) } },
        },
      })

      const handle = served(
        ServerRouter.handler(site, {
          cache: testCache,
          requestLayer: () =>
            Layer.mergeAll(
              AppConfig.layer({ apiOrigin: "https://api.example.com", region: "eu" }),
              FeatureFlags.layer({ beta: true }),
            ),
          config: (request) => [
            AppConfig.encode({ apiOrigin: `https://api.${new URL(request.url).host}`, region: "eu" }),
            FeatureFlags.encode({ beta: true }),
          ],
        }),
        DocumentShell.layer(
          "<!doctype html><html><body><main><!--router-view--></main><!--router-tail--></body></html>",
        ),
      )

      const response = yield* Effect.provide(handle(new Request("https://app.test/")), headless)
      const html = yield* Effect.promise(() => response.text())
      const parsed = new DOMParser().parseFromString(html, "text/html")
      document.body.innerHTML = parsed.body.innerHTML
      const root = document.querySelector("main")!

      // Client decodes both configs directly from the document's SSR payload as standard Effect Layers.
      const mounted = yield* built(
        Layer.provide(
          WebRouter.layer(site, { root, hydrate: true }).pipe(
            Layer.provide(
              Layer.mergeAll(PublicConfig.fromDocument(AppConfig), PublicConfig.fromDocument(FeatureFlags)),
            ),
            Layer.provide(
              WebRouter.platform({ cache: Caches.memory, navigation: Navigation.layerMemory("https://app.test/") }),
            ),
          ),
          headless,
        ),
      )

      yield* Effect.promise(() =>
        expect.poll(() => root.querySelector("[data-origin]")?.textContent).toBe("eu:https://api.app.test"),
      )
      expect(root.querySelector("[data-origin]")?.getAttribute("data-beta")).toBe("true")

      yield* mounted.close
      document.body.replaceChildren()
    }),
  ))

it("ships public config on 404 client-only responses too", async () => {
  const home = Route.define({ id: "home", load: () => Effect.succeed("ok") })
  const site = WebRouter.define({
    router: routerOf([{ path: "/", route: home }]),
    pages: { home: { views: { ready: Page.template(home, (page, ui) => ui.el("p", {}, page.data)) } } },
  })
  const handle = served(
    ServerRouter.handler(site, {
      cache: testCache,
      config: AppConfig.encode({ apiOrigin: "https://api.test", region: "us" }),
    }),
    DocumentShell.layer("<!doctype html><html><body><main><!--router-view--></main><!--router-tail--></body></html>"),
  )
  const response = await Effect.runPromise(Effect.provide(handle(new Request("https://app.test/missing")), headless))
  expect(response.status).toBe(404)
  const parsed = new DOMParser().parseFromString(await response.text(), "text/html")
  const config = await Effect.runPromise(PublicConfig.read(AppConfig, { document: parsed }))
  expect(config).toEqual({ apiOrigin: "https://api.test", region: "us" })
})

it("fails with typed InvalidPublicConfig when missing or invalid against its Schema", async () => {
  // Missing payload
  const emptyDoc = new DOMParser().parseFromString("<!doctype html><html><body></body></html>", "text/html")
  const missingExit = await Effect.runPromiseExit(PublicConfig.read(AppConfig, { document: emptyDoc }))
  expect(Exit.isFailure(missingExit)).toBe(true)
  if (Exit.isFailure(missingExit)) {
    const err = missingExit.cause.reasons[0]
    expect(err?._tag).toBe("Fail")
    if (err?._tag === "Fail") {
      expect(err.error).toBeInstanceOf(InvalidPublicConfig)
      expect(err.error.reason).toBe("Missing")
    }
  }

  // Invalid shape against Schema (`region: "mars"` is not in `"us" | "eu"`)
  const badExit = await Effect.runPromiseExit(
    AppConfig.fromPayload({
      config: { [AppConfig.key]: { apiOrigin: "https://api.test", region: "mars" } },
    }),
  )
  expect(Exit.isFailure(badExit)).toBe(true)
  if (Exit.isFailure(badExit)) {
    const err = badExit.cause.reasons[0]
    expect(err?._tag).toBe("Fail")
    if (err?._tag === "Fail") {
      expect(err.error).toBeInstanceOf(InvalidPublicConfig)
      expect(err.error.reason).toBe("DecodeFailed")
    }
  }
})

it("round-trips public configuration through JSON, including bigint and null", async () => {
  class Limits extends PublicConfig.Service<Limits>()("test/limits", Schema.BigInt) {}
  class Optional extends PublicConfig.Service<Optional>()("test/optional", Schema.NullOr(Schema.String)) {}
  const { value } = await Effect.runPromise(Limits.encodeEffect(9007199254740993n))
  expect(value).toBe("9007199254740993")
  expect(await Effect.runPromise(Limits.fromPayload({ config: { [Limits.key]: value } }))).toBe(9007199254740993n)
  expect(
    await Effect.runPromise(Optional.fromPayload({ config: { [Optional.key]: Optional.encode(null).value } })),
  ).toBeNull()
})
