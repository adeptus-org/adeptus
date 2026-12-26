// @vitest-environment happy-dom
// What the panel records of the page's own changes, and what the launcher counts.
import { Effect } from "effect"
import { Journal, NavigationId } from "@adeptus/core"
import { Dom } from "@adeptus/core/web"
import { beforeEach, expect, it, vi } from "@effect/vitest"
import * as Devtools from "../src/Devtools"
import { browserContext } from "./support/browserContext"

const browser = Effect.provideService(Dom, {
  document: browserContext(true),
  base: () => new URL("https://test.local/"),
})
const event = (n: number): Journal.RouterEvent => ({
  _tag: "NavigationStarted",
  seq: n,
  at: n,
  navigation: NavigationId.make(n),
  href: `/${n}`,
  kind: "push",
  by: "user",
})
const launcher = () =>
  document.querySelector("[data-adeptus-devtools]")!.shadowRoot!.querySelector<HTMLButtonElement>(".launcher")!
const counts = (expected: string) =>
  Effect.promise(() => vi.waitFor(() => expect(launcher().querySelector(".count")?.textContent).toBe(expected)))
/** A task of its own for each change, as a frame is: each is observed by itself. */
const frames = (count: number, draw: (frame: number) => void) =>
  Effect.promise(async () => {
    for (let frame = 1; frame <= count; frame++) {
      draw(frame)
      await new Promise((done) => setTimeout(done, 1))
    }
  })

beforeEach(() => {
  document.body.innerHTML = '<main id="view"><i></i><i></i></main>'
})

it.live("an animation leaves room for the router's events", () =>
  Effect.gen(function* () {
    const journal = yield* Journal.RouterJournal
    const [first, second] = Array.from(document.querySelectorAll<HTMLElement>("#view i"))
    const spin = (frame: number) => {
      first!.style.transform = `rotate(${frame}deg)`
      second!.style.transform = `rotate(${-frame}deg)`
    }
    yield* frames(20, spin)
    yield* counts("1")
    // Another attribute, and a node that comes, are changes of their own.
    yield* frames(1, () => first!.setAttribute("aria-busy", "true"))
    yield* counts("2")
    yield* frames(2, () => first!.append(document.createElement("b")))
    yield* counts("4")
    // What changes with the router's next event is told, though the same attribute did before.
    yield* frames(1, () => {
      journal.record(event(1))
      spin(21)
    })
    yield* counts("6")
    yield* frames(20, spin)
    yield* counts("6")
  }).pipe(Effect.provide(Devtools.layer({ channel: false, root: "#view" })), browser),
)

it.live("the launcher says when it counts only the latest events", () =>
  Effect.gen(function* () {
    const journal = yield* Journal.RouterJournal
    for (const n of [1, 2, 3]) journal.record(event(n))
    yield* counts("3")
    expect(launcher().title).toBe("Open Router DevTools · 3 events and page changes recorded")
    journal.record(event(4))
    yield* counts("3+")
    expect(launcher().title).toBe("Open Router DevTools · 3+ events and page changes recorded, the latest 3 kept")
    expect(launcher().getAttribute("aria-label")).toBe("Open Router DevTools")
  }).pipe(Effect.provide(Devtools.layer({ channel: false, size: 3 })), browser),
)
