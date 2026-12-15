import { Effect, FiberMap, FiberSet, Option, Schema } from "effect"
import { detached } from "../core/effect/services"
import { isElement } from "../renderer/Nodes"

/**
 * When a link's destination is warmed (`router.preload`) before it is followed:
 *
 * - `intent`: as the pointer rests on the link, or it takes the focus; given up when
 *   they leave it first.
 * - `viewport`: once the link is on screen; given up when no link to it is drawn any more.
 * - `none`: never.
 *
 * A link says its own with `data-router-prefetch="intent|viewport|none"`; the app's
 * default (`WebRouter.layer`'s `prefetch`) holds for the others. A destination warmed
 * already is answered by the store while it is fresh, and a load given up goes on for
 * the store's grace period, which the click joins.
 *
 * @since 0.2.0
 * @category Navigation
 */
export const PrefetchMode = /*#__PURE__*/ Schema.Literals(["intent", "viewport", "none"])
export type PrefetchMode = typeof PrefetchMode.Type

const modeIn = /*#__PURE__*/ Schema.decodeUnknownOption(PrefetchMode)

/** How long the pointer rests on a link before its destination is warmed: a pointer
 * passing over it on its way elsewhere warms nothing. */
const INTENT_DELAY = "60 millis"

/** A link of this window, followed by the router if it is the router's: not a
 * download, nor one opened elsewhere. */
const followable = (link: HTMLAnchorElement) =>
  !link.hasAttribute("download") && (link.target === "" || link.target === "_self")

/** The link an element is in, if it is one the router may follow. */
const linkAt = (target: unknown): Option.Option<HTMLAnchorElement> =>
  Option.liftPredicate(target, isElement).pipe(
    Option.flatMapNullishOr((element) => element.closest<HTMLAnchorElement>("a[href]")),
    Option.filter(followable),
  )

/** Where a link leads, as written: resolved by the router against its own address. */
const hrefOf = (link: HTMLAnchorElement) => link.getAttribute("href") ?? ""

/** Warms the destinations of the links drawn under `root`, as each link or the app's
 * default says, for as long as the scope lasts. One warming per address and mode at a
 * time, each told apart by its address. */
export const install = /*#__PURE__*/ Effect.fnUntraced(function* (
  root: HTMLElement,
  preload: (href: string) => Effect.Effect<void>,
  fallback: PrefetchMode,
) {
  const modeOf = (link: HTMLAnchorElement): PrefetchMode =>
    Option.getOrElse(modeIn(link.dataset.routerPrefetch), () => fallback)
  const fork = yield* detached(FiberSet.makeRuntime<never>())
  const intents = yield* FiberMap.make<string>()
  const runIntent = yield* detached(FiberMap.runtime(intents)<never>())

  // Intent: the pointer resting on a link, or the focus on it.
  const intended = (event: Event) => {
    const link = linkAt(event.target)
    if (Option.isSome(link) && modeOf(link.value) === "intent") {
      const delay = event.type === "focusin" ? Effect.void : Effect.sleep(INTENT_DELAY)
      runIntent(hrefOf(link.value), Effect.andThen(delay, preload(hrefOf(link.value))), { onlyIfMissing: true })
    }
  }
  const left = (event: Event) => {
    // Where the pointer or the focus went: still in the link (a child of it), it stays.
    const to = Option.liftPredicate(Reflect.get(event, "relatedTarget"), isElement)
    const link = linkAt(event.target)
    if (Option.isSome(link) && !Option.exists(to, (element) => link.value.contains(element)))
      fork(FiberMap.remove(intents, hrefOf(link.value)))
  }
  const listened = [
    ["pointerover", intended],
    ["focusin", intended],
    ["pointerout", left],
    ["focusout", left],
  ] as const
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      for (const [type, listener] of listened) root.addEventListener(type, listener)
    }),
    () =>
      Effect.sync(() => {
        for (const [type, listener] of listened) root.removeEventListener(type, listener)
      }),
  )

  // Viewport: each link once it is on screen, given up if no link to it is drawn any more.
  const view = root.ownerDocument.defaultView
  const observers = Option.all([
    Option.fromNullishOr(view?.IntersectionObserver),
    Option.fromNullishOr(view?.MutationObserver),
  ])
  if (Option.isSome(observers)) {
    const [IntersectionObserver, MutationObserver] = observers.value
    const shown = yield* FiberMap.make<string>()
    const runShown = yield* detached(FiberMap.runtime(shown)<never>())
    const seen = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue
        seen.unobserve(entry.target)
        const link = linkAt(entry.target)
        if (Option.isSome(link)) runShown(hrefOf(link.value), preload(hrefOf(link.value)), { onlyIfMissing: true })
      }
    })
    const scan = () => {
      const links = Array.from(root.querySelectorAll<HTMLAnchorElement>("a[href]")).filter(
        (link) => followable(link) && modeOf(link) === "viewport",
      )
      for (const link of links) seen.observe(link)
      const drawn = new Set(links.map(hrefOf))
      const gone = Array.from(shown, ([href]) => href).filter((href) => !drawn.has(href))
      if (gone.length > 0) fork(Effect.forEach(gone, (href) => FiberMap.remove(shown, href), { discard: true }))
    }
    const drawing = new MutationObserver(scan)
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        drawing.observe(root, { childList: true, subtree: true })
        scan()
      }),
      () =>
        Effect.sync(() => {
          drawing.disconnect()
          seen.disconnect()
        }),
    )
  }
})
