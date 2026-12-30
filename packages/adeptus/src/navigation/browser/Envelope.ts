import { Option, Predicate, Schema } from "effect"
import { RouterInfo } from "../../core/Navigation"

// What the router puts in `navigation.navigate(url, { info })`, and reads back.

/** The router's own info, and the emulation's marker. The browser carries it
 * encoded; read back from a `navigate` event, where any code may have put anything,
 * it is decoded, once, into values whose fields are all there. */
export const InfoEnvelope = /*#__PURE__*/ Schema.Struct({
  adeptus: RouterInfo,
  /** Emulated mode: the second half of a navigation whose data is already loaded. */
  commit: /*#__PURE__*/ Schema.OptionFromOptionalKey(Schema.String),
})
export type InfoEnvelope = typeof InfoEnvelope.Type
/** The envelope as the browser carries it, in `navigate`'s `info`. */
export type EncodedEnvelope = typeof InfoEnvelope.Encoded

/** What an event that is not the router's says: no info of its own, and no marker. */
const foreign = (): InfoEnvelope => ({ adeptus: RouterInfo.make({}), commit: Option.none() })

/** What a `navigate` event's info says, when it is the router's. */
export const envelopeOf = (info: unknown): InfoEnvelope =>
  Option.getOrElse(Schema.decodeUnknownOption(InfoEnvelope)(info), foreign)

const encode = /*#__PURE__*/ Schema.encodeSync(InfoEnvelope)

/** The router's info, with the emulation's marker if it has one, as the browser
 * carries it. */
export const wrapInfo = (info: RouterInfo, commit: Option.Option<string> = Option.none()): EncodedEnvelope =>
  encode({ adeptus: info, commit })

/** `data-router-link` of an element that starts a navigation, of whatever document. */
export const linkKeyOf = (source: Element | null): Option.Option<string> =>
  Option.fromNullishOr(source?.getAttribute("data-router-link"))

/** `data-router-link` of the element that started a navigation. */
export const sourceKey = (event: NavigateEvent): Option.Option<string> => linkKeyOf(event.sourceElement)

/**
 * Whether a script asks the browser itself for a document: `location.reload()`,
 * `location.assign(url)`, or `navigation.navigate(url)` and `navigation.reload()` with no
 * `info`. Links and forms tell the element that started them, `history.pushState` stays in
 * the document, and the router's own navigations carry its envelope. A browser that does not
 * tell the element leaves it undefined: its links look the same, so none is told apart.
 */
export const asksForDocument = (event: NavigateEvent): boolean =>
  event.navigationType !== "traverse" &&
  event.sourceElement === null &&
  event.info === undefined &&
  !event.destination.sameDocument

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
    if (Predicate.isObjectOrArray(event.info)) claimed.add(event.info)
  }
  const unlessClaimed = (envelope: object, then: () => void) => () => {
    if (!claimed.has(envelope)) then()
  }
  return { claim, unlessClaimed }
}

export type Claims = ReturnType<typeof makeClaims>
