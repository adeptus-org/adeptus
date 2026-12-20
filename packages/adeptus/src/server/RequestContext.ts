import { Context, Effect, Layer, Scope } from "effect"
import { none as CacheNone } from "../core/cache/Cache"
import type { Cache } from "../core/cache/CachePort"
import { Loads, layer as LoadsLayer } from "../core/loads/Loads"
import * as Store from "../core/store/Store"
import * as Memory from "../navigation/Memory"
import { Navigation } from "../core/Navigation"
import type { ResponseHeaders } from "./ResponseHeaders"
import { stage } from "./ActionTiming"

/** What the handler builds for each request before its `requestLayer`, which may
 * use them: the request's own history and store, and its scope. Never the caller's. */
export type Built = Navigation | Store.Store | Cache | Loads | Scope.Scope | ResponseHeaders

/** The services of one HTTP request. The caller owns its scope until the body ends. */
export const requestContext = <CE, CR, Out, E, In>(
  request: Request,
  scope: Scope.Scope,
  appMemoMap: Layer.MemoMap,
  cache: Layer.Layer<Cache, CE, CR> | undefined,
  requestLayer: (request: Request) => Layer.Layer<Out, E, In>,
  setEndLoads?: (interrupt: Effect.Effect<void>) => void,
) =>
  Effect.gen(function* () {
    // A child of the application's MemoMap: a request reuses what the application
    // built once, and what it builds itself is its own. Its cache and loads are
    // never looked up in the parent, so no request can see another's store.
    const requestCache = cache ?? CacheNone
    const memo = Layer.forkMemoMapUnsafe(appMemoMap, { fresh: [requestCache, LoadsLayer] })
    // The request's cache: one that keeps nothing unless the handler says otherwise,
    // built in the request's own MemoMap, where its `requestLayer` shares what they both use.
    const ports = yield* Layer.buildWithMemoMap(Store.ports(requestCache), memo, scope)
    // The request's own store and history, made first, in its scope, and with no
    // Layer: nothing else can share them. What its `requestLayer` is built over, and
    // so released last, after the services it gave.
    const { backend } = yield* Memory.makeMemory(request.url)
    const local = Context.add(
      Context.add(ports, Navigation, backend),
      Store.Store,
      yield* Effect.provide(Store.fromPorts, ports),
    )
    const store = Context.get(local, Loads)
    setEndLoads?.(store.interruptLoads)
    const services = yield* stage(
      "services",
      Effect.suspend(() => Layer.buildWithMemoMap(requestLayer(request), memo, scope)),
    ).pipe(
      Effect.provide(local),
      // Released after the branch Layers, and after the loads their finalizers
      // started and did not wait for: those use these services too.
      Effect.tap(() => Scope.addFinalizer(scope, store.interruptLoads)),
    )
    return Context.merge(services, local)
  })
