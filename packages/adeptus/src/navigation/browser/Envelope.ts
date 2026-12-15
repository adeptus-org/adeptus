import { Option, Predicate, Schema } from "effect"
import { RouterInfo } from "../../core/Navigation"

// What the router puts in `navigation.navigate(url, { info })`, and reads back.

/** The router's own info, and the emulation's marker. Read back from a `navigate`
 * event, where any code may have put anything, it is decoded. */
export const InfoEnvelope = /*#__PURE__*/ Schema.Struct({
  adeptus: RouterInfo,
  /** Emulated mode: the second half of a navigation whose data is already loaded. */
  commit: /*#__PURE__*/ Schema.optional(Schema.String),
})
export type InfoEnvelope = typeof InfoEnvelope.Type

/** What a `navigate` event's info says, when it is the router's. */
export const envelopeOf = (info: unknown): InfoEnvelope =>
  Option.getOrElse(Schema.decodeUnknownOption(InfoEnvelope)(info), (): InfoEnvelope => ({ adeptus: {} }))

/** The router's info, with the emulation's marker if it has one. */
export const wrapInfo = (info: RouterInfo, commit?: string): InfoEnvelope =>
  Option.match(Option.fromUndefinedOr(commit), {
    onNone: () => ({ adeptus: info }),
    onSome: (commit) => ({ adeptus: info, commit }),
  })

/** `data-router-link` of an element that starts a navigation, of whatever document. */
export const linkKeyOf = (source: Element | null): Option.Option<string> =>
  Option.fromNullishOr(source?.getAttribute("data-router-link"))

/** `data-router-link` of the element that started a navigation. */
export const sourceKey = (event: NavigateEvent): Option.Option<string> => linkKeyOf(event.sourceElement)

const hasAttributeReader = (value: unknown): value is Pick<Element, "getAttribute"> =>
  Predicate.isObject(value) && typeof value.getAttribute === "function"

const formOf = (element: Element): Pick<Element, "getAttribute"> | null => {
  if ("form" in element && hasAttributeReader(element.form)) {
    return element.form
  }
  return typeof element.closest === "function" ? element.closest("form") : null
}

/** Whether the element that started a navigation asks to take its entry's place: a
 * link or `<form method="get">` (including a submitter linked via `form="id"` outside
 * the form) marked `data-router-history="replace"`, so Back does not walk through every
 * query change. An explicit attribute on the submitter overrides the form's. */
export const sourceReplaces = (event: NavigateEvent): boolean => {
  const source = event.sourceElement
  if (!source) return false
  const own = source.getAttribute("data-router-history")
  if (own !== null) return own === "replace"
  return formOf(source)?.getAttribute("data-router-history") === "replace"
}

/** The router tells how a navigation went by its own means; the browser's promises
 * reject whenever one is cancelled or replaced, which is expected here. */
export const quiet = (result: NavigationResult) => {
  result.committed?.catch(() => undefined)
  result.finished?.catch(() => undefined)
}

/**
 * Which navigations' results the router settles itself. A claimed result is settled
 * through the logical decision (which may outlive this browser event). An unclaimed
 * rejection, e.g. another listener's veto before precommit, has no decision and must
 * be reported by navigate itself.
 */
export const makeClaims = () => {
  const claimed = new WeakSet<object>()
  const claim = (event: NavigateEvent) => {
    for (const envelope of Option.toArray(Option.liftPredicate(event.info, Predicate.isObjectOrArray))) claimed.add(envelope)
  }
  const unlessClaimed = (envelope: object, then: () => void) => () => {
    if (!claimed.has(envelope)) then()
  }
  return { claim, unlessClaimed }
}

export type Claims = ReturnType<typeof makeClaims>
