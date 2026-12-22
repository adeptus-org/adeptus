// A link's status ref is kept, and kept up to date, only while something follows it:
// the router reads each followed link once per state that moves links, and none once
// its last follower is gone.
import { Context, Effect, Option, Stream, SubscriptionRef } from "effect"
import { expect, it } from "vitest"
import { makeRouterServices } from "../../src/dom/view/RouterServices"
import { followAfter } from "../../src/renderer/view/Followers"
import { RouterStatus } from "../../src/renderer/view/NavigationServices"
import type { LinkStatus } from "../../src/core/route/Route"

interface FakeState {
  readonly screen: { readonly _tag: "NotFound"; readonly routeId: null; readonly href: string }
  readonly pending: { readonly href: string; readonly key: null } | null
  readonly linkFailure: null
  readonly actions: {}
  readonly origin: null
}

const fake = () => {
  let state: FakeState = {
    screen: { _tag: "NotFound", routeId: null, href: "/" },
    pending: null,
    linkFailure: null,
    actions: {},
    origin: null,
  }
  const reads: Array<string> = []
  const router = {
    tree: {},
    snapshot: () => state,
    link: (current: FakeState, to: string) => {
      reads.push(to)
      return current.pending?.href === to ? { _tag: "Loading", href: to } : { _tag: "Idle", href: to }
    },
    navigate: () => Effect.void,
    back: Effect.void,
    forward: Effect.void,
    urlAt: () => undefined,
  }
  const services = makeRouterServices(
    router as unknown as Parameters<typeof makeRouterServices>[0],
    () => new URL("https://app.test/"),
  )
  const publish = (next: Partial<FakeState>) => {
    state = { ...state, ...next }
    services.sync(state as unknown as Parameters<typeof services.sync>[0])
  }
  return { services, reads, publish }
}

/** Follows a ref as a component does, until `until` aborts; what it is told is kept. */
const follow = (
  context: Context.Context<never>,
  ref: SubscriptionRef.SubscriptionRef<LinkStatus>,
  until: AbortSignal,
) => {
  const told: Array<string> = []
  const hear = (status: LinkStatus) => {
    told.push(status._tag)
  }
  // The router's own refs are told in the step that sets them; any other, on a fiber.
  const changes = followAfter(context, ref, SubscriptionRef.getUnsafe(ref), until, hear)
  if (Option.isSome(changes)) {
    Effect.runFork(
      Stream.runForEach(changes.value, (status) => Effect.sync(() => hear(status))),
      { signal: until },
    )
  }
  return told
}

it("reads only followed links, and only on a state that moves links", async () => {
  const { services, reads, publish } = fake()
  const context = services.context as Context.Context<never>
  const status = Context.get(services.context, RouterStatus)
  const lifetimes = Array.from({ length: 50 }, () => new AbortController())
  const followed = lifetimes.map((life, i) => follow(context, status.link(`/item/${i}`), life.signal))
  await Effect.runPromise(Effect.yieldNow)
  reads.length = 0

  // A state that leaves the pending navigation as it was reads no link.
  publish({ actions: {} })
  expect(reads).toEqual([])

  publish({ pending: { href: "/item/3", key: null } })
  expect(reads.length).toBe(50)
  await expect.poll(() => followed[3]).toEqual(["Loading"])

  // Every follower gone: the next navigation reads none of them.
  for (const life of lifetimes) life.abort()
  reads.length = 0
  publish({ pending: { href: "/item/4", key: null } })
  expect(reads).toEqual([])
})

it("lets go of a ref nobody follows, and keeps it up to date once followed again", async () => {
  const { services, reads, publish } = fake()
  const context = services.context as Context.Context<never>
  const status = Context.get(services.context, RouterStatus)
  const ref = status.link("/later")
  publish({ pending: { href: "/other", key: null } })
  reads.length = 0
  publish({ pending: { href: "/later", key: null } })
  expect(reads).toEqual([])

  // Followed after it was let go: brought to the link's status (its follower, drawn
  // with what it held, is told), and kept up to date.
  const life = new AbortController()
  const told = follow(context, ref, life.signal)
  expect(SubscriptionRef.getUnsafe(ref)._tag).toBe("Loading")
  await Effect.runPromise(Effect.yieldNow)
  publish({ pending: null })
  await expect.poll(() => told).toEqual(["Loading", "Idle"])
  // The same href asks for the same ref while it is followed.
  expect(status.link("/later")).toBe(ref)
  life.abort()
})
