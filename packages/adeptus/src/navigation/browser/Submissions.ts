import { Option, Predicate } from "effect"

// A form the page posts, read from its `submit` event before the browser turns it
// into a navigation: the address it posts to, its entries, and what sent it.

/** A form posted to this same browsing context. */
export interface Posted {
  readonly url: URL
  readonly formData: FormData
  /** What the browser's navigation would name as its source: the submitter, else the form. */
  readonly source: Element
}

const isForm = (target: EventTarget | null): target is HTMLFormElement =>
  Predicate.isObject(target) && "nodeName" in target && target.nodeName === "FORM"

/** A submitter's own `form…` attribute, else the form's: as the browser picks them. */
const attributeOf = (form: HTMLFormElement, submitter: HTMLElement | null, name: "action" | "method" | "target") =>
  Option.orElse(Option.fromNullishOr(submitter?.getAttribute(`form${name}`)), () =>
    Option.fromNullOr(form.getAttribute(name)),
  )

/** The browsing context a form posts into: its own target, else the document's base
 * target. Empty or `_self`: this one. */
const postsHere = (form: HTMLFormElement, submitter: HTMLElement | null, document: Document) => {
  const target = Option.orElse(attributeOf(form, submitter, "target"), () =>
    Option.fromNullishOr(document.querySelector("base[target]")?.getAttribute("target")),
  )
  return Option.match(target, { onNone: () => true, onSome: (name) => name === "" || name.toLowerCase() === "_self" })
}

/**
 * The form a `submit` event posts to this same browsing context, before the browser
 * starts the navigation that would send it: its address (resolved as the browser
 * resolves it: an empty action is the document's own address), its entries with the
 * submitter's, and what sent it. None: prevented already, not a POST, or posted into
 * another browsing context, all left to the browser.
 */
export const postedOf = (event: SubmitEvent, document: Document): Option.Option<Posted> => {
  const form = event.target
  if (event.defaultPrevented || !isForm(form)) return Option.none()
  const { submitter } = event
  const post = Option.exists(attributeOf(form, submitter, "method"), (method) => method.toLowerCase() === "post")
  if (!post || !postsHere(form, submitter, document)) return Option.none()
  const action = Option.getOrElse(
    Option.filter(attributeOf(form, submitter, "action"), (action) => action !== ""),
    () => document.URL,
  )
  return Option.map(Option.liftThrowable(() => new URL(action, document.baseURI))(), (url) => ({
    url,
    formData: new FormData(form, submitter),
    source: submitter ?? form,
  }))
}
