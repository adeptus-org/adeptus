import { Array as Arr, Context, Effect, Layer, Option, type Scope, SubscriptionRef } from "effect"
import { Page } from "@adeptus/core/web"
import { Collapsible } from "@adeptus/ui/collapsible"
import { dropdown } from "./disclosure"

/** Which section of the page the reader is at: the table of contents marks its link.
 * Each section registers itself while it is on the page, and the article's observer
 * picks the current one whenever a section crosses the reading line. */
export class Outline extends Context.Service<
  Outline,
  {
    /** The id of the current section, empty before a page with sections is drawn. */
    readonly active: SubscriptionRef.SubscriptionRef<string>
    readonly select: (id: string) => Effect.Effect<void>
    readonly sections: SubscriptionRef.SubscriptionRef<ReadonlyArray<HTMLElement>>
    /** Registers a section for as long as the scope lasts. */
    readonly register: (section: HTMLElement) => Effect.Effect<void, never, Scope.Scope>
  }
>()("docs/Outline") {
  static readonly layer = Layer.effect(
    Outline,
    Effect.gen(function* () {
      const active = yield* SubscriptionRef.make("")
      const sections = yield* SubscriptionRef.make<ReadonlyArray<HTMLElement>>([])
      const inOrder = (all: ReadonlyArray<HTMLElement>) =>
        [...all].sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
      return Outline.of({
        active,
        sections,
        select: (id) => SubscriptionRef.set(active, id),
        register: (section) =>
          Effect.acquireRelease(
            SubscriptionRef.update(sections, (all) => inOrder([...all, section])),
            () => SubscriptionRef.update(sections, (all) => all.filter((other) => other !== section)),
          ),
      })
    }),
  )
}

/** The section the reader is at: the last one whose top has passed the reading line,
 * or at the end of the page the last one, unless the address names a later one. */
function current(sections: ReadonlyArray<HTMLElement>): Option.Option<string> {
  return Option.map(Arr.head(sections), (first) => {
    const top = parseFloat(getComputedStyle(first).scrollMarginTop) + 8
    const atEnd = window.scrollY > 0 && window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1
    let active = first
    for (const section of sections) {
      if (!atEnd && section.getBoundingClientRect().top > top) break
      active = section
      // Two short sections near the end may share the same maximum scroll offset.
      if (atEnd && location.hash === "#" + section.id && section.getBoundingClientRect().top >= top - 8) break
    }
    return active.id
  })
}

/** A section of the outline, while it is on the page. */
export const outlineSection = Page.ref<HTMLElement>()((section) =>
  Effect.gen(function* () {
    const outline = yield* Outline
    yield* outline.register(section)
  }),
)

/** Observes `sections`, calling `update` when one crosses the band at the reading line,
 * where the current section changes, or comes into view, which tells it when the page
 * reaches its end. */
function observe(sections: ReadonlyArray<HTMLElement>, update: () => void): ReadonlyArray<IntersectionObserver> {
  const top = Option.match(Arr.head(sections), {
    onNone: () => 0,
    onSome: (first) => parseFloat(getComputedStyle(first).scrollMarginTop) + 8,
  })
  const bottom = Math.max(window.innerHeight - top - 1, 0)
  const observers = [
    new IntersectionObserver(update, { rootMargin: `-${top}px 0px -${bottom}px 0px` }),
    new IntersectionObserver(update, { threshold: [0, 0.25, 0.5, 0.75, 1] }),
  ]
  for (const observer of observers) for (const section of sections) observer.observe(section)
  return observers
}

/** Follows the reader through the sections of the article it is on. */
export const outlineObserver = Page.ref<HTMLElement>()((_, tools, signal) =>
  Effect.gen(function* () {
    const outline = yield* Outline
    const sections = () => Effect.runSync(SubscriptionRef.get(outline.sections))
    // The observers' callbacks are the browser's: each runs the update at this edge.
    const update = () =>
      Option.match(current(sections()), { onNone: () => undefined, onSome: (id) => Effect.runSync(outline.select(id)) })
    // The observers this element owns, made again when the sections or the window change.
    let observers: ReadonlyArray<IntersectionObserver> = []
    const watch = (next: ReadonlyArray<HTMLElement>) => {
      for (const observer of observers) observer.disconnect()
      observers = signal.aborted ? [] : observe(next, update)
      update()
    }
    tools.follow(outline.sections, watch, { until: signal })
    window.addEventListener("resize", () => watch(sections()), { signal })
    signal.addEventListener("abort", () => watch([]), { once: true })
  }),
)

/** Keeps the current link of a scrolling table of contents in view. */
export const keepInView = Page.ref<HTMLAnchorElement, { readonly current: boolean }>()((link, { current }) =>
  Effect.sync(() => {
    const outline = link.closest("aside")
    if (!current || !outline) return
    const bounds = link.getBoundingClientRect()
    const frame = outline.getBoundingClientRect()
    if (bounds.bottom > frame.bottom) outline.scrollTop += bounds.bottom - frame.bottom
    if (bounds.top < frame.top) outline.scrollTop += bounds.top - frame.top
  }),
)

export interface OutlineLink {
  readonly id: string
  readonly title: string
  readonly nested: boolean
}

const outlineLink =
  (ui: Page.TemplateUI, outline: Outline["Service"], active: string, scrolls: boolean) =>
  ({ id, title, nested }: OutlineLink) =>
    ui.el(
      "a",
      {
        href: `#${id}`,
        class: nested ? "nested" : undefined,
        "aria-current": active === id ? "location" : undefined,
        ref: scrolls ? keepInView({ current: active === id }) : undefined,
        on: { click: () => outline.select(id) },
      },
      title,
    )

/** The page's sections beside the article, with the current one marked. */
export const Toc = Page.component(
  { name: "Toc", uses: { outline: Outline }, follows: ({ outline }) => ({ active: outline.active }) },
  ({ links }: { readonly links: ReadonlyArray<OutlineLink> }, { outline }, ui, { active }) =>
    ui.el(
      "nav",
      { "aria-label": "On this page" },
      ui.el("h2", {}, "On this page"),
      ...links.map(outlineLink(ui, outline, active, true)),
    ),
)

/** The page's sections above the article on a narrow screen, in a dropdown. */
export const MobileToc = Page.component(
  {
    name: "MobileToc",
    state: () => ({ open: false, panel: Collapsible.local({ id: "toc-mobile" }) }),
    uses: { outline: Outline },
    follows: ({ outline }) => ({ active: outline.active }),
  },
  (
    { links, label }: { readonly links: ReadonlyArray<OutlineLink>; readonly label: string },
    { outline },
    ui,
    { active },
  ) =>
    dropdown(ui, {
      handle: ui.state.value.panel,
      open: ui.state.value.open,
      setOpen: (open) => ui.state.update((state) => ({ ...state, open })),
      class: "toc-mobile",
      trigger: [
        "On this page",
        ui.el("span", { class: "icon", style: "--icon:url('/icons.svg#down')", "aria-hidden": "true" }),
      ],
      panel: [ui.el("nav", { "aria-label": label }, ...links.map(outlineLink(ui, outline, active, false)))],
    }),
)
