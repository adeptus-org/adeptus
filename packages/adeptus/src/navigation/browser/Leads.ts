import { Option } from "effect"
import { changesFragment } from "../../core/Navigation"
import type { NavigationHandler, NavigationRequest, Redirect } from "../../core/Navigation"

// A redirect, as a history that holds the navigation carries it out: the navigation it
// holds goes on to where the redirect leads, instead of being cancelled and made anew.

/**
 * Whether a redirect leads where the navigation held can go on to: an address of this
 * document that the router decides, and not a fragment of the one it is at (which the
 * browser moves to by itself). Any other is made anew, as a history that holds nothing
 * does it: another document is the browser's to load.
 */
export const leadsHere = (handler: Pick<NavigationHandler, "claims">, from: URL, redirect: Redirect): boolean =>
  redirect.to.origin === from.origin && handler.claims(redirect.to) && !changesFragment(from, redirect.to)

/** The request a redirect leads to, in place of the one that met it: the same press of
 * the same element, to another address, with nothing sent and no entry's state. */
export const requestTo = (request: NavigationRequest, redirect: Redirect): NavigationRequest => ({
  ...request,
  url: redirect.to,
  info: redirect.info,
  formData: Option.none(),
  entryState: undefined,
})
