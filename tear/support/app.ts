// A real router over a memory history, its loads held open until the test lets
// them go: the order in which loads settle is the test's choice, not a timer's.
import { Deferred, Effect, Exit, Fiber, Layer, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Route, Router } from "../../packages/adeptus/src"
import type { AnyRoute, RouteTree, RouterService } from "../../packages/adeptus/src"
import { Store } from "../../packages/adeptus/src/advanced"
import * as Navigation from "../../packages/adeptus/src/navigation"
import * as Caches from "../../packages/adeptus/src/cache"
import { headless } from "../../packages/adeptus/test/support/headless"

export class Boom extends Schema.TaggedError<Boom>()("Boom", {}) {}

/** One load waiting for the test: the address it loads for and how to end it. */
export interface Gate {
  readonly id: number
  readonly label: string
  readonly done: Deferred.Deferred<string, Boom>
}

// Any tree whose routes need nothing the router is not given.
export type AnyTree = RouteTree<AnyRoute, never, never, AnyRoute>

export interface Outcome {
  readonly n: number
  readonly href: string
  readonly result: string
}

/** Settles every fiber that can run now: Effect yields through macrotasks. */
export const drain = async (rounds = 30) => {
  for (let i = 0; i < rounds; i++) await new Promise((resolve) => setTimeout(resolve, 0))
}

/** A load that waits until the test ends it (`RouterApp.settle`). */
export const holder = (gates: Array<Gate>, counter: { next: number }) => (label: string) =>
  Effect.gen(function* () {
    const done = yield* Deferred.make<string, Boom>()
    const gate: Gate = { id: counter.next++, label, done }
    gates.push(gate)
    return yield* Effect.ensuring(
      Deferred.await(done),
      Effect.sync(() => {
        const i = gates.indexOf(gate)
        if (i >= 0) gates.splice(i, 1)
      }),
    )
  })

export const routeTree = (held: ReturnType<typeof holder>) => {
  const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
  const page = Route.define({
    id: "page",
    params: Schema.Struct({ n: Schema.String }),
    load: ({ params }) => held(`page ${params.n}`),
  })
  return Route.tree([
    { path: "/", route: home },
    { path: "/p/:n", route: page },
  ])
}

export const services = Store.layer.pipe(
  Layer.provideMerge(Store.ports(Caches.over(Caches.keyValueStorage))),
  Layer.provideMerge(KeyValueStore.layerMemory),
  Layer.merge(headless),
)

/** A planted bug: a history that keeps Back and Forward from the router. */
const ignoresTraverse = (backend: Navigation.Navigation["Service"]): Navigation.Navigation["Service"] => ({
  ...backend,
  listen: (handler) =>
    backend.listen({
      ...handler,
      decide: (request) =>
        request.kind === "traverse" ? Effect.succeed({ _tag: "Cancel" } as never) : handler.decide(request),
    }),
})

export class RouterApp {
  readonly outcomes: Array<Outcome> = []
  private sent = 0
  private constructor(
    readonly life: Fiber.Fiber<void, unknown>,
    readonly gates: Array<Gate>,
    readonly router: RouterService<AnyRoute>,
    readonly memory: { entries: () => Array<string>; index: () => number },
  ) {}

  /** The router lives in one fiber, its layers and scope with it, until `close`. */
  static async open(
    bug?: string,
    tree: (held: ReturnType<typeof holder>) => AnyTree = routeTree,
    initial = "/",
  ): Promise<RouterApp> {
    const gates: Array<Gate> = []
    const counter = { next: 0 }
    let ready!: (built: { router: RouterService<AnyRoute>; memory: RouterApp["memory"] }) => void
    const built = new Promise<Parameters<typeof ready>[0]>((resolve) => (ready = resolve))
    const life = Effect.runFork(
      Effect.gen(function* () {
        const memory = yield* Navigation.makeMemory(`https://app.test${initial}`)
        const router = yield* Router.make({ routes: tree(holder(gates, counter)) }).pipe(
          Effect.provide(
            Layer.succeed(
              Navigation.Navigation,
              bug === "ignores-traverse" ? ignoresTraverse(memory.backend) : memory.backend,
            ),
          ),
        )
        ready({ memory, router })
        return yield* Effect.never
      }).pipe(Effect.scoped, Effect.provide(services)),
    )
    const { router, memory } = await built
    const app = new RouterApp(life, gates, router, memory)
    await drain()
    return app
  }

  navigate(href: string) {
    const n = this.sent++
    const fiber = Effect.runFork(this.router.navigate(href))
    fiber.addObserver((exit) => {
      this.outcomes.push({
        n,
        href,
        result: Exit.isSuccess(exit) ? exit.value._tag : Exit.isFailure(exit) ? failureTag(exit) : "?",
      })
    })
    return n
  }

  readonly acted: Array<{ n: number; intent: string; result: string | null }> = []

  /** Sends an action of a route from `href`, its outcome recorded as it ends. */
  act(route: AnyRoute, intent: string, href: string, fields: Record<string, string>) {
    const record: { n: number; intent: string; result: string | null } = { n: this.acted.length, intent, result: null }
    this.acted.push(record)
    const fiber = Effect.runFork(this.router.act(route, intent as never, href, fields))
    fiber.addObserver((exit) => {
      record.result = Exit.isSuccess(exit) ? "done" : failureTag(exit)
    })
    return record.n
  }

  back() {
    Effect.runFork(this.router.back)
  }

  reload() {
    Effect.runFork(this.router.reload)
  }

  forward() {
    Effect.runFork(this.router.forward)
  }

  async settle(id: number, ok: boolean) {
    const gate = this.gates.find((g) => g.id === id)
    if (!gate) return
    await Effect.runPromise(ok ? Deferred.succeed(gate.done, gate.label) : Deferred.fail(gate.done, new Boom()))
  }

  view() {
    const s = this.router.snapshot()
    return {
      url: this.memory.entries()[this.memory.index()]!,
      entries: this.memory.entries(),
      screen: {
        tag: s.screen._tag,
        href: s.screen.href,
        routeId: s.screen.routeId,
        data: s.screen._tag === "Ready" ? s.screen.data : null,
        layouts: s.screen._tag === "Ready" || s.screen._tag === "Failed" ? s.screen.layouts.map((l) => l.routeId) : [],
        layoutData: s.screen._tag === "Ready" || s.screen._tag === "Failed" ? s.screen.layouts.map((l) => l.data) : [],
      },
      source: s.source,
      pending: s.pending?.href ?? null,
      origin: s.origin ? { phase: s.origin.phase, href: s.origin.href } : null,
      linkFailure: s.linkFailure?.href ?? null,
      gates: this.gates.map((g) => ({ id: g.id, label: g.label })),
      outcomes: [...this.outcomes],
      acted: this.acted.map((a) => ({ ...a })),
    }
  }

  close() {
    return Effect.runPromise(Fiber.interrupt(this.life))
  }
}

const failureTag = (exit: Exit.Failure<unknown, unknown>): string => {
  const e = String(exit.cause)
  if (process.env.TEAR_DEBUG) console.error(e)
  const m = /(NavigationAborted|LoadError|LoadFailed|Interrupt\w*)/.exec(e)
  return m ? m[1]! : "Failure"
}

export type View = ReturnType<RouterApp["view"]>
