import { Effect, FiberHandle, MutableRef } from "effect"
import type { Scope } from "effect"
import { constVoid } from "effect/Function"
import type { Journal } from "@adeptus/core"
import { isElement } from "./Changes"

/** What the page and the dev server say of a load that shows nothing. */
export const silentLoad = (href: string) =>
  `Adeptus: opening ${href} is taking a while and nothing on screen shows it. Style [data-navigation="pending"] on the link, or draw a Progress line that follows RouterStatus.navigation. See "Decide what stays visible" in the adeptus-core skill.`

/** The router's own live regions, which nobody sees. */
const announcer = "[data-router-announcer]"

const elementOf = (node: Node) => (isElement(node) ? node : node.parentElement)

const visible = (element: Element) => {
  const { width, height } = element.getBoundingClientRect()
  return width * height > 0 && element.checkVisibility({ opacityProperty: true, visibilityProperty: true })
}

/** What a sign of a load changes, wherever on the page it is: few enough to read of
 * every element. */
const signs = [
  "display",
  "visibility",
  "opacity",
  "content",
  "color",
  "background-color",
  "background-image",
  "border-top-color",
  "border-bottom-width",
  "outline-style",
  "box-shadow",
  "filter",
  "transform",
  "translate",
  "scale",
  "clip-path",
  "width",
  "height",
  "animation-name",
]

/** How an element and what it holds look, by some properties or by all of them but the
 * pointer, which a phone does not show. */
const looksOf = (view: Window, element: Element, properties?: ReadonlyArray<string>) =>
  [element, ...element.querySelectorAll("*")]
    .flatMap((part) =>
      [undefined, "::before", "::after"].map((pseudo) => {
        const style = view.getComputedStyle(part, pseudo)
        return (properties ?? Array.from(style).filter((name) => name !== "cursor" && !name.startsWith("transition")))
          .map((name) => style.getPropertyValue(name))
          .join()
      }),
    )
    .join("|")

/** Whether the app styles the mark: on what started the navigation, or elsewhere from
 * it, as `body:has([data-navigation])` does. */
const styled = (document: Document, view: Window) => {
  const marked = document.querySelector("[data-navigation]")
  const mark = marked?.getAttribute("data-navigation")
  if (!marked || !mark) return false
  const differs = (looks: () => string) => {
    const running = new Set(document.getAnimations())
    const withMark = looks()
    marked.removeAttribute("data-navigation")
    const without = looks()
    // A look that changes in a transition is still the one it leaves: what starts or
    // stops with the mark tells.
    const left = document.getAnimations()
    const moved = left.length !== running.size || left.some((animation) => !running.has(animation))
    marked.setAttribute("data-navigation", mark)
    return moved || withMark !== without
  }
  return differs(() => looksOf(view, marked)) || differs(() => looksOf(view, document.documentElement, signs))
}

/** How many changed elements are kept between two presses: the latest, so that a page
 * that changes by itself for hours does not fill the memory. */
const most = 200
const trim = (kept: { readonly size: number; keys(): Iterator<Element>; delete(key: Element): boolean }) => {
  const oldest = kept.size > most ? kept.keys().next().value : undefined
  if (oldest !== undefined) kept.delete(oldest)
}

/** What changed on the page since it was last forgotten, as far as someone could see it. */
const makeChanges = () => {
  const drawn = new Set<Element>()
  const draw = (element: Element) => {
    drawn.delete(element)
    drawn.add(element)
    trim(drawn)
  }
  const attributes = new Map<Element, Map<string, string | null>>()
  return {
    forget: () => {
      drawn.clear()
      attributes.clear()
    },
    add: ({ type, target, addedNodes, attributeName, oldValue }: MutationRecord) => {
      const element = elementOf(target)
      if (element === null || element.closest(announcer) || element.closest("head")) return
      if (type === "attributes" && attributeName !== null) {
        const before = attributes.get(element) ?? new Map<string, string | null>()
        if (!before.has(attributeName)) before.set(attributeName, oldValue)
        attributes.set(element, before)
        trim(attributes)
        return
      }
      for (const node of addedNodes) if (isElement(node) && !node.matches(announcer)) draw(node)
      // A text that changed, or what is left of an element that lost a part.
      if (element !== element.ownerDocument.body) draw(element)
    },
    seen: () =>
      Array.from(drawn).some((element) => element.isConnected && visible(element)) ||
      // A press sets attributes and takes them back: only what is still changed counts.
      Array.from(attributes).some(
        ([element, before]) =>
          element.isConnected &&
          Array.from(before).some(
            ([name, value]) => name !== "data-navigation" && element.getAttribute(name) !== value,
          ) &&
          visible(element),
      ),
  }
}

/** What the router's live region says of a navigation still pending. */
const loading = "Loading "

/**
 * Tells of a page whose load shows nothing: 100 ms after the router announces the
 * navigation as pending, which it does `pendingAfter` into the load, its mark is not
 * styled and nothing visible changed since the press. A page with `commit: "immediate"`
 * draws its loading screen instead and is never told of. Each address is told once. A change that has nothing to do with the
 * navigation, such as a live feed, hides a silent load: it is missed, never invented.
 *
 * Returns what hears the journal's events.
 */
export const watch = (
  document: Document,
  tell: (href: string) => void,
): Effect.Effect<(event: Journal.RouterEvent) => void, never, Scope.Scope> =>
  Effect.gen(function* () {
    const view = document.defaultView
    if (view === null) return constVoid
    const timer = yield* FiberHandle.make<void>()
    const later = yield* FiberHandle.runtime(timer)<never>()
    const told = new Set<string>()
    const changes = makeChanges()
    const pressedAt = MutableRef.make(-Infinity)

    const check = (href: string) =>
      Effect.sync(() => {
        if (told.has(href) || changes.seen() || styled(document, view)) return
        told.add(href)
        tell(href)
      })
    const hear = (records: ReadonlyArray<MutationRecord>) => {
      records.forEach(changes.add)
      const announced = records.find(({ target }) => elementOf(target)?.matches(announcer))
      const text = announced?.target.textContent ?? ""
      if (text.startsWith(loading)) later(Effect.delay(check(text.slice(loading.length)), "100 millis"))
    }
    const observer = new MutationObserver(hear)
    /** What changed until now has nothing to do with what comes. */
    const forget = () => {
      hear(observer.takeRecords())
      changes.forget()
    }
    const onPress = () => {
      forget()
      MutableRef.set(pressedAt, view.performance.now())
    }
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        observer.observe(document.documentElement, {
          subtree: true,
          childList: true,
          characterData: true,
          attributes: true,
          attributeOldValue: true,
        })
        document.addEventListener("click", onPress, true)
      }),
      () =>
        Effect.sync(() => {
          observer.disconnect()
          document.removeEventListener("click", onPress, true)
        }),
    )
    return (event: Journal.RouterEvent) => {
      if (event.origin === "server") return
      // Its page is on screen, or is not coming.
      if (event._tag === "NavigationEnded") later(Effect.void)
      // A navigation nobody pressed for, such as one an agent asks for.
      if (event._tag === "NavigationStarted" && view.performance.now() - MutableRef.get(pressedAt) > 1_000) forget()
    }
  })
