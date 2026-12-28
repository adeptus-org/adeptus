# @adeptus/ui

Headless, accessible controls for Adeptus templates. Every control an app draws comes from this package: never a raw `button`, visible `input`, `select`, `textarea`, `dialog` or `details`, and never an element built or wired by hand. Read `node_modules/@adeptus/core/AGENTS.md` first for pages, routes, data and navigation. `skills/adeptus-ui/SKILL.md` next to this guide covers choosing a state owner and checking a control.

## Public imports

- One subpath per control, such as `@adeptus/ui/switch`, `@adeptus/ui/tabs` or `@adeptus/ui/dialog`. List them in this package's `package.json` exports and read each subpath's declarations for its parts and events.
- `@adeptus/ui/lint`: the lint rules that refuse raw controls and imperative DOM. If `vite.config.ts` does not name it in `lint.jsPlugins`, propose adding it as the README shows under “Enforce the controls with lint”.
- `@adeptus/ui/layer.css`: import once for the layer styles. Supply the application styles yourself.
- Return an Effect from a control's callback, such as `onCheckedChange`; the control runs it. Never call `Effect.runSync` there.
- Every control has `make` (a scoped service) and `local` (Page.component state, controlled through `render`).
- Controls adapt `@ui-sdk/core`, an exact-pinned beta: read its behavior in `node_modules/@ui-sdk/core/docs/core.md`. The README lists every control's parts and elements, including the hidden form inputs.
- Show toasts with `Toast.success(...)`, `Toast.track(...)` from `@adeptus/ui/toast`, not `@ui-sdk/core/toast`.

## Choose one state owner

- One control on one page: create it with the control's `local` constructor in `Page.component` state and keep the handle across redraws.
- A control shared by several components: allocate a `SubscriptionRef` and the control with `make` in a scoped Layer that the owning route `provides`. Components follow the ref with `follows`.
- A choice that belongs in the URL: derive it from the decoded `search` and navigate on change.

Give each control an `id` that stays the same during server rendering and hydration. In a list, build it from the row's props: `state: ({ id }: Row) => Button.local({ id: "remove-" + id })`. Draw every part inside the handle's `render` callback. Pass HTML attributes, `on` handlers and refs inside `attrs`. Such a handler runs before the control's own, and `event.preventDefault()` keeps the event from the control, also inside the Effect it returns until that Effect first waits. Use `slotProps` for a part's own inputs, such as `{ slotProps: { value: "activity" }, attrs: { class: "tab" } }` for `Tabs.Tab`.

## Keep a single switch local

```ts
import { Page } from "@adeptus/core/web"
import { Switch } from "@adeptus/ui/switch"

export const Compact = Page.component(
  {
    state: () => ({
      checked: false,
      toggle: Switch.local({ id: "compact", checked: false }),
    }),
  },
  (_, __, ui) => {
    const { checked, toggle } = ui.state.value
    return toggle.render(
      {
        checked,
        onCheckedChange: (value) => ui.state.update((s) => ({ ...s, checked: value })),
      },
      () =>
        Switch.Root(
          ui,
          toggle,
          { attrs: { class: "density", "aria-label": "Compact mode" } },
          Switch.Thumb(ui, toggle, { attrs: { class: "thumb" } }),
        ),
    )
  },
)
```

## Share a switch through a route's services

```ts
import { Context, Effect, Layer, SubscriptionRef } from "effect"
import { Page } from "@adeptus/core/web"
import { Switch } from "@adeptus/ui/switch"

const make = Effect.gen(function* () {
  const checked = yield* SubscriptionRef.make(false)
  const toggle = yield* Switch.make({
    id: "compact",
    checked: false,
    onCheckedChange: (value) => SubscriptionRef.set(checked, value),
  })
  return { checked, toggle }
})
class Settings extends Context.Service<Settings, Effect.Success<typeof make>>()("app/Settings") {}

const Compact = Page.component(
  {
    uses: { settings: Settings },
    follows: ({ settings }) => ({ checked: settings.checked }),
  },
  (_, { settings: { toggle } }, ui, { checked }) =>
    toggle.render({ checked }, () =>
      Switch.Root(ui, toggle, { attrs: { "aria-label": "Compact mode" } }, Switch.Thumb(ui, toggle, {})),
    ),
)

export const settings = Page.define({
  path: "/settings",
  provides: Layer.effect(Settings, make),
  view: (_, ui) => ui.el("section", {}, Compact(ui, {})),
})
```

## Style the parts

Style the button with `.density[aria-checked="true"]` and the thumb with `.thumb[data-checked]`. The root has `role="switch"`. Both parts emit either `data-checked` or `data-unchecked` and can also carry `data-disabled`, `data-readonly` or `data-required`. A switch emits no `data-state` attribute.

For other controls, check the selector table in this package's README or inspect the part's `data-slot` in the browser while changing its state. The “Naming” section in `node_modules/@ui-sdk/core/docs/core.md` covers the SDK's attribute conventions.
