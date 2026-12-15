// What the public entries leave out: the server payload's wire format, how a query
// keys, reads and times its loads, and a second path to a name another entry gives.
// The framework's own code reaches those through `@adeptus/core/internal` or its modules.
import { expect, it } from "vitest"
import { Query } from "../../src"
import * as Advanced from "../../src/advanced"
import * as Cache from "../../src/cache"
import * as Internal from "../../src/internal"
import * as Node from "../../src/node"
import * as Server from "../../src/server"
import * as Vite from "../../src/vite"

it("keeps the payload's wire format and the render ids out of the server entry", () => {
  for (const name of [
    "serializePayload",
    "serializeLate",
    "PAYLOAD_ID",
    "RenderIds",
    "addressRenderIds",
    "ServerPayload",
    "LateEntry",
    "ShippedEntry",
    "InitialDatum",
    "DocumentParts",
    "publicConfigService",
  ]) {
    expect(Server, name).not.toHaveProperty(name)
  }
  expect(Object.keys(Internal).toSorted()).toEqual([
    "DocumentParts",
    "InitialDatum",
    "LateEntry",
    "PAYLOAD_ID",
    "RenderIds",
    "ServerPayload",
    "ShippedEntry",
    "addressRenderIds",
    "serializeLate",
    "serializePayload",
  ])
})

it("keeps how a query keys, reads and times its loads out of the Query namespace", () => {
  for (const name of [
    "read",
    "checkedFailure",
    "QueryContractMismatch",
    "entryKey",
    "keyOf",
    "tagOf",
    "timingOf",
    "queryTiming",
    "timedLoad",
    "shorterLifetime",
    "boundByReads",
    "revalidating",
    "ownMillisOf",
  ]) {
    expect(Query, name).not.toHaveProperty(name)
  }
  expect(Query.fromHttpApi).toBeTypeOf("function")
  expect(Query.withFetchOptions).toBeTypeOf("function")
})

it("gives each name one entry", () => {
  expect(Server).not.toHaveProperty("handler")
  expect(Server).not.toHaveProperty("routes")
  expect(Server.ServerRouter.handler).toBeTypeOf("function")
  expect(Server.ServerRouter.routes).toBeTypeOf("function")
  expect(Advanced).not.toHaveProperty("Cache")
  expect(Advanced).not.toHaveProperty("Navigation")
  expect(Cache.Cache).toBeDefined()
  expect(Cache.none).toBeDefined()
  for (const name of ["dispatch", "requestOf", "send"]) {
    expect(Vite, name).not.toHaveProperty(name)
    expect(Node[name as keyof typeof Node], name).toBeTypeOf("function")
  }
})
