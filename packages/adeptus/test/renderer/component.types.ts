// Types only: what a component uses is carried through its template to its route's
// page, and an app whose routes do not provide it, and that does not either, does not
// compile where it is mounted. Each way the need could be lost fails closed.
import { Context, Effect, Layer, Schema, type Scope, SubscriptionRef } from "effect"
import { Route } from "../../src"
import type { LoadError, RoutesOfTree, ServicesOfTree } from "../../src"
import { Page, WebRouter } from "../../src/web"
import type { Definition, PagesOf } from "../../src/web"
import { routerOf } from "../support/router"
import { expectTypeOf } from "vitest"

class CompareOpen extends Context.Service<
  CompareOpen,
  {
    readonly open: SubscriptionRef.SubscriptionRef<boolean>
    readonly toggle: Effect.Effect<void>
  }
>()("types/component/CompareOpen") {
  static readonly layer = Layer.effect(
    CompareOpen,
    Effect.map(SubscriptionRef.make(false), (open) => ({
      open,
      toggle: SubscriptionRef.update(open, (now) => !now),
    })),
  )
}
class Theme extends Context.Service<Theme, { readonly mode: "light" | "dark" }>()("types/component/Theme") {
  static readonly layer = Layer.succeed(Theme, { mode: "light" as const })
}

const compareRef = Page.ref<HTMLButtonElement>()(
  Effect.fnUntraced(function* (button, tools) {
    const compare = yield* CompareOpen
    button.addEventListener("click", () => tools.run(compare.toggle), { signal: tools.signal })
  }),
)

const CompareButton = Page.component(
  { uses: { compare: CompareOpen } },
  (props: { readonly label: string }, _services, ui) => ui.el("button", { ref: compareRef() }, props.label),
)
// A component may draw another: it needs both.
const ThemedCard = Page.component({ uses: { theme: Theme } }, (props: { readonly title: string }, { theme }, ui) =>
  ui.el("article", { class: theme.mode }, ui.el("h2", {}, props.title), CompareButton(ui, { label: "Compare" })),
)
// One that uses nothing is a function of its props.
const Plain = Page.component({ uses: {} }, (props: { readonly text: string }, _services, ui) =>
  ui.el("p", {}, props.text),
)

const root = Route.define({ id: "root", provides: Theme.layer })
const shop = Route.define({ id: "shop", load: () => Effect.void, provides: CompareOpen.layer })
const product = Route.define({
  id: "product",
  load: (): Effect.Effect<{ name: string }, "unavailable"> => Effect.succeed({ name: "Tee" }),
})
// The head-service assertions below need a branch the server can actually render.
const about = Route.define({
  id: "about",
  ssr: true,
  load: { success: Schema.String, run: () => Effect.succeed("about") },
})
const entries = [
  {
    path: "/",
    layout: root,
    children: [
      { path: "shop", layout: shop, children: [{ path: "p", route: product }] },
      { path: "about", route: about },
    ],
  },
] as const
const App = routerOf(entries)

type NeedsOf<D> =
  D extends Definition<infer _Routes, infer Services, infer _Reads, infer _PR, infer _Layouts, infer _Self>
    ? Services
    : never
type Is<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false

const rootView = Page.template(root, (_page, ui) => ui.el("body", { "data-router-outlet": "" }))
const shopView = Page.template(shop, (_page, ui) =>
  ui.el("div", { "data-router-outlet": "" }, CompareButton(ui, { label: "Compare" })),
)
const productView = Page.template(product, (page, ui) => ui.el("main", {}, ThemedCard(ui, { title: page.data.name })))
const aboutView = Page.template(about, (page, ui) => ui.el("p", {}, Plain(ui, { text: page.data })))

// 1. Each view's needs are provided above it: nothing is asked of the app ----------

const provided = WebRouter.define({
  router: App,
  pages: {
    root: { views: { ready: rootView } },
    shop: { views: { ready: shopView } },
    product: { views: { ready: productView } },
    about: { views: { ready: aboutView } },
  },
})
export const nothingAsked: Is<NeedsOf<typeof provided>, ServicesOfTree<(typeof App)["tree"]>> = true
export const treeAsksNothing: Is<ServicesOfTree<(typeof App)["tree"]>, never> = true

// 2. A page outside the shop draws the button: the app is asked for CompareOpen ----

const aboutWithButton = Page.template(about, (_page, ui) => ui.el("p", {}, CompareButton(ui, { label: "Compare" })))
const leaky = WebRouter.define({
  router: App,
  pages: {
    root: { views: { ready: rootView } },
    shop: { views: { ready: shopView } },
    product: { views: { ready: productView } },
    about: { views: { ready: aboutWithButton } },
  },
})
export const askedOfTheApp: Is<NeedsOf<typeof leaky>, CompareOpen> = true
const mountLeaky = () => WebRouter.layer(leaky, { root: "#view" })
// Mounted without it, the Layer is left asking for it: it cannot be run.
export const leftAsking: CompareOpen extends Layer.Services<ReturnType<typeof mountLeaky>> ? true : false = true
// Given by the app's own Layer, it no longer is.
const mountGiven = () => mountLeaky().pipe(Layer.provide(CompareOpen.layer))
export const givenByTheApp: CompareOpen extends Layer.Services<ReturnType<typeof mountGiven>> ? false : true = true
// The app that asks nothing of its views is not left asking for it either.
const mountProvided = () => WebRouter.layer(provided, { root: "#view" })
export const providedAsksNone: CompareOpen extends Layer.Services<ReturnType<typeof mountProvided>> ? false : true =
  true

// 3. A layout's view sees what it and the layouts above provide, not those below ---

const rootWithButton = Page.template(root, (_page, ui) =>
  ui.el("body", { "data-router-outlet": "" }, CompareButton(ui, { label: "Compare" })),
)
const upward = WebRouter.define({
  router: App,
  pages: {
    root: { views: { ready: rootWithButton } },
    shop: { views: { ready: shopView } },
    product: { views: { ready: productView } },
    about: { views: { ready: aboutView } },
  },
})
export const notFromBelow: Is<NeedsOf<typeof upward>, CompareOpen> = true

// 4. A component reads only what it declared --------------------------------------

Page.component(
  { uses: { compare: CompareOpen } },
  // @ts-expect-error `theme` was not declared in uses.
  (_props: {}, { theme }, ui) => ui.el("p", {}, String(theme)),
)

// 5. Needs travel through lists, conditions, options, fragments and regions -------

declare const ids: ReadonlyArray<string>
const listed = Page.template(about, (_page, ui) =>
  ui.el(
    "section",
    {},
    ...ids.map((id) => ui.el("li", { key: id }, ThemedCard(ui, { title: id }))),
    ui.when(ids.length > 0, () => CompareButton(ui, { label: "Compare" })),
    ui.fragment("text", 1, Plain(ui, { text: "plain" })),
  ),
)
export const throughLists: Is<
  NonNullable<ReturnType<NonNullable<(typeof listed)["~needs"]>>>,
  Theme | CompareOpen
> = true
// Text alone, in every position, needs nothing.
const textOnly = Page.template(about, (page, ui) =>
  ui.el(
    "section",
    {},
    "text",
    1,
    ui.when(true, () => "shown"),
    ui.fragment("a", "b"),
    ui.text(page.data),
  ),
)
export const textNeedsNothing: Is<ReturnType<NonNullable<(typeof textOnly)["~needs"]>>, never> = true

// 6. The need cannot be hidden ------------------------------------------------------

// A helper that says it returns an element that needs nothing cannot return one that does.
export const hidden = (ui: Page.TemplateUI): Page.TemplateElement =>
  // @ts-expect-error TemplateElement<CompareOpen> is not a TemplateElement.
  ui.el("div", {}, CompareButton(ui, { label: "Compare" }))
// A table of pages typed by hand says its views need nothing: a view that does is refused.
const alone = routerOf([{ path: "/about", route: about }])
export const byHand: PagesOf<RoutesOfTree<(typeof alone)["tree"]>> = {
  // @ts-expect-error This view's components use CompareOpen: the table cannot say they use nothing.
  about: { views: { ready: aboutWithButton } },
}
export const byHandPlain: PagesOf<RoutesOfTree<(typeof alone)["tree"]>> = { about: { views: { ready: aboutView } } }
// A loading, error or frame view, and the app's own screens, are drawn in no level: what
// their components use is asked of the app, whatever the layouts above provide.
const needyScreen = Page.screen()((_page, ui) => ui.el("p", {}, CompareButton(ui, { label: "Compare" })))
// Given its draw at once, a screen says it uses nothing: a component that does is refused.
Page.screen((_page, ui) =>
  // @ts-expect-error Made in two steps, `Page.screen()(draw)`, it says what it uses.
  ui.el("p", {}, CompareButton(ui, { label: "Compare" })),
)
const withScreens = WebRouter.define({
  router: App,
  pages: {
    root: { views: { ready: rootView } },
    shop: { views: { ready: shopView } },
    product: { views: { ready: productView } },
    about: { views: { ready: aboutView } },
  },
  screens: { error: needyScreen },
})
export const screenAsked: Is<NeedsOf<typeof withScreens>, CompareOpen> = true
// Under the layout that provides it too: the product's own loading view is drawn before its level is there.
const withLoading = WebRouter.define({
  router: App,
  pages: {
    root: { views: { ready: rootView } },
    shop: { views: { ready: shopView } },
    product: { views: { ready: productView, loading: needyScreen } },
    about: { views: { ready: aboutView } },
  },
})
export const loadingAsked: Is<NeedsOf<typeof withLoading>, CompareOpen> = true
// A screen written in place is still typed by its state, and one that uses nothing asks nothing.
const plainScreens = WebRouter.define({
  router: App,
  pages: {
    root: { views: { ready: rootView } },
    shop: { views: { ready: shopView } },
    product: { views: { ready: productView } },
    about: { views: { ready: aboutView } },
  },
  screens: {
    error: (props) => props.document.createTextNode(props.error.message),
    loading: Page.screen((_page, ui) => ui.el("p", {}, "Loading")),
  },
})
export const plainScreensAskNothing: Is<NeedsOf<typeof plainScreens>, never> = true
// A view whose type no longer says what it needs may need anything: the app is asked
// for what nothing can give.
const erased: import("../../src/web").DescribedView<Parameters<(typeof aboutWithButton)["describe"]>[0]> =
  aboutWithButton
const blind = WebRouter.define({
  router: App,
  pages: {
    root: { views: { ready: rootView } },
    shop: { views: { ready: shopView } },
    product: { views: { ready: productView } },
    about: { views: { ready: erased } },
  },
})
export const erasedAsksEverything: unknown extends NeedsOf<typeof blind> ? true : false = true
// A lazy view says what it needs as one given at once does.
const lazyLeak = WebRouter.define({
  router: App,
  pages: {
    root: { views: { ready: rootView } },
    shop: { views: { ready: shopView } },
    product: { views: { ready: productView } },
    about: { views: { ready: Page.lazy(() => Promise.resolve(aboutWithButton)) } },
  },
})
export const lazyAsked: Is<NeedsOf<typeof lazyLeak>, CompareOpen> = true

// 7. An event's handler may return an Effect, with no error left --------------------

Page.component({ uses: { compare: CompareOpen } }, (_props: {}, { compare }, ui) =>
  ui.el("button", { on: { click: () => compare.toggle } }, "Compare"),
)
Page.component({ uses: {} }, (_props: {}, _services, ui) =>
  // @ts-expect-error An Effect that may fail is handled before the renderer is handed it.
  ui.el("button", { on: { click: () => Effect.fail("unhandled") } }, "Fails"),
)

// 8. What a component follows: refs of its services, handed as what they hold --------

Page.component(
  { uses: { compare: CompareOpen }, follows: ({ compare }) => ({ open: compare.open }) },
  (_props: {}, _services, ui, { open }) => {
    // What the ref holds, by its own type.
    const shown: boolean = open
    return ui.el("b", {}, shown ? "open" : "closed")
  },
)
Page.component(
  { uses: { compare: CompareOpen }, follows: ({ compare }) => ({ open: compare.open }) },
  // @ts-expect-error `closed` was not named in follows.
  (_props: {}, _services, ui, { closed }) => ui.el("b", {}, String(closed)),
)
Page.component(
  // @ts-expect-error Only a SubscriptionRef is followed: a plain value never changes.
  { uses: { theme: Theme }, follows: ({ theme }) => ({ mode: theme.mode }) },
  (_props: {}, _services, ui) => ui.el("b", {}, "mode"),
)
// It still says what it uses: following adds nothing to what its page must be given.
const Followed = Page.component(
  { uses: { compare: CompareOpen }, follows: ({ compare }) => ({ open: compare.open }) },
  (_props: {}, _services, ui, { open }) => ui.el("b", {}, String(open)),
)
const followedView = Page.template(about, (_page, ui) => ui.el("p", {}, Followed(ui, {})))
export const followedNeeds: Is<ReturnType<NonNullable<(typeof followedView)["~needs"]>>, CompareOpen> = true

// 9. A ref and a listener are typed by the element and the event they are written on --

const dialogRef = Page.ref<HTMLDialogElement>()((dialog) =>
  Effect.sync(() => {
    dialog.showModal()
  }),
)
const inputRef = Page.ref<HTMLInputElement>()((input) =>
  Effect.sync(() => {
    input.select()
  }),
)
const anyElement = Page.ref()(() => Effect.void)
const circleRef = Page.ref<SVGCircleElement>()((circle) => Effect.sync(() => circle.r.baseVal.value))
Page.template(about, (_, ui) => ui.svg("svg", {}, ui.svg("circle", { ref: circleRef() })))
// @ts-expect-error A circle's radius is unavailable on a path.
Page.template(about, (_, ui) => ui.svg("path", { ref: circleRef() }))
// @ts-expect-error An SVG node is not an HTML input.
Page.template(about, (_, ui) => ui.svg("circle", { ref: inputRef() }))
// @ts-expect-error An HTML span cannot be passed to an SVG ref.
Page.template(about, (_, ui) => ui.el("span", { ref: circleRef() }))

Page.template(about, (_page, ui) =>
  ui.el("dialog", {
    // The dialog itself: its own methods are there, with no cast.
    ref: dialogRef(),
    on: {
      // Each event by its name, handed its own kind.
      click: (event) => {
        const at: number = event.clientX
        return void at
      },
      keydown: (event) => {
        const key: string = event.key
        return void key
      },
      close: () => undefined,
      // An event of the app's own, named with a dash: a plain Event.
      "cart-saved": (event) => {
        const type: string = event.type
        return void type
      },
    },
  }),
)
// A ref written for any element fits every tag.
Page.template(about, (_page, ui) => ui.el("section", { ref: anyElement() }, ui.el("input", { ref: anyElement() })))
Page.template(about, (_page, ui) =>
  ui.el("dialog", {
    // @ts-expect-error Inline functions are forbidden in `ref`: use module-level `Page.ref`.
    ref: (dialog: HTMLDialogElement) => {
      dialog.showModal()
    },
  }),
)
// @ts-expect-error A div is no dialog: a ref written for one is not handed the other.
Page.template(about, (_page, ui) => ui.el("div", { ref: dialogRef() }))
// @ts-expect-error Nor is a section, whose element is the plain one.
Page.template(about, (_page, ui) => ui.el("section", { ref: inputRef() }))
// @ts-expect-error `clik` is no event of the DOM's: a typo does not compile.
Page.template(about, (_page, ui) => ui.el("button", { on: { clik: () => undefined } }))
// @ts-expect-error A click brings no key.
Page.template(about, (_page, ui) => ui.el("button", { on: { click: (event) => event.key } }))

// 10. Browser-only services in `Page.ref` are required on the client, never on SSR --

class Clipboard extends Context.Service<Clipboard, { readonly copy: (text: string) => Effect.Effect<void> }>()(
  "types/component/Clipboard",
) {}
const copyRef = Page.ref<HTMLButtonElement>()(
  Effect.fnUntraced(function* (button) {
    const clipboard = yield* Clipboard
    yield* clipboard.copy(button.textContent ?? "")
  }),
)
type CopyRequirements = Effect.Services<ReturnType<ReturnType<typeof copyRef>["run"]>>
export const copyRunNeedsClipboardAndScope: Is<CopyRequirements, Clipboard | Scope.Scope> = true
const aboutWithCopy = Page.template(about, (_page, ui) => ui.el("button", { ref: copyRef() }, "Copy"))
const clientOnlyApp = WebRouter.define({
  router: App,
  pages: {
    root: { views: { ready: rootView } },
    shop: { views: { ready: shopView } },
    product: { views: { ready: productView } },
    about: { views: { ready: aboutWithCopy } },
  },
})
type ReadsOf<D> =
  D extends Definition<infer _Routes, infer _Services, infer Reads, infer _PR, infer _Layouts, infer _Self>
    ? Reads
    : never
export const clientNeedsClipboard: Is<NeedsOf<typeof clientOnlyApp>, Clipboard> = true
export const serverNeedsNoClipboard: Is<ReadsOf<typeof clientOnlyApp>, never> = true

// 11. Page.head propagates service needs to both client and server (minus layout provides)
//     and binds its head spec to its route.
const productHeadWithCompare = Page.head(
  product,
  { uses: { compare: CompareOpen }, follows: ({ compare }) => ({ open: compare.open }) },
  (page, _services, { open }) => {
    if (page._tag === "Failed") {
      expectTypeOf(page.error).toEqualTypeOf<LoadError<"unavailable">>()
      // @ts-expect-error a failed head cannot access the product
      void page.data
      return { title: page.error.message }
    }
    expectTypeOf(page.data).toEqualTypeOf<{ name: string }>()
    // @ts-expect-error a ready head has no error
    void page.error
    return { title: `${page.data.name} (${open ? "open" : "closed"})` }
  },
)
const aboutHeadWithCompare = Page.head(about, { uses: { compare: CompareOpen } }, (_page, { compare }) => ({
  title: `About (${compare.open ? "yes" : "no"})`,
}))
// CompareOpen is provided by shop above product → zero extra needs on client or server.
const headProvidedApp = WebRouter.define({
  router: App,
  pages: {
    root: { views: { ready: rootView } },
    shop: { views: { ready: shopView } },
    product: { views: { ready: productView }, head: productHeadWithCompare },
    about: { views: { ready: aboutView } },
  },
})
export const headProvidedNeedsNothing: Is<NeedsOf<typeof headProvidedApp>, never> = true
export const headProvidedReadsNothing: Is<ReadsOf<typeof headProvidedApp>, never> = true

// CompareOpen is NOT provided above about → required by BOTH client and server.
const headUnprovidedApp = WebRouter.define({
  router: App,
  pages: {
    root: { views: { ready: rootView } },
    shop: { views: { ready: shopView } },
    product: { views: { ready: productView } },
    about: { views: { ready: aboutView }, head: aboutHeadWithCompare },
  },
})
export const headUnprovidedNeedsCompare: Is<NeedsOf<typeof headUnprovidedApp>, CompareOpen> = true
export const headUnprovidedReadsCompare: Is<ReadsOf<typeof headUnprovidedApp>, CompareOpen> = true

// A head declared for `product` cannot be attached to `about`.
WebRouter.define({
  router: App,
  pages: {
    root: { views: { ready: rootView } },
    shop: { views: { ready: shopView } },
    product: { views: { ready: productView } },
    // @ts-expect-error productHeadWithCompare is bound to `product`, not `about`
    about: { views: { ready: aboutView }, head: productHeadWithCompare },
  },
})
