import { createServerEntry } from "@adeptus/core/server"
import { app, queries } from "./app"
import { appLayer, options } from "./app.server"
import actions from "./detail.actions.server"

// The entry the plugin would generate from app.ts, app.server.ts and the action
// modules, written out so that hosts without the Adeptus plugin can build the same
// server: the framework comparison in scripts/comparison and the Alchemy Worker.
export const { render, handleRequest, apiPrefixes, pages, dispose } = createServerEntry(app, {
  ...options,
  appLayer,
  queries,
  actions,
  requireEveryForm: true,
  scriptNonce: import.meta.env.PROD,
})
