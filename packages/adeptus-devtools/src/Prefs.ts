import { Effect, Option, Schema, SubscriptionRef } from "effect"
import type { Scope } from "effect"
import { SegmentedControl, Switch } from "@adeptus/ui"
import type { SegmentedControlHandle, SwitchHandle } from "@adeptus/ui"

const TraceView = Schema.Literals(["spans", "events"])
const Scale = Schema.Literals(["fit", "shared"])
const DevtoolsPrefs = Schema.Struct({
  launcherCorner: Schema.optionalKey(Schema.Literals(["top-left", "top-right", "bottom-left", "bottom-right"])),
  traceView: Schema.optionalKey(TraceView),
  scaleMode: Schema.optionalKey(Scale),
  dockHeight: Schema.optionalKey(Schema.Finite),
  inspectorPct: Schema.optionalKey(Schema.Finite),
  followFocused: Schema.optionalKey(Schema.Boolean),
})
export type DevtoolsPrefs = typeof DevtoolsPrefs.Type
export type TraceViewMode = NonNullable<DevtoolsPrefs["traceView"]>
export type ScaleMode = NonNullable<DevtoolsPrefs["scaleMode"]>

const PREFS_KEY = "adeptus:devtools"
const decodePrefs = Schema.decodeUnknownOption(Schema.fromJsonString(DevtoolsPrefs))
const traceViewOf = Schema.decodeUnknownOption(TraceView)
const scaleOf = Schema.decodeUnknownOption(Scale)

// Storage may be unavailable in private windows and sandboxed documents.
const storedPrefs = Option.liftThrowable((doc: Document) => doc.defaultView?.localStorage?.getItem(PREFS_KEY))
const readPrefs = (doc: Document): DevtoolsPrefs =>
  Option.getOrElse(Option.flatMap(storedPrefs(doc), decodePrefs), () => ({}))
const writePrefs = Option.liftThrowable((doc: Document, next: DevtoolsPrefs) =>
  doc.defaultView?.localStorage?.setItem(PREFS_KEY, JSON.stringify(next)),
)

/** The panel's layout and view choices, kept in the page's storage across reloads. */
export interface PrefsStore {
  readonly prefs: SubscriptionRef.SubscriptionRef<DevtoolsPrefs>
  readonly savePref: (patch: DevtoolsPrefs) => Effect.Effect<void>
  readonly resetLayout: () => Effect.Effect<void>
  readonly traceView: SegmentedControlHandle
  readonly scaleMode: SegmentedControlHandle
  /** Whether a pop-out follows the focused app tab. */
  readonly followFocused: SubscriptionRef.SubscriptionRef<boolean>
  readonly followSwitch: SwitchHandle
}

export const makePrefs = Effect.fnUntraced(function* (options: {
  readonly document: Document
  readonly setFollowFocused: (follow: boolean) => void
}): Effect.fn.Return<PrefsStore, never, Scope.Scope> {
  const initial = readPrefs(options.document)
  const prefs = yield* SubscriptionRef.make<DevtoolsPrefs>(initial)
  const followFocused = yield* SubscriptionRef.make(initial.followFocused ?? false)

  const savePref = (patch: DevtoolsPrefs): Effect.Effect<void> =>
    SubscriptionRef.update(prefs, (prev) => {
      const next = { ...prev, ...patch }
      writePrefs(options.document, next)
      return next
    })

  const traceView = yield* SegmentedControl.make<TraceViewMode>({
    id: "devtools-trace-view",
    defaultValue: initial.traceView ?? "spans",
    onValueChange: (value) => {
      const traceView = traceViewOf(value)
      if (Option.isSome(traceView)) Effect.runSync(savePref({ traceView: traceView.value }))
    },
  })
  const scaleMode = yield* SegmentedControl.make<ScaleMode>({
    id: "devtools-scale-mode",
    defaultValue: initial.scaleMode ?? "fit",
    onValueChange: (value) => {
      const scaleMode = scaleOf(value)
      if (Option.isSome(scaleMode)) Effect.runSync(savePref({ scaleMode: scaleMode.value }))
    },
  })
  const followSwitch = yield* Switch.make({
    id: "devtools-follow-switch",
    defaultChecked: initial.followFocused ?? false,
    onCheckedChange: (checked) => {
      Effect.runSync(SubscriptionRef.set(followFocused, checked))
      Effect.runSync(savePref({ followFocused: checked }))
      options.setFollowFocused(checked)
    },
  })

  const resetLayout = (): Effect.Effect<void> =>
    Effect.gen(function* () {
      yield* SubscriptionRef.set(prefs, {})
      writePrefs(options.document, {})
      traceView.instance.api.setValue("spans")
      scaleMode.instance.api.setValue("fit")
    })

  return { prefs, savePref, resetLayout, traceView, scaleMode, followFocused, followSwitch }
})
