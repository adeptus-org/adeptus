---
name: adeptus-ui
description: Compose accessible @adeptus/ui primitives, controlled and uncontrolled handles, scoped state and reactive subscriptions in Adeptus pages.
---

Read node_modules/@adeptus/ui/AGENTS.md. Enumerate public controls from the installed package.json exports and inspect each subpath's declarations for its parts and events. Import layer.css once as @adeptus/ui/layer.css. Supply application styles.

## Choose one state owner

- Use the local Switch or SegmentedControl constructor inside Page.component state for one controlled instance. Assign a unique id stable across SSR and hydration. Keep the handle alive across redraws.
- For shared controls allocate SubscriptionRef.make(initial) and Switch.make in a scoped Layer provided by the owning route. In onCheckedChange set the ref. Use the Settings example in the package guide with this component configuration.

```ts
const subscription = {
  uses: { settings: Settings },
  follows: ({ settings }: { settings: Settings["Service"] }) =>
    ({ checked: settings.checked }),
}
```

Pass that configuration to Page.component. Read the toggle from the second argument and checked from the fourth. Return toggle.render({ checked }, () => Switch.Root(ui, toggle, {}, Switch.Thumb(ui, toggle, {}), "Compact mode")). Keep every part inside that callback.

- For an uncontrolled switch pass defaultChecked and follow toggle.tick. For URL-backed choices derive the value from decoded search and navigate on change.

## Compose and check

Pass DOM attributes under attrs and primitive inputs under slotProps. Give each control an accessible name. Check Tab order, Space activation, focus return on Escape for overlays, disabled behavior and cleanup after leaving the route. Hydrate with the same ids and initial values. Verify two instances remain independent.
