import { Effect, Layer, Schema } from "effect"
import { expect, it } from "vitest"
import { Route, Router } from "../../src/router"
import { Store, Navigation } from "../../src/router/advanced"
import { match } from "../../src/router/core/Route"

it("href encodes the domain type and match decodes to the same number", () => {
 const route=Route.define("/p/:id",{id:"p",params:Schema.Struct({id:Schema.FiniteFromString}),load:({params})=>Effect.succeed(params.id)})
 const url=route.href({id:2.5})
 // Adapted: matching is an Effect now, since a params schema may be asynchronous.
 const params=Effect.runSync(match([route],new URL(url,"https://app.test")))?.params
 expect([url,params]).toEqual(["/p/2.5",{id:2.5}])
})

it("restores and writes the encoded representation for a visit schema",async()=>{
 const iso="2026-12-05T10:20:30.000Z"
 const other="2026-12-06T11:30:45.000Z"
 const route=Route.define("/",{id:"r",visit:Schema.Struct({at:Schema.DateFromString}),load:()=>Effect.succeed(1)})
 const out=await Effect.runPromise(Effect.gen(function*(){
  const backend=yield* Navigation.makeMemory("https://app.test/",{activation:"reload",state:{"effect-router":{visit:{at:iso}}}})
  const router=yield* Router.make({routes:[route]}).pipe(Effect.provide(Layer.succeed(Navigation.Navigation,backend.backend)))
  yield* Effect.promise(()=>expect.poll(()=>router.snapshot().screen._tag).toBe("Ready"))
  const s=router.snapshot().screen
  const at=s._tag==="Ready" && s.visit?.at
  yield* router.setVisit(route,{at:new Date(other)})
  return [at,backend.state()]
 }).pipe(Effect.scoped,Effect.provide(Store.layerMemory)))
 expect(out).toEqual([new Date(iso),{"effect-router":{visit:{at:other}}}])
})
