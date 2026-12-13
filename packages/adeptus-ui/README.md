# Adeptus UI

Use headless controls inside Adeptus templates. Each component exposes a scoped handle and functions for its parts. Your app owns the markup around those parts and the styling.

From an Adeptus checkout, run `npm ci` and `npm run dev:docs`. The [Headless UI guide](http://localhost:5178/docs/ui) includes a working switch, a filtered list and keyboard checks. To install the three local dependencies in another app, put the core and UI archives beside its manifest and run the following command.

```sh
npm install effect@4.2.0 ./adeptus-core-0.1.0.tgz ./adeptus-ui-0.1.0.tgz
```

Import a control from its subpath, for example `import { Switch } from "@adeptus/ui/switch"`. Create the handle with `Switch.make` in a scoped service, then render `Switch.Root` and `Switch.Thumb` inside the handle’s `render` callback. Use a stable control ID for server rendering and hydration.

For a controlled switch or segmented control owned by a single component, allocate `Switch.local({ id, checked })` or `SegmentedControl.local({ id, value })` in `Page.component`'s `state` initializer. Give each live control a distinct DOM ID that is stable across SSR and hydration. Draw the parts inside `render`, passing the current value and change callback. Update your state from the callback. The root ref activates the control on mount and releases its observers on detach. A new component key creates a fresh instance. Use `.make` for a service-owned control with an explicit Effect scope and a `tick` subscription.

See the [trajectory switch](../../examples/orbit/src/map.ts) and [metric selector](../../examples/orbit/src/telemetry.ts) in Órbita.

The [API reference](http://localhost:5178/docs/api-reference) links the installable packages. The [DevTools guide](http://localhost:5178/docs/devtools) explains how to inspect a running component.
