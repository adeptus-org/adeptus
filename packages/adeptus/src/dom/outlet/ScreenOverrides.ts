/**
 * The inspector's screen overrides: a route's loading or error screen shown on purpose
 * in each outlet, for DevTools.
 *
 * @since 0.1.0
 * @category Inspection
 */

import { Boolean as Bool, Cause, Context, Match } from "effect"
import { ScreenId } from "../../core/Ids"
import { layoutsOf } from "../../core/router/screen/State"
import { LoadDefect } from "../../core/errors"
import { inspectionContext, type Inspection, type RegionOverrideMode } from "../Inspection"
import { ScreenInspection } from "./ScreenInspection"
import { trackOutletCause } from "./OutletCause"

/** The services an inspection session is provided as, with the screen overrides the
 * inspector sets on each outlet (a route's loading or error screen shown on purpose).
 * Installed by the inspector Layer. Every outlet owns its simulation.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const context = (session: Inspection) =>
  inspectionContext(session).pipe(
    Context.add(ScreenInspection, {
      attach(root, current, preview) {
        let override: RegionOverrideMode = "live"
        let sequence = 0
        session.registerScreen(root, {
          getRouteId: () => current().routeId,
          getRealScreen: () => current()._tag,
          getOverride: () => override,
          setOverride: (mode) => {
            const base = current()
            const restore = () => {
              override = "live"
              preview(base)
            }
            return Match.value(base).pipe(
              Match.tag("Invalid", "NotFound", restore),
              Match.when(() => mode === "live", restore),
              Match.orElse((screen) => {
                override = mode
                const { routeId, href, params, search } = screen
                // Synthetic ids cannot collide with the positive ids allocated by the router.
                const address = { screenId: ScreenId.make(--sequence), routeId, href, params, search }
                return Bool.match(mode === "loading", {
                  onTrue: () => preview({ ...address, _tag: "Loading", layouts: layoutsOf(screen) }),
                  onFalse: () =>
                    preview({
                      ...address,
                      _tag: "Failed",
                      layouts: layoutsOf(screen),
                      error: new LoadDefect({ routeId, cause: Cause.die("Simulated error from DevTools") }),
                    }),
                })
              }),
            )
          },
        })
        return {
          workCounts: session.workCounts,
          cause: trackOutletCause(),
          reset: () => {
            override = "live"
          },
          dispose: () => session.unregisterScreen(root),
        }
      },
    }),
  )
