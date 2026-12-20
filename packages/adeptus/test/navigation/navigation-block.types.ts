import { Effect, Schema } from "effect"
import type { Scope } from "effect"
import { NavigationAborted, NavigationAttempt, Route, Router } from "../../src"
import type { Blocker } from "../../src"
import { Navigator, Page } from "../../src/web"
import type { App } from "../../src/web"

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false

const home = Route.define({ id: "home", load: { success: Schema.String, run: () => Effect.succeed("home") } })
const routes = Route.tree([{ path: "/", route: home }])
declare const router: Effect.Success<ReturnType<typeof Router.make<typeof home, never, never, never>>>

// A blocker is a synchronous predicate over the attempt, its cases told apart by tag.
const dirty: Blocker = (attempt) =>
  NavigationAttempt.match(attempt, {
    Navigate: ({ url, kind, document }) => url.pathname !== "/" && kind !== "reload" && !document,
    Unload: () => true,
  })
// @ts-expect-error a blocker answers at once: no Effect
const late: Blocker = () => Effect.succeed(true)

// Held for as long as the scope lasts.
export const held: Same<ReturnType<typeof router.block>, Effect.Effect<void, never, Scope.Scope>> = true
export const navigator: Same<ReturnType<Navigator["Service"]["block"]>, Effect.Effect<void, never, Scope.Scope>> = true
export const started: Same<ReturnType<App<typeof home>["block"]>, () => void> = true

// A refused navigate is a NavigationAborted that says why.
export const reason: Same<NavigationAborted["reason"], "blocked" | undefined> = true
export const refused = new NavigationAborted({ href: "/", reason: "blocked" })

// The README's ref: held while the form is on screen, with the Navigator of every view.
const edited = (form: HTMLFormElement) =>
  Array.from(form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")).some(
    (field) => field.value !== field.defaultValue,
  )

const keepEdits = Page.ref<HTMLFormElement>()((form) =>
  Effect.gen(function* () {
    const nav = yield* Navigator
    yield* nav.block(
      (attempt) => edited(form) && (attempt._tag === "Unload" || !window.confirm("Leave without saving your changes?")),
    )
  }),
)

export const note = Page.define({
  path: "/notes/new",
  view: (_, ui) =>
    ui.el("form", { method: "post", ref: keepEdits() }, ui.el("textarea", { name: "body", "aria-label": "Note" })),
})

export { dirty, late, routes }
