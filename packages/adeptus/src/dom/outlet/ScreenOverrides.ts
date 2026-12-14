import { Boolean as Bool, Cause, Context, Match } from "effect"
import { ScreenId } from "../../core/Ids"
import { LoadDefect } from "../../core/errors"
import type { Inspection, RegionOverrideMode } from "../Inspection"
import { inspectionContext } from "../InspectMount"
import { ScreenInspection } from "./ScreenInspection"
import { trackOutletCause } from "./OutletCause"

/** Installed by the inspector Layer. Every outlet owns its simulation. */
export const context = (session: Inspection) => inspectionContext(session).pipe(
  Context.add(ScreenInspection, {
    attach(root, current, preview) {
      let override: RegionOverrideMode = "live"
      let sequence = 0
      session.registerScreen(root, {
        getRouteId: () => current().routeId,
        getRealScreen: () => current()._tag,
        getOverride: () => override,
        setOverride: mode => {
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
                onTrue: () => preview({ ...address, _tag: "Loading" }),
                onFalse: () => preview({
                  ...address,
                  _tag: "Failed",
                  layouts: Match.value(screen).pipe(Match.tag("Loading", () => []), Match.orElse((s) => s.layouts)),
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
        reset: () => { override = "live" },
        dispose: () => session.unregisterScreen(root),
      }
    },
  }),
)
