import { expectTypeOf } from "vitest"
import { type ServerEntryOptions, createServerEntry } from "../../src/server"
import type { Mounted } from "../../src/server/http"
import { App, Page } from "../../src/web"

const home = Page.define({ path: "/", view: (_, ui) => ui.el("main", {}) })
const app = App.define({ pages: [home] })
expectTypeOf<ServerEntryOptions<typeof app>["routes"]>().toEqualTypeOf<Mounted | undefined>()
// @ts-expect-error A handler without its URL space and disposal is not a mount.
createServerEntry(app, { routes: { handleRequest: async () => new Response() } })
