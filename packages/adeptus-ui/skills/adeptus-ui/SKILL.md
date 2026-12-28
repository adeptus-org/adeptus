---
name: adeptus-ui
description: Use when adding, wiring or styling @adeptus/ui controls (switch, tabs, dialog, select, menu and the other headless primitives) in Adeptus pages, or when deciding whether a control's state is local, shared through route services or kept in the URL.
---

# Compose @adeptus/ui controls

If the task adds UI state, first read section 4 of `skills/adeptus-core/SKILL.md` in the installed `@adeptus/core` package.

Read `AGENTS.md` beside each installed package manifest. From the app directory run `node -p "require.resolve('@adeptus/ui/package.json')"` for UI and `node -p "require.resolve('@adeptus/core/package.json')"` for pages, including in hoisted workspaces. List the controls from this package's `package.json` exports and read the subpath's declarations for its parts, options and events. Import `@adeptus/ui/layer.css` once.

Use these controls for every control a primitive covers, including `Button`, `Input` and `Textarea`. Never draw a raw `button`, visible `input`, `select`, `textarea`, `dialog` or `details`, and never wire one with `querySelector` or `addEventListener`: the control owns its keyboard, focus and ARIA behavior. Keep forms, headings, links and layout in `ui.el`. For a working form, see “Save a form” in `skills/adeptus-fullstack/SKILL.md` inside `@adeptus/core`.

## 1. Choose one state owner

| The state is…                           | Own it with                                                                                                               |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Used by one component                   | The control's `local` constructor inside `Page.component` state                                                           |
| Shared by several components of a route | `SubscriptionRef.make` and the control's `make` in a Layer the route `provides`. Components use `follows` to read the ref |
| Shareable or restorable with Back       | A `search` field. Derive the value from `page.search` and navigate on change                                              |

## 2. Wire the control

```ts
import { Effect } from "effect"
import { Page } from "@adeptus/core/web"
import { Switch } from "@adeptus/ui/switch"

export const Notifications = Page.component(
  {
    state: () => ({ checked: true, toggle: Switch.local({ id: "notifications", checked: true }) }),
  },
  (_, __, ui) => {
    const { checked, toggle } = ui.state.value
    return toggle.render(
      {
        checked,
        onCheckedChange: (value) => ui.state.update((s) => ({ ...s, checked: value })),
      },
      () => Switch.Root(ui, toggle, { attrs: { "aria-label": "Notifications" } }, Switch.Thumb(ui, toggle, {})),
    )
  },
)
```

- Give every control an `id` that is the same on the server and in the browser, and unique on the page. In a list, `state` receives the row's props: `state: ({ id }: Row) => Button.local({ id: "remove-" + id })`.
- To disable a group of buttons and inputs, set `disabled` on the `fieldset` around them. A `Select`, `Slider` or other value control also needs its hidden input part drawn, or `disabled` passed to `render`.
- Draw every part inside the handle's `render` callback. Keep the handle in state so it survives redraws.
- For a URL-controlled drawer, pass `open` to `render` and navigate in `onOpenChange`. Omit `Drawer.Trigger` when the URL opens it. Include `Drawer.Title` and `Drawer.Close` in `Drawer.Content`.
- Pass HTML attributes, `on` handlers and refs under `attrs`. Pass a part's own inputs under `slotProps`.
- A handler in `attrs.on` runs before the control's own. Call `event.preventDefault()` to keep the event from the control, in a plain function or in the Effect it returns before that Effect first waits. After a wait, the control has already acted.
- Set `type: "submit"` or `type: "reset"` on the Button handle. The default is `"button"`. An explicit `attrs.type` overrides the handle.
- Use `Textarea.local({ id: "message", submitShortcut: "mod+enter" })` with a submit button that carries `page.intent(...)`. The shortcut activates the default submit button. Setting `onSubmit` takes over that behavior. Keep the button available for native submission without JavaScript.
- Draw `Field.Error` inside `Field.Root`. The SDK decides when it appears, including `slotProps.match`. Pass a server validation result as `field.render({ invalid }, draw)`. For native validation, use `Field.make` and follow `field.tick` so the component redraws on validation changes.
- `Collapsible`, `Popover` and `RadioGroup` need JavaScript to open or to choose. Until the page runs, a closed panel stays closed and a form sends the choice it was drawn with. Keep what must work without JavaScript out of them, or show it there with a `@media (scripting: none)` rule. A `Switch` and a `Button` work without it when each has the type `submit`, as neither has by default.
- For an uncontrolled control pass `defaultChecked` and follow `toggle.tick`.
- A switch that saves at once is the submit button of its own form: give `Switch.Root` `type: "submit"` and `page.intent(...)`, as below. A press then sends the form, without JavaScript too, and the switch shows the `checked` passed to `render` until the action's answer redraws the page.
- To submit a `SegmentedControl`, `RadioGroup` or `Rating`, give the handle a `name` and draw one `Input` per option inside the form. Match each radio's `slotProps.value`. The server checks the selection passed to `render`, even when it differs from the initial value.

```ts
import { Effect, Schema } from "effect"
import { FormAction, Query, Route } from "@adeptus/core"
import { App, Page } from "@adeptus/core/web"
import { Switch } from "@adeptus/ui/switch"

export const setAlerts = FormAction.define({
  input: Schema.Struct({ on: Schema.Literals(["true", "false"]) }),
  success: Schema.Boolean,
  error: Schema.Never,
})
const Alerts = Query.define("app/Alerts", { success: Schema.Boolean, fetch: () => Effect.succeed(false) })

const AlertsSwitch = Page.component(
  { state: () => ({ toggle: Switch.local({ id: "alerts", checked: false }) }) },
  (props: { on: boolean; intent: { name: "intent"; value: "setAlerts" } }, _, ui) => {
    const { toggle } = ui.state.value
    return toggle.render({ checked: props.on }, () =>
      Switch.Root(
        ui,
        toggle,
        { attrs: { ...props.intent, type: "submit", "aria-label": "Email alerts" } },
        Switch.Thumb(ui, toggle, {}),
      ),
    )
  },
)

export const settings = Page.define({
  path: "/settings",
  query: () => Route.query(Alerts, {}),
  actions: { setAlerts },
  // The hidden field carries the value the press asks for; the server saves it.
  view: (page, ui) =>
    ui.el(
      "form",
      { method: "post" },
      ui.el("input", { type: "hidden", name: "on", value: String(!page.data) }),
      AlertsSwitch(ui, { on: page.data, intent: page.intent("setAlerts") }),
    ),
})
export const app = App.define({ pages: [settings] })
```

Bind `setAlerts` on the server with `ServerActions.forPage(settings, ...)`, as “Save a form” in `skills/adeptus-fullstack/SKILL.md` shows.

## 3. Style

Select parts by role and data attributes, for example `[role="switch"][data-checked]`. The selector table in the installed UI package’s `README.md` covers the common parts. For others, inspect the part's `data-slot` and attributes in the browser while changing its state. Supply the visual styles in the application CSS.

## 4. Check

- If the project has a `lint` script, it passes. Fix an `adeptus-dom` error by drawing the control or state it names. Ask before turning a rule off for a file.
- Every control has an accessible name. An `aria-label` replaces the name a label part gives, so repeat the visible words in it.
- Tab order, Space and Enter activation, Escape closing an overlay and focus returning to its trigger.
- Disabled and read-only states.
- Two instances on one page stay independent.
- Server HTML and the hydrated control show the same initial value, and leaving the route cleans up listeners.
