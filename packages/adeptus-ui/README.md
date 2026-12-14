# Adeptus UI

Use headless controls inside Adeptus templates. Each component exposes a scoped handle and functions for its parts. Your app owns the markup around those parts and the styling.

Install the controls alongside Adeptus and Effect.

```sh
npm install effect@4.2.0 @adeptus/core@0.1.3 @adeptus/ui@0.1.3
```

Import a control from its subpath, for example `import { Switch } from "@adeptus/ui/switch"`. Create the handle with `Switch.make` in a scoped service, then render `Switch.Root` and `Switch.Thumb` inside the handle’s `render` callback. Every `make` takes a required `id`: the server and the browser draw the parts with it, so give each control on a page its own fixed ID, such as `Switch.make({ id: "compact" })`.

Every control also has `local`, for a control owned by a single component: allocate `Switch.local({ id, checked })`, `Dialog.local({ id, open: false })` or `Tabs.local({ id, value })` in `Page.component`'s `state` initializer. Give each live control a distinct DOM ID that is stable across SSR and hydration. Draw the parts inside `render`, passing the current value and change callback, and update your state from the callback: a local control redraws only when its component does, so control every value it changes. The control starts when its first part mounts and releases its observers once none is mounted. A new component key creates a fresh instance. Use `.make` for a service-owned control with an explicit Effect scope and a `tick` subscription. A `make` control redraws only where a `Page.component` follows its tick, as in `follows: () => ({ invite: invite.tick })`; when it changes on the page and nothing draws it again within a second, it logs a warning naming its id.

A callback such as `onCheckedChange` or `onOpenChange` may return an Effect instead of running one: return `ui.state.update(…)` or `SubscriptionRef.set(…)` directly. The control runs it at once on a fiber of its own, with the services of whoever created it (the scope of `make`, or the page that draws a `local` control), and interrupts it when the control goes away. An action, such as a Menu's `onAction` or a Close part's `action`, may return an Effect too: the part stays pending until it ends, and a failure keeps it open with the error in its state.

## Style a switch

Pass HTML attributes, listeners and refs in the part's `attrs` option. Use `slotProps` for inputs specific to a part, such as the tab value in `Tabs.Tab(ui, tabs, { slotProps: { value: "activity" }, attrs: { class: "tab" } }, "Activity")`.

```ts
import { Page } from "@adeptus/core/web"
import { Switch } from "@adeptus/ui/switch"

export const Compact = Page.component({
  state: () => ({
    checked: false,
    toggle: Switch.local({ id: "compact", checked: false }),
  }),
}, (_, __, ui) => {
  const { checked, toggle } = ui.state.value
  return toggle.render({
    checked,
    onCheckedChange: value =>
      ui.state.update(s => ({ ...s, checked: value })),
  }, () => Switch.Root(ui, toggle,
    { attrs: { class: "density", "aria-label": "Compact mode" } },
    Switch.Thumb(ui, toggle, { attrs: { class: "thumb" } }),
  ))
})
```

Render `Compact(ui, {})` in the page. The button has `role="switch"`, `data-slot="switch"` and `aria-checked="true"` or `"false"`. Its thumb has `data-slot="switch-thumb"`. Both parts carry either `data-checked` or `data-unchecked` as an empty attribute, so use a presence selector like `[data-checked]`. The switch emits no `data-state` attribute.

```css
.density { display: inline-flex; padding: 0.2rem 1.2rem 0.2rem 0.2rem; border: 0; border-radius: 1rem; background: #52606d; }
.density[aria-checked="true"] { background: #09664b; }
.density .thumb { width: 1rem; height: 1rem; background: white; border-radius: 50%; }
.density .thumb[data-checked] { transform: translateX(1rem); }
```

Set `disabled`, `readOnly` or `required` to add `data-disabled`, `data-readonly` or `data-required` to both parts. The button also exposes the matching `aria-disabled`, `aria-readonly` or `aria-required` attribute with the value `"true"`.

## Find selectors for other parts

| Part | ARIA selector | State selectors |
| --- | --- | --- |
| `Checkbox.Root` | `[aria-checked="true"]` or `[aria-checked="mixed"]` | `[data-checked]`, `[data-unchecked]`, `[data-indeterminate]` |
| `SegmentedControl.Item` | `[aria-checked="true"]` | `[data-checked]`, `[data-unchecked]` |
| `Toggle.Root` | `[aria-pressed="true"]` | `[data-pressed]` |
| `Tabs.Tab` | `[aria-selected="true"]` | `[data-selected]` |
| `Accordion.Trigger`, `Collapsible.Trigger` | `[aria-expanded="true"]` | `[data-open]`, `[data-closed]` |
| `Dialog.Trigger` | `[aria-haspopup="dialog"]` | `[data-open]`, `[data-closed]` |

For any other part, locate its `data-slot` in the browser's Elements panel and watch its attributes as you interact. The installed SDK describes the naming conventions under “Naming” in `node_modules/@ui-sdk/core/docs/core.md`.

See the [trajectory switch](https://github.com/adeptus-org/adeptus/tree/main/examples/orbit/src/map.ts) and [metric selector](https://github.com/adeptus-org/adeptus/tree/main/examples/orbit/src/telemetry.ts) in Orbit.

You can inspect a running control with [Adeptus DevTools](https://github.com/adeptus-org/adeptus/tree/main/packages/adeptus-devtools).
