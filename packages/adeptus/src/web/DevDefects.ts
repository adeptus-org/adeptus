/**
 * In development, the loader defects the app shows, sent to the dev server over Vite's
 * HMR channel so the terminal and the error overlay show them too.
 *
 * @since 0.2.0
 * @category DevTools
 */

import { Cause, Schema } from "effect"
import { LoadDefect } from "../core/errors"
import { ChaosError } from "../core/inspector/Chaos"
import type { AnyRoute } from "../core/route/Route"
import type { RouterState } from "../core/router/screen/State"

/** The defects a state shows: its screen's, and a navigation's that failed where it started.
 *
 * @since 0.2.0
 * @category DevTools
 */
export const defectsOf = (
  state: RouterState<AnyRoute>,
): ReadonlyArray<{ readonly href: string; readonly defect: LoadDefect }> =>
  [
    state.screen._tag === "Failed" ? { href: state.screen.href, error: state.screen.error } : undefined,
    state.linkFailure === null ? undefined : { href: state.linkFailure.href, error: state.linkFailure.error },
  ].flatMap((found) =>
    found !== undefined && found.error instanceof LoadDefect ? [{ href: found.href, defect: found.error }] : [],
  )

/** The custom HMR event a development client sends a loader's defect on.
 *
 * @since 0.2.0
 * @category DevTools
 */
export const event = "adeptus:client-defect"

/** A loader's defect as the development server prints it.
 *
 * @since 0.2.0
 * @category DevTools
 */
export const ClientDefect = /*#__PURE__*/ Schema.Struct({
  routeId: Schema.String,
  href: Schema.String,
  cause: Schema.String,
})
export type ClientDefect = typeof ClientDefect.Type

/** What a development client needs of Vite's `import.meta.hot`.
 *
 * @since 0.2.0
 * @category DevTools
 */
export interface HotChannel {
  readonly send: (event: string, data: ClientDefect) => void
}

/**
 * In development, sends each loader defect the app shows to the dev server, once,
 * which prints it in the terminal and shows Vite's error overlay. The browser's
 * console already has it from `WebRouter.layer`. Returns what stops it.
 *
 * @since 0.2.0
 * @category DevTools
 */
export const forward = (
  app: { readonly subscribe: (listener: (state: RouterState<AnyRoute>) => void) => () => void },
  hot: HotChannel,
): (() => void) => {
  // A state is published again on every change: a defect is reported the first time.
  const reported = new WeakSet<LoadDefect>()
  return app.subscribe((state) => {
    for (const { href, defect } of defectsOf(state)) {
      if (reported.has(defect)) continue
      reported.add(defect)
      // Keep the simulated failure visible in the app and console without covering it with Vite's overlay.
      const { reasons } = defect.cause
      if (
        reasons.length > 0 &&
        reasons.every((reason) => Cause.isDieReason(reason) && reason.defect instanceof ChaosError)
      )
        continue
      hot.send(event, { routeId: defect.routeId, href, cause: Cause.pretty(defect.cause) })
    }
  })
}
