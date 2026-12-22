import { Context, Effect, type SubscriptionRef } from "effect"
import { expectTypeOf } from "vitest"
import { Route } from "../../src"
import { Page, RouterStatus } from "../../src/web"

const Counter = Page.component({ state: () => 0 }, (_props, _services, { el, state }) => {
  expectTypeOf(state.value).toEqualTypeOf<number>()
  expectTypeOf(state.update((n) => n + 1)).toEqualTypeOf<Effect.Effect<void>>()
  expectTypeOf(state.set(42)).toEqualTypeOf<Effect.Effect<void>>()
  // @ts-expect-error A draw receives a read-only snapshot.
  state.value = 1
  // @ts-expect-error The initializer determines the value type.
  state.set("1")
  // @ts-expect-error An update must return the same state type.
  state.update(String)
  return el("button", { on: { click: () => state.set(0) } }, state.value)
})

Page.screen((_, ui) => Counter(ui, {}))
Page.screen()((_, ui) => Counter(ui, {}))

class Label extends Context.Service<Label, SubscriptionRef.SubscriptionRef<string>>()("types/local/Label") {}
class Clipboard extends Context.Service<Clipboard, { readonly copy: Effect.Effect<void> }>()("types/local/Clipboard") {}
const copy = Page.ref<HTMLButtonElement>()(() => Effect.flatMap(Clipboard, (service) => service.copy))
const Widget = Page.component(
  {
    uses: { label: Label },
    follows: ({ label }) => ({ text: label }),
    state: () => ({ open: false }),
  },
  (props: { title: string }, _, ui, { text }) => {
    expectTypeOf(text).toEqualTypeOf<string>()
    expectTypeOf(ui.state.value.open).toEqualTypeOf<boolean>()
    // @ts-expect-error The key belongs to the renderer.
    expectTypeOf(props.key)
    return ui.el("button", { ref: copy() }, props.title, text)
  },
)

const Named = Page.component(
  {
    state: (props: { readonly id: string }) => {
      // @ts-expect-error The renderer removes key before the state reads the props.
      expectTypeOf(props.key)
      return { control: "vote-" + props.id }
    },
  },
  ({ id }, _, ui) => {
    expectTypeOf(id).toEqualTypeOf<string>()
    expectTypeOf(ui.state.value.control).toEqualTypeOf<string>()
    return ui.el("b", {}, id)
  },
)
Page.screen((_, ui) => Named(ui, { key: "a", id: "a" }))
// @ts-expect-error The state reads a prop, so the call gives it.
Page.screen((_, ui) => Named(ui, {}))

const ReservedKey = Page.component({ state: () => 0 }, (props: { key: string }, _, ui) => ui.el("b", {}, props.key))
const route = Route.define({
  id: "local",
  load: () => Effect.void,
  actions: ({ action }) => ({
    create: action({ run: () => Effect.succeed("created") }),
    remove: action({ run: () => Effect.succeed(true) }),
  }),
})
const Feedback = Page.component(
  {
    uses: { status: RouterStatus },
    follows: ({ status }, props: { readonly intent: "create" | "remove" }) => {
      // @ts-expect-error The renderer removes key before selecting refs.
      expectTypeOf(props.key)
      return { action: status.action(route, props.intent) }
    },
  },
  (props, _, ui, { action }) => {
    expectTypeOf(props.intent).toEqualTypeOf<"create" | "remove">()
    expectTypeOf(action._tag).toEqualTypeOf<"Idle" | "Pending" | "Succeeded" | "Invalid" | "Refused" | "Failed">()
    if (action._tag === "Succeeded") expectTypeOf(action.result).toEqualTypeOf<string | boolean>()
    return ui.el("p", {}, action._tag)
  },
)
const Spinner = Page.component(
  {
    uses: { status: RouterStatus },
    state: () => false,
    follows: ({ status }, { href }: { readonly href: string }) => ({ link: status.link(href) }),
  },
  ({ href }, _, ui, { link }) => {
    expectTypeOf(href).toEqualTypeOf<string>()
    expectTypeOf(ui.state.value).toEqualTypeOf<boolean>()
    return ui.el("a", { href }, link._tag)
  },
)
Page.template(route, (_, ui) => {
  Feedback(ui, { intent: "create", key: 1 })
  // @ts-expect-error Only declared intents are accepted by the component.
  Feedback(ui, { intent: "unknown" })
  // @ts-expect-error The selected ref requires the link address.
  Spinner(ui, {})
  return Spinner(ui, { href: "/" })
})

const view = Page.template(route, (_, ui) => {
  Counter(ui, {})
  Counter(ui, { key: 1 })
  // @ts-expect-error The renderer consumes key before the draw can read it.
  ReservedKey(ui, { key: "a" })
  // @ts-expect-error A key must be a string or number.
  Counter(ui, { key: {} })
  // @ts-expect-error A key alone cannot replace required props.
  Widget(ui, { key: "widget" })
  // @ts-expect-error The enclosing template has no access to a child's local state.
  expectTypeOf(ui.state)
  return Widget(ui, { key: "widget", title: "Hello" })
})
expectTypeOf<ReturnType<NonNullable<(typeof view)["~needs"]>>>().toEqualTypeOf<Label>()
expectTypeOf<ReturnType<NonNullable<(typeof view)["~clientNeeds"]>>>().toEqualTypeOf<Clipboard>()
