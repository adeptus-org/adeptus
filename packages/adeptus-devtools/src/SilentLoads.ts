import { Effect, FiberHandle, MutableRef, Option, Result } from "effect"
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

/** The rules of a stylesheet, or none of one from another site, which cannot be read. */
const rulesOf = (sheet: CSSStyleSheet): ReadonlyArray<CSSRule> =>
  Result.getOrElse(
    Result.try(() => Array.from(sheet.cssRules)),
    () => [],
  )

/** The elements a selector is of: those its pseudo-elements belong to. */
const withoutPseudoElements = (selector: string) =>
  selector.replace(/(^|[\s>+~,(])::[\w-]+(\([^)]*\))?/g, "$1*").replace(/::[\w-]+(\([^)]*\))?/g, "")

/** A nested rule's selector, written out with its parent's. */
const nestedIn = (parent: string | undefined, selector: string) => {
  if (parent === undefined) return selector
  return selector.includes("&") ? selector.replaceAll("&", `:is(${parent})`) : `:is(${parent}) :is(${selector})`
}

/** Whether a style changes a look: more than the pointer, which a phone does not show,
 * or how a change moves. */
const changesLook = (style: CSSStyleDeclaration) =>
  Array.from(style).some((name) => name !== "cursor" && !name.startsWith("transition"))

/**
 * Whether the app styles the mark, on what started the navigation or elsewhere from it,
 * as `body:has([data-navigation])` does. Read from the rules, and not by taking the mark
 * off to compare: that would restart what it moves. A rule that applies counts even if
 * another one overrides it.
 */
const styled = (document: Document, view: Window & typeof globalThis) => {
  const applies = (selector: string) =>
    // A rule that stops applying with the mark shows nothing to match, and may be the sign.
    /:not\(.*data-navigation/s.test(selector) ||
    Result.getOrElse(
      Result.try(() => document.querySelector(selector) !== null),
      // One that cannot be written out counts: a warning is missed, never invented.
      () => true,
    )
  /** `parent` is the selector of the rule these are nested in, if any. */
  const signs = (rules: ReadonlyArray<CSSRule>, parent?: string): boolean =>
    rules.some((rule) => {
      if ("styleSheet" in rule && rule.styleSheet instanceof view.CSSStyleSheet) return inSheet(rule.styleSheet)
      if (!`${parent} ${rule.cssText}`.includes("data-navigation")) return false
      if (rule instanceof view.CSSMediaRule && !view.matchMedia(rule.media.mediaText).matches) return false
      // What a scope holds is matched from its root, which is not written out here: it counts.
      if (rule.cssText.startsWith("@scope")) return true
      const selector =
        rule instanceof view.CSSStyleRule ? nestedIn(parent, withoutPseudoElements(rule.selectorText)) : parent
      const said =
        selector !== undefined &&
        "style" in rule &&
        rule.style instanceof view.CSSStyleDeclaration &&
        (selector + rule.style.cssText).includes("data-navigation") &&
        changesLook(rule.style) &&
        applies(selector)
      const within = "cssRules" in rule && rule.cssRules instanceof view.CSSRuleList ? Array.from(rule.cssRules) : []
      return said || signs(within, selector)
    })
  const inSheet = (sheet: CSSStyleSheet): boolean =>
    !sheet.disabled &&
    (sheet.media.length === 0 || view.matchMedia(sheet.media.mediaText).matches) &&
    signs(rulesOf(sheet))
  return (
    document.querySelector("[data-navigation]") !== null &&
    [...document.styleSheets, ...document.adoptedStyleSheets].some(inSheet)
  )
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
 * navigation as pending, which it does `pendingAfter` into the load, no rule
 * styles its mark and nothing visible changed since the press. A navigation that commits
 * at once draws its loading screen instead and is not announced. Each address is told
 * once. A change that has nothing to do with the navigation, such as a live feed, hides a
 * silent load: it is missed, never invented.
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
    const underway = MutableRef.make(Option.none<number>())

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
      // A press elsewhere during a load leaves what already shows that load.
      if (Option.isNone(MutableRef.get(underway))) forget()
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
      if (event._tag === "NavigationEnded") {
        later(Effect.void)
        MutableRef.update(
          underway,
          Option.filter((navigation) => navigation !== event.navigation),
        )
      }
      // A navigation nobody pressed for, such as one an agent asks for.
      if (event._tag === "NavigationStarted" && view.performance.now() - MutableRef.get(pressedAt) > 1_000) forget()
      if (event._tag === "NavigationStarted") MutableRef.set(underway, Option.some(event.navigation))
    }
  })
